import { Router } from "express";
import crypto from "node:crypto";
import type { Server as SocketIOServer } from "socket.io";
import { getDb } from "../db";
import { checkRateLimit, maskPhone, requireAuth, type AuthedRequest } from "../auth";
import { saveBase64Upload } from "../storage";
import {
  calculateCancellationFee,
  calculatePriceBreakdown,
  computeCouponDiscount,
} from "../pricing";
import {
  emitAdminEvent,
  startMatchingWaterfall,
  simulateDemoWorkerAccept,
  handleWorkerOfferResponse,
} from "../realtime";
import { sendNotification, triggerMaskedCallPlaceholder } from "../notifications";
import { syncBookingToSupabase, syncWorkerToSupabase } from "../supabase-sync";
import { createRazorpayOrder, isRazorpayConfigured, verifyRazorpaySignature } from "../razorpay";
import { assertBookingTransition } from "../../lib/booking-rules";
import type { BookingStatus } from "../../lib/types";
import { haversineKm } from "../matching";

export function createBookingsRouter(io: SocketIOServer): Router {
  const router = Router();

  // List bookings (for customer or worker)
  router.get("/bookings", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;
    const roleFilter = req.query.as === "worker" || req.user!.role === "worker" ? "worker" : "customer";

    const sql =
      roleFilter === "worker"
        ? `SELECT b.*, c.name_en as category_name, c.name_hi as category_name_hi, c.icon as category_icon,
                  s.name_en as sub_service_name, s.name_hi as sub_service_name_hi,
                  cu.name as customer_name, cu.phone as customer_phone
           FROM bookings b
           JOIN categories c ON c.id = b.category_id
           JOIN sub_services s ON s.id = b.sub_service_id
           JOIN users cu ON cu.id = b.customer_id
           WHERE b.worker_id = ?
           ORDER BY b.created_at DESC`
        : `SELECT b.*, c.name_en as category_name, c.name_hi as category_name_hi, c.icon as category_icon,
                  s.name_en as sub_service_name, s.name_hi as sub_service_name_hi,
                  wu.name as worker_name, wp.rating_avg as worker_rating, wp.is_police_verified
           FROM bookings b
           JOIN categories c ON c.id = b.category_id
           JOIN sub_services s ON s.id = b.sub_service_id
           LEFT JOIN users wu ON wu.id = b.worker_id
           LEFT JOIN worker_profiles wp ON wp.user_id = b.worker_id
           WHERE b.customer_id = ?
           ORDER BY b.created_at DESC`;

    const bookings = db.prepare(sql).all(uid);
    res.json({ bookings });
  });

  // Create booking & kick off matching
  router.post("/bookings", requireAuth(), (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    if (!checkRateLimit(`booking:${uid}`, 12, 10 * 60 * 1000)) {
      res.status(429).json({ error: "Too many booking requests. Please slow down." });
      return;
    }

    const {
      categoryId,
      subServiceId,
      addressSnapshot,
      landmark,
      floorFlat,
      lat,
      lng,
      problemDescription,
      photos,
      voiceNoteDataUrl,
      bookingType,
      scheduledAt,
      paymentMethod,
      couponCode,
      preferredWorkerId,
    } = req.body || {};

    if (!categoryId || !subServiceId || !addressSnapshot || typeof lat !== "number" || typeof lng !== "number") {
      res.status(400).json({ error: "Category, sub-service, and address with map coordinates are required." });
      return;
    }

    const db = getDb();
    const cat = db.prepare(`SELECT * FROM categories WHERE id = ?`).get(String(categoryId)) as
      | { id: string; commission_pct: number; surge_multiplier: number }
      | undefined;
    const sub = db.prepare(`SELECT * FROM sub_services WHERE id = ?`).get(String(subServiceId)) as
      | { id: string; visit_charge: number; min_estimate: number; max_estimate: number }
      | undefined;

    if (!cat || !sub) {
      res.status(404).json({ error: "Selected category or sub-service not found." });
      return;
    }

    const visitCharge = Math.round(sub.visit_charge * (cat.surge_multiplier || 1));
    let discountAmount = 0;
    let appliedCoupon: string | null = null;
    if (couponCode) {
      const cp = db.prepare(`SELECT * FROM coupons WHERE code = ?`).get(String(couponCode).trim().toUpperCase()) as
        | {
            code: string;
            discount_type: "flat" | "percent";
            discount_value: number;
            max_discount: number;
            min_order: number;
            is_active: number;
          }
        | undefined;
      if (cp && Number(cp.is_active) === 1) {
        discountAmount = computeCouponDiscount(visitCharge, { ...cp, is_active: true });
        if (discountAmount > 0) appliedCoupon = cp.code;
      }
    }

    const bill = calculatePriceBreakdown({
      visitCharge,
      approvedWorkCharge: 0,
      discountAmount,
      commissionPct: cat.commission_pct,
    });

    const bookingId = crypto.randomUUID();
    const bookingCode = `PDS-${Math.floor(10000 + Math.random() * 89999)}`;
    const startOtp = String(Math.floor(1000 + Math.random() * 9000));
    let voiceNoteUrl: string | null = null;

    try {
      if (voiceNoteDataUrl && String(voiceNoteDataUrl).startsWith("data:")) {
        voiceNoteUrl = saveBase64Upload(String(voiceNoteDataUrl), "voice").url;
      }

      db.exec("BEGIN");
      db.prepare(
        `INSERT INTO bookings (
           id, booking_code, customer_id, category_id, sub_service_id,
           address_snapshot, landmark, floor_flat, lat, lng,
           problem_description, voice_note_url, booking_type, scheduled_at,
           status, start_otp, visit_charge, estimated_min, estimated_max,
           gst_amount, discount_amount, total_amount, commission_pct, commission_amount,
           payment_method, payment_status, coupon_code
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'requested', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).run(
        bookingId,
        bookingCode,
        uid,
        cat.id,
        sub.id,
        String(addressSnapshot),
        landmark ? String(landmark) : "",
        floorFlat ? String(floorFlat) : "",
        lat,
        lng,
        String(problemDescription || "Standard service request"),
        voiceNoteUrl,
        bookingType === "scheduled" ? "scheduled" : "now",
        scheduledAt || null,
        startOtp,
        visitCharge,
        sub.min_estimate,
        sub.max_estimate,
        bill.gst_amount,
        bill.discount_amount,
        bill.total_amount,
        cat.commission_pct,
        bill.commission_amount,
        paymentMethod === "cash" ? "cash" : paymentMethod === "card" ? "card" : "upi",
        appliedCoupon
      );

      db.prepare(
        `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
         VALUES (?, ?, NULL, 'requested', ?, 'Booking created by customer')`
      ).run(crypto.randomUUID(), bookingId, uid);

      if (Array.isArray(photos)) {
        for (const p of photos.slice(0, 3)) {
          if (typeof p === "string" && p.startsWith("data:")) {
            const saved = saveBase64Upload(p, "bookings");
            db.prepare(`INSERT INTO booking_photos (id, booking_id, photo_url) VALUES (?, ?, ?)`).run(
              crypto.randomUUID(),
              bookingId,
              saved.url
            );
          }
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    // Matching dispatch:
    if (preferredWorkerId) {
      // Requesting a favorite worker directly
      handleWorkerOfferResponse(io, bookingId, String(preferredWorkerId), true);
    } else if (bookingType === "scheduled") {
      // Assign best verified worker in category for scheduled slot (never self)
      const scheduledWorker = db
        .prepare(
          `SELECT wp.user_id FROM worker_profiles wp
           JOIN worker_skills ws ON ws.worker_id = wp.user_id
           WHERE ws.category_id = ? AND wp.verification_status = 'approved' AND wp.user_id != ?
           ORDER BY wp.rating_avg DESC LIMIT 1`
        )
        .get(cat.id, uid) as { user_id: string } | undefined;
      if (scheduledWorker) {
        handleWorkerOfferResponse(io, bookingId, scheduledWorker.user_id, true);
        sendNotification({
          userId: scheduledWorker.user_id,
          title: `New Scheduled Job (${bookingCode})`,
          body: `Scheduled for ${scheduledAt || "upcoming slot"} at ${addressSnapshot}`,
          type: "job",
          link: "/worker",
        });
      } else {
        startMatchingWaterfall(io, bookingId);
      }
    } else {
      startMatchingWaterfall(io, bookingId);
    }

    const created = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bookingId);
    emitAdminEvent(io, {
      type: "booking_created",
      title: `New booking ${bookingCode} (${bookingType === "scheduled" ? "Scheduled" : "ASAP"})`,
      bookingId,
    });
    syncBookingToSupabase(bookingId).catch(() => {});
    res.status(201).json({ ok: true, booking: created });
  });

  // Get single booking detail
  router.get("/bookings/:id", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const bid = String(req.params.id);
    const b = db
      .prepare(
        `SELECT b.*,
                c.name_en as category_name, c.name_hi as category_name_hi, c.icon as category_icon,
                s.name_en as sub_service_name, s.name_hi as sub_service_name_hi,
                cu.name as customer_name, cu.phone as customer_phone,
                wu.name as worker_name, wu.phone as worker_phone, wu.avatar_url as worker_avatar,
                wp.rating_avg as worker_rating, wp.jobs_completed as worker_jobs_completed,
                wp.is_police_verified as worker_police_verified, wp.is_top_rated as worker_top_rated,
                wp.current_lat as worker_lat, wp.current_lng as worker_lng, wp.area_name as worker_area,
                wp.experience_years as worker_experience
         FROM bookings b
         JOIN categories c ON c.id = b.category_id
         JOIN sub_services s ON s.id = b.sub_service_id
         JOIN users cu ON cu.id = b.customer_id
         LEFT JOIN users wu ON wu.id = b.worker_id
         LEFT JOIN worker_profiles wp ON wp.user_id = b.worker_id
         WHERE b.id = ?`
      )
      .get(bid) as Record<string, unknown> | undefined;

    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    const uid = req.user!.id;
    if (req.user!.role !== "admin" && b.customer_id !== uid && b.worker_id !== uid) {
      res.status(403).json({ error: "Not authorized to view this booking" });
      return;
    }

    const photos = db.prepare(`SELECT * FROM booking_photos WHERE booking_id = ?`).all(bid);
    const history = db
      .prepare(`SELECT * FROM booking_status_history WHERE booking_id = ? ORDER BY created_at ASC`)
      .all(bid);
    const quotes = db
      .prepare(`SELECT * FROM quotes_extra_charges WHERE booking_id = ? ORDER BY created_at DESC`)
      .all(bid);
    const messages = db
      .prepare(`SELECT * FROM booking_messages WHERE booking_id = ? ORDER BY created_at ASC`)
      .all(bid);
    const review = db.prepare(`SELECT * FROM reviews WHERE booking_id = ?`).get(bid);
    const isFavorite = b.worker_id
      ? Boolean(
          db.prepare(`SELECT id FROM favorites WHERE customer_id = ? AND worker_id = ?`).get(
            String(b.customer_id),
            String(b.worker_id)
          )
        )
      : false;

    const etaMinutes =
      b.worker_lat && b.worker_lng
        ? Math.max(
            3,
            Math.round((haversineKm(Number(b.lat), Number(b.lng), Number(b.worker_lat), Number(b.worker_lng)) / 22) * 60 + 2)
          )
        : null;

    res.json({
      booking: {
        ...b,
        customer_phone_masked: maskPhone(String(b.customer_phone)),
        worker_phone_masked: b.worker_phone ? maskPhone(String(b.worker_phone)) : null,
        worker_eta_minutes: etaMinutes,
        is_favorite: isFavorite,
      },
      photos,
      history,
      quotes,
      messages,
      review: review || null,
    });
  });

  // Demo Mode: simulate a nearby worker accepting & moving on map
  router.post("/bookings/:id/demo-accept", requireAuth(), (req: AuthedRequest, res) => {
    const result = simulateDemoWorkerAccept(io, String(req.params.id));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  // Demo Mode: let solo tester step through OTP start / job completion
  router.post("/bookings/:id/demo-advance", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const bid = String(req.params.id);
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }

    const curStatus = String(b.status) as BookingStatus;
    let nextStatus: BookingStatus | null = null;
    if (curStatus === "accepted") nextStatus = "on_the_way";
    else if (curStatus === "on_the_way") nextStatus = "arrived";
    else if (curStatus === "arrived") nextStatus = "work_started";
    else if (curStatus === "work_started") nextStatus = "completed";

    if (!nextStatus) {
      res.status(400).json({ error: `Cannot advance from status: ${curStatus}` });
      return;
    }

    db.exec("BEGIN");
    try {
      let extraUpdates = "";
      if (nextStatus === "completed") {
        // Default demo work charge within estimate range if none quoted yet
        const workCharge = Number(b.approved_work_charge) > 0 ? Number(b.approved_work_charge) : Number(b.estimated_min);
        const bill = calculatePriceBreakdown({
          visitCharge: Number(b.visit_charge),
          approvedWorkCharge: workCharge,
          materialsCharge: Number(b.materials_charge),
          discountAmount: Number(b.discount_amount),
          tipAmount: Number(b.tip_amount),
          commissionPct: Number(b.commission_pct),
        });
        db.prepare(
          `UPDATE bookings
           SET status = 'completed', approved_work_charge = ?, gst_amount = ?, total_amount = ?,
               commission_amount = ?, warranty_expires_at = datetime('now', '+30 days'), updated_at = datetime('now')
           WHERE id = ?`
        ).run(workCharge, bill.gst_amount, bill.total_amount, bill.commission_amount, bid);
        if (b.worker_id) {
          db.prepare(
            `UPDATE worker_profiles SET jobs_completed = jobs_completed + 1, last_idle_since = datetime('now') WHERE user_id = ?`
          ).run(String(b.worker_id));
        }
      } else {
        extraUpdates = `UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?`;
        db.prepare(extraUpdates).run(nextStatus, bid);
      }

      db.prepare(
        `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
         VALUES (?, ?, ?, ?, ?, 'Demo Mode status step')`
      ).run(crypto.randomUUID(), bid, curStatus, nextStatus, req.user!.id);

      db.exec("COMMIT");
      io.to(`booking:${bid}`).emit("booking:status", { bookingId: bid, status: nextStatus });
      res.json({ ok: true, status: nextStatus });
      syncBookingToSupabase(bid).catch(() => {});
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Retry matching with wider radius (12 km)
  router.post("/bookings/:id/retry-match", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const radius = Number(req.body?.radiusKm) || 12;
    const result = startMatchingWaterfall(io, bid, { widenRadiusKm: radius });
    res.json({ ok: true, ...result });
  });

  // Worker updates booking status (with strict state transitions & 4-digit OTP enforcement on work_started)
  router.post("/bookings/:id/status", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const { status, otp } = req.body || {};
    const nextStatus = String(status) as BookingStatus;

    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.worker_id !== req.user!.id && req.user!.role !== "admin") {
      res.status(403).json({ error: "Only the assigned worker can update job status." });
      return;
    }

    try {
      assertBookingTransition(String(b.status) as BookingStatus, nextStatus);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
      return;
    }

    if (nextStatus === "work_started") {
      if (!otp || String(otp).trim() !== String(b.start_otp)) {
        res.status(400).json({ error: "Incorrect 4-digit Start OTP. Ask the customer for the OTP." });
        return;
      }
    }

    db.exec("BEGIN");
    try {
      if (nextStatus === "completed") {
        const bill = calculatePriceBreakdown({
          visitCharge: Number(b.visit_charge),
          approvedWorkCharge: Number(b.approved_work_charge),
          materialsCharge: Number(b.materials_charge),
          discountAmount: Number(b.discount_amount),
          tipAmount: Number(b.tip_amount),
          commissionPct: Number(b.commission_pct),
        });
        db.prepare(
          `UPDATE bookings
           SET status = 'completed', gst_amount = ?, total_amount = ?, commission_amount = ?,
               warranty_expires_at = datetime('now', '+30 days'), updated_at = datetime('now')
           WHERE id = ?`
        ).run(bill.gst_amount, bill.total_amount, bill.commission_amount, bid);

        db.prepare(
          `UPDATE worker_profiles
           SET jobs_completed = jobs_completed + 1, last_idle_since = datetime('now'), updated_at = datetime('now')
           WHERE user_id = ?`
        ).run(String(b.worker_id));
      } else {
        db.prepare(`UPDATE bookings SET status = ?, updated_at = datetime('now') WHERE id = ?`).run(nextStatus, bid);
      }

      db.prepare(
        `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
         VALUES (?, ?, ?, ?, ?, ?)`
      ).run(crypto.randomUUID(), bid, String(b.status), nextStatus, req.user!.id, `Status updated to ${nextStatus}`);
      db.exec("COMMIT");

      io.to(`booking:${bid}`).emit("booking:status", { bookingId: bid, status: nextStatus });
      emitAdminEvent(io, {
        type: "booking_status",
        title: `Booking ${b.booking_code} → ${nextStatus.replaceAll("_", " ")}`,
        bookingId: bid,
      });
      sendNotification({
        userId: String(b.customer_id),
        title: `Booking ${b.booking_code}: ${nextStatus.replaceAll("_", " ")}`,
        body:
          nextStatus === "arrived"
            ? `Your Hunar has arrived! Share OTP ${b.start_otp} to start.`
            : nextStatus === "completed"
            ? `Work completed! Review bill, pay & get 30-day Hunar Warranty.`
            : `Your technician is now ${nextStatus.replaceAll("_", " ")}.`,
        type: "job",
        link: `/bookings/${bid}`,
      });

      res.json({ ok: true, status: nextStatus });
      syncBookingToSupabase(bid).catch(() => {});
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Cancel booking with fair compensation rules
  router.post("/bookings/:id/cancel", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.customer_id !== req.user!.id && b.worker_id !== req.user!.id && req.user!.role !== "admin") {
      res.status(403).json({ error: "Not authorized to cancel this booking." });
      return;
    }

    try {
      assertBookingTransition(String(b.status) as BookingStatus, "cancelled");
      const { fee, workerCompensation, reason } = calculateCancellationFee(
        String(b.status) as BookingStatus,
        Number(b.visit_charge)
      );

      db.exec("BEGIN");
      db.prepare(
        `UPDATE bookings SET status = 'cancelled', cancellation_fee = ?, updated_at = datetime('now') WHERE id = ?`
      ).run(fee, bid);
      db.prepare(
        `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
         VALUES (?, ?, ?, 'cancelled', ?, ?)`
      ).run(crypto.randomUUID(), bid, String(b.status), req.user!.id, reason);

      if (workerCompensation > 0 && b.worker_id) {
        db.prepare(
          `UPDATE worker_wallets SET total_earned = total_earned + ?, pending_payout = pending_payout + ?, updated_at = datetime('now')
           WHERE worker_id = ?`
        ).run(workerCompensation, workerCompensation, String(b.worker_id));
      }
      db.exec("COMMIT");

      io.to(`booking:${bid}`).emit("booking:status", { bookingId: bid, status: "cancelled" });
      if (b.worker_id) {
        sendNotification({
          userId: String(b.worker_id),
          title: `Booking ${b.booking_code} cancelled`,
          body: workerCompensation > 0 ? `You received ₹${workerCompensation} travel compensation.` : "Customer cancelled before dispatch.",
          type: "alert",
          link: "/worker",
        });
      }
      res.json({ ok: true, cancellation_fee: fee, reason });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Worker raises quote / extra charge (customer must approve in app before work continues)
  router.post("/bookings/:id/quotes", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const { workCharge, materialsCharge, materialsNote, reason } = req.body || {};
    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.worker_id !== req.user!.id && req.user!.role !== "admin") {
      res.status(403).json({ error: "Only the assigned worker can raise a quote." });
      return;
    }
    if (b.payment_status === "paid") {
      res.status(400).json({ error: "Booking is already paid; cannot add extra charges." });
      return;
    }

    const qId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO quotes_extra_charges (id, booking_id, worker_id, work_charge, materials_charge, materials_note, reason)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      qId,
      bid,
      req.user!.id,
      Number(workCharge) || 0,
      Number(materialsCharge) || 0,
      materialsNote || "",
      reason || "Additional repair work after inspection"
    );

    const quote = db.prepare(`SELECT * FROM quotes_extra_charges WHERE id = ?`).get(qId);
    io.to(`booking:${bid}`).emit("booking:quote_new", quote);
    sendNotification({
      userId: String(b.customer_id),
      title: `Approval needed for ${b.booking_code}`,
      body: `Worker proposed ₹${(Number(workCharge) || 0) + (Number(materialsCharge) || 0)} extra charge. Review & approve in app.`,
      type: "payment",
      link: `/bookings/${bid}`,
    });

    res.status(201).json({ ok: true, quote });
  });

  // Customer approves or rejects extra quote
  router.post("/bookings/:id/quotes/:quoteId/respond", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const qId = String(req.params.quoteId);
    const approved = Boolean(req.body?.approved);

    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    const q = db
      .prepare(`SELECT * FROM quotes_extra_charges WHERE id = ? AND booking_id = ?`)
      .get(qId, bid) as Record<string, unknown> | undefined;

    if (!b || !q) {
      res.status(404).json({ error: "Quote or booking not found" });
      return;
    }

    const newStatus = approved ? "approved" : "rejected";
    db.exec("BEGIN");
    try {
      db.prepare(`UPDATE quotes_extra_charges SET status = ?, responded_at = datetime('now') WHERE id = ?`).run(
        newStatus,
        qId
      );

      if (approved) {
        const nextWork = Number(b.approved_work_charge) + Number(q.work_charge);
        const nextMat = Number(b.materials_charge) + Number(q.materials_charge);
        const bill = calculatePriceBreakdown({
          visitCharge: Number(b.visit_charge),
          approvedWorkCharge: nextWork,
          materialsCharge: nextMat,
          discountAmount: Number(b.discount_amount),
          tipAmount: Number(b.tip_amount),
          commissionPct: Number(b.commission_pct),
        });
        db.prepare(
          `UPDATE bookings
           SET approved_work_charge = ?, materials_charge = ?, gst_amount = ?, total_amount = ?, commission_amount = ?, updated_at = datetime('now')
           WHERE id = ?`
        ).run(nextWork, nextMat, bill.gst_amount, bill.total_amount, bill.commission_amount, bid);
      }
      db.exec("COMMIT");

      io.to(`booking:${bid}`).emit("booking:quote_responded", { quoteId: qId, status: newStatus });
      if (b.worker_id) {
        sendNotification({
          userId: String(b.worker_id),
          title: `Quote ${newStatus} by customer`,
          body: approved ? "Customer approved the quote. You can proceed with work!" : "Customer declined extra charge.",
          type: "payment",
          link: "/worker",
        });
      }
      res.json({ ok: true, status: newStatus });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Create Razorpay Order (server computes exact bill + tip)
  router.post("/bookings/:id/razorpay/order", requireAuth(), async (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const tip = Math.max(0, Math.round(Number(req.body?.tipAmount) || 0));
    const db = getDb();
    const b = db
      .prepare(
        `SELECT b.*, u.name as customer_name, u.phone as customer_phone, u.email as customer_email
         FROM bookings b JOIN users u ON u.id = b.customer_id WHERE b.id = ?`
      )
      .get(bid) as Record<string, unknown> | undefined;

    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.status === "cancelled") {
      res.status(400).json({ error: "Cannot pay for a cancelled booking." });
      return;
    }
    if (b.payment_status === "paid") {
      res.status(400).json({ error: "This booking has already been paid." });
      return;
    }

    const bill = calculatePriceBreakdown({
      visitCharge: Number(b.visit_charge),
      approvedWorkCharge: Number(b.approved_work_charge),
      materialsCharge: Number(b.materials_charge),
      discountAmount: Number(b.discount_amount),
      tipAmount: tip,
      commissionPct: Number(b.commission_pct),
    });

    try {
      const order = await createRazorpayOrder({
        amountInr: bill.total_amount,
        receipt: String(b.booking_code),
        notes: {
          booking_id: bid,
          booking_code: String(b.booking_code),
          customer_id: String(b.customer_id),
        },
      });
      res.json({
        ok: true,
        ...order,
        amountInr: bill.total_amount,
        bookingCode: b.booking_code,
        customerName: b.customer_name,
        customerPhone: b.customer_phone,
        customerEmail: b.customer_email || "",
      });
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  // Payment (Razorpay signature verification or Cash on Completion) + optional tip -> Instant Worker Wallet Credit
  router.post("/bookings/:id/pay", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const { method, tipAmount, razorpayOrderId, razorpayPaymentId, razorpaySignature } = req.body || {};
    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.status === "cancelled") {
      res.status(400).json({ error: "Cannot pay for a cancelled booking." });
      return;
    }
    if (b.payment_status === "paid") {
      res.status(400).json({ error: "This booking has already been paid." });
      return;
    }

    const payMethod = method === "cash" ? "cash" : method === "card" ? "card" : "upi";
    if (payMethod !== "cash" && isRazorpayConfigured()) {
      if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
        res.status(400).json({ error: "Missing Razorpay payment signature details." });
        return;
      }
      const validSig = verifyRazorpaySignature({
        orderId: String(razorpayOrderId),
        paymentId: String(razorpayPaymentId),
        signature: String(razorpaySignature),
      });
      if (!validSig) {
        res.status(400).json({ error: "Razorpay payment signature verification failed." });
        return;
      }
    }

    const tip = Math.max(0, Math.round(Number(tipAmount) || 0));

    const bill = calculatePriceBreakdown({
      visitCharge: Number(b.visit_charge),
      approvedWorkCharge: Number(b.approved_work_charge),
      materialsCharge: Number(b.materials_charge),
      discountAmount: Number(b.discount_amount),
      tipAmount: tip,
      commissionPct: Number(b.commission_pct),
    });

    let bonusCredited = 0;
    db.exec("BEGIN");
    try {
      db.prepare(
        `UPDATE bookings
         SET tip_amount = ?, gst_amount = ?, total_amount = ?, commission_amount = ?,
             payment_method = ?, payment_status = 'paid', updated_at = datetime('now')
         WHERE id = ?`
      ).run(tip, bill.gst_amount, bill.total_amount, bill.commission_amount, payMethod, bid);

      const orderId = razorpayOrderId ? String(razorpayOrderId) : `order_hunar_${Date.now()}`;
      const payId = razorpayPaymentId || (payMethod === "cash" ? `cash_${Date.now()}` : `pay_rzp_test_${Date.now()}`);
      db.prepare(
        `INSERT INTO payments (id, booking_id, customer_id, method, amount, razorpay_order_id, razorpay_payment_id, status)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'paid')`
      ).run(crypto.randomUUID(), bid, String(b.customer_id), payMethod, bill.total_amount, orderId, payId);

      // Instant worker wallet credit & milestone incentive check
      if (b.worker_id) {
        const wid = String(b.worker_id);
        const todayJobs = (
          db
            .prepare(
              `SELECT COUNT(*) as c FROM bookings WHERE worker_id = ? AND status = 'completed' AND date(updated_at) = date('now')`
            )
            .get(wid) as { c: number }
        ).c;
        const weekJobs = (
          db
            .prepare(
              `SELECT COUNT(*) as c FROM bookings WHERE worker_id = ? AND status = 'completed' AND datetime(updated_at) >= datetime('now', '-7 days')`
            )
            .get(wid) as { c: number }
        ).c;

        if (b.status === "completed" && todayJobs === 3) bonusCredited += 150;
        if (b.status === "completed" && weekJobs === 10) bonusCredited += 500;

        if (payMethod === "cash") {
          db.prepare(
            `INSERT INTO worker_wallets (worker_id, total_earned, cash_collected, commission_owed, pending_payout)
             VALUES (?, ?, ?, ?, ?)
             ON CONFLICT(worker_id) DO UPDATE SET
               total_earned = total_earned + excluded.total_earned,
               cash_collected = cash_collected + excluded.cash_collected,
               commission_owed = commission_owed + excluded.commission_owed,
               pending_payout = pending_payout + excluded.pending_payout,
               updated_at = datetime('now')`
          ).run(wid, bill.worker_net_earning + bonusCredited, bill.total_amount, bill.commission_amount, bonusCredited);
        } else {
          db.prepare(
            `INSERT INTO worker_wallets (worker_id, total_earned, pending_payout)
             VALUES (?, ?, ?)
             ON CONFLICT(worker_id) DO UPDATE SET
               total_earned = total_earned + excluded.total_earned,
               pending_payout = pending_payout + excluded.pending_payout,
               updated_at = datetime('now')`
          ).run(wid, bill.worker_net_earning + bonusCredited, bill.worker_net_earning + bonusCredited);
        }
      }
      db.exec("COMMIT");

      io.to(`booking:${bid}`).emit("booking:paid", { bookingId: bid, amount: bill.total_amount, method: payMethod });
      emitAdminEvent(io, {
        type: "booking_paid",
        title: `₹${bill.total_amount} paid (${payMethod.toUpperCase()}) for ${b.booking_code}`,
        bookingId: bid,
        amount: bill.total_amount,
      });

      if (b.worker_id) {
        const wid = String(b.worker_id);
        const totalCredited = bill.worker_net_earning + bonusCredited;
        io.to(`user:${wid}`).emit("worker:wallet_updated", {
          bookingId: bid,
          credited: totalCredited,
          bonusCredited,
          method: payMethod,
        });
        sendNotification({
          userId: wid,
          title:
            payMethod === "cash"
              ? `Cash collected ₹${bill.total_amount}${bonusCredited ? ` + ₹${bonusCredited} Bonus!` : ""}`
              : `₹${totalCredited} added to your Hunar Wallet!`,
          body:
            payMethod === "cash"
              ? `Platform fee ₹${bill.commission_amount} settled on ledger for ${b.booking_code}.`
              : `Customer paid via ${payMethod.toUpperCase()} for ${b.booking_code}. Ready to withdraw!`,
          type: "payment",
          link: "/worker/earnings",
        });
        syncWorkerToSupabase(wid).catch(() => {});
      }
      syncBookingToSupabase(bid).catch(() => {});

      res.json({ ok: true, paymentId: payId, totalAmount: bill.total_amount, bonusCredited });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Review & rating
  router.post("/bookings/:id/review", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const { rating, tags, comment } = req.body || {};
    const numRating = Math.min(5, Math.max(1, Math.round(Number(rating) || 5)));

    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b || !b.worker_id) {
      res.status(404).json({ error: "Completed booking with worker not found." });
      return;
    }

    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT OR REPLACE INTO reviews (id, booking_id, customer_id, worker_id, rating, tags, comment)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        bid,
        req.user!.id,
        String(b.worker_id),
        numRating,
        JSON.stringify(Array.isArray(tags) ? tags : []),
        comment || ""
      );

      const avgRow = db
        .prepare(`SELECT AVG(rating) as avg_r FROM reviews WHERE worker_id = ?`)
        .get(String(b.worker_id)) as { avg_r: number };
      const rounded = Math.round((avgRow.avg_r || numRating) * 100) / 100;

      db.prepare(
        `UPDATE worker_profiles SET rating_avg = ?, is_top_rated = CASE WHEN ? >= 4.7 THEN 1 ELSE 0 END WHERE user_id = ?`
      ).run(rounded, rounded, String(b.worker_id));
      db.exec("COMMIT");

      res.json({ ok: true, rating: numRating });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // 30-day warranty claim
  router.post("/bookings/:id/warranty-claim", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const reason = String(req.body?.reason || "Issue recurred within 30-day warranty period");
    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    if (!b) {
      res.status(404).json({ error: "Booking not found" });
      return;
    }
    if (b.customer_id !== req.user!.id && req.user!.role !== "admin") {
      res.status(403).json({ error: "Only the customer can raise a warranty claim." });
      return;
    }

    db.prepare(`UPDATE bookings SET warranty_claimed = 1, updated_at = datetime('now') WHERE id = ?`).run(bid);
    const compId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO complaints (id, booking_id, raised_by, subject, description, status)
       VALUES (?, ?, ?, '30-Day Warranty Claim', ?, 'open')`
    ).run(compId, bid, req.user!.id, reason);

    emitAdminEvent(io, {
      type: "warranty_claim",
      title: `30-Day Warranty Claim raised on ${b.booking_code}`,
      bookingId: bid,
    });
    res.json({ ok: true, complaintId: compId });
  });

  // SOS Safety Button
  router.post("/bookings/:id/sos", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const db = getDb();
    const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bid) as Record<string, unknown> | undefined;
    const admins = db.prepare(`SELECT id FROM users WHERE role = 'admin'`).all() as Array<{ id: string }>;
    for (const adm of admins) {
      sendNotification({
        userId: adm.id,
        title: `URGENT SOS ALERT: ${b?.booking_code || bid}`,
        body: `Triggered by ${req.user!.name} (${req.user!.phone}). Immediate review needed.`,
        type: "alert",
        link: "/admin",
      });
    }
    io.to("admin:live").emit("admin:sos_alert", {
      bookingId: bid,
      bookingCode: b?.booking_code,
      userName: req.user!.name,
      userPhone: req.user!.phone,
      timestamp: new Date().toISOString(),
    });
    res.json({
      ok: true,
      emergencyHelpline: "112",
      hunarSafetyDesk: "+91-1800-HUNAR-SOS",
      message: "SOS logged & Hunar Safety Team alerted immediately.",
    });
  });

  // Masked call bridge placeholder
  router.post("/bookings/:id/masked-call", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const db = getDb();
    const b = db.prepare(`SELECT customer_id, worker_id FROM bookings WHERE id = ?`).get(bid) as
      | { customer_id: string; worker_id: string | null }
      | undefined;
    const callee = b?.customer_id === req.user!.id ? b?.worker_id || "unknown" : b?.customer_id || "unknown";
    const info = triggerMaskedCallPlaceholder(bid, req.user!.id, callee);
    res.json({ ok: true, ...info });
  });

  // In-booking live chat
  router.get("/bookings/:id/messages", requireAuth(), (req, res) => {
    const db = getDb();
    const messages = db
      .prepare(`SELECT * FROM booking_messages WHERE booking_id = ? ORDER BY created_at ASC`)
      .all(String(req.params.id));
    res.json({ messages });
  });

  router.post("/bookings/:id/messages", requireAuth(), (req: AuthedRequest, res) => {
    const bid = String(req.params.id);
    const text = String(req.body?.message || "").trim();
    if (!text) {
      res.status(400).json({ error: "Message cannot be empty" });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO booking_messages (id, booking_id, sender_id, sender_name, message)
       VALUES (?, ?, ?, ?, ?)`
    ).run(id, bid, req.user!.id, req.user!.name, text);

    const msg = db.prepare(`SELECT * FROM booking_messages WHERE id = ?`).get(id);
    io.to(`booking:${bid}`).emit("booking:message", msg);
    res.status(201).json({ ok: true, message: msg });
  });

  // Favorites
  router.get("/favorites", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const rows = db
      .prepare(
        `SELECT f.worker_id, u.name, u.avatar_url, wp.rating_avg, wp.jobs_completed, wp.area_name,
                wp.is_police_verified, wp.is_on_duty,
                GROUP_CONCAT(c.name_en) as skills, MIN(c.id) as primary_category_id
         FROM favorites f
         JOIN users u ON u.id = f.worker_id
         JOIN worker_profiles wp ON wp.user_id = f.worker_id
         LEFT JOIN worker_skills ws ON ws.worker_id = f.worker_id
         LEFT JOIN categories c ON c.id = ws.category_id
         WHERE f.customer_id = ?
         GROUP BY f.worker_id`
      )
      .all(req.user!.id);
    res.json({ favorites: rows });
  });

  router.post("/favorites/toggle", requireAuth(), (req: AuthedRequest, res) => {
    const workerId = String(req.body?.workerId || "");
    if (!workerId) {
      res.status(400).json({ error: "workerId required" });
      return;
    }
    const db = getDb();
    const existing = db
      .prepare(`SELECT id FROM favorites WHERE customer_id = ? AND worker_id = ?`)
      .get(req.user!.id, workerId) as { id: string } | undefined;
    if (existing) {
      db.prepare(`DELETE FROM favorites WHERE id = ?`).run(existing.id);
      res.json({ ok: true, favorite: false });
    } else {
      db.prepare(`INSERT INTO favorites (id, customer_id, worker_id) VALUES (?, ?, ?)`).run(
        crypto.randomUUID(),
        req.user!.id,
        workerId
      );
      res.json({ ok: true, favorite: true });
    }
  });

  // Complaints
  router.get("/complaints", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const complaints = db
      .prepare(
        `SELECT cp.*, b.booking_code FROM complaints cp
         JOIN bookings b ON b.id = cp.booking_id
         WHERE cp.raised_by = ? ORDER BY cp.created_at DESC`
      )
      .all(req.user!.id);
    res.json({ complaints });
  });

  router.post("/complaints", requireAuth(), (req: AuthedRequest, res) => {
    const { bookingId, subject, description } = req.body || {};
    if (!bookingId || !subject || !description) {
      res.status(400).json({ error: "Booking, subject, and description are required." });
      return;
    }
    const db = getDb();
    const id = crypto.randomUUID();
    db.prepare(
      `INSERT INTO complaints (id, booking_id, raised_by, subject, description) VALUES (?, ?, ?, ?, ?)`
    ).run(id, String(bookingId), req.user!.id, String(subject), String(description));
    res.status(201).json({ ok: true, id });
  });

  // Notifications & Push Subscription
  router.get("/notifications", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const notifications = db
      .prepare(`SELECT * FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 25`)
      .all(req.user!.id);
    res.json({ notifications });
  });

  router.post("/notifications/read", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id = ?`).run(req.user!.id);
    res.json({ ok: true });
  });

  router.post("/push/subscribe", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    db.prepare(`INSERT INTO push_subscriptions (id, user_id, subscription_json) VALUES (?, ?, ?)`).run(
      crypto.randomUUID(),
      req.user!.id,
      JSON.stringify(req.body || {})
    );
    res.json({ ok: true });
  });

  return router;
}
