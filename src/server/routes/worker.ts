import { Router } from "express";
import crypto from "node:crypto";
import type { Server as SocketIOServer } from "socket.io";
import { getDb } from "../db";
import { requireAuth, type AuthedRequest } from "../auth";
import { saveBase64Upload } from "../storage";
import { emitAdminEvent, getPendingOfferForWorker, handleWorkerOfferResponse } from "../realtime";
import { syncWorkerToSupabase } from "../supabase-sync";
import { ACTIVE_WORKER_BOOKING_STATUSES } from "../../lib/booking-rules";

export function createWorkerRouter(io: SocketIOServer): Router {
  const router = Router();

  router.get("/dashboard", requireAuth(), (req: AuthedRequest, res) => {
    const db = getDb();
    const uid = req.user!.id;

    let profile = db.prepare(`SELECT * FROM worker_profiles WHERE user_id = ?`).get(uid) as
      | Record<string, unknown>
      | undefined;
    if (!profile) {
      db.prepare(`INSERT INTO worker_profiles (user_id, verification_status) VALUES (?, 'draft')`).run(uid);
      db.prepare(`INSERT OR IGNORE INTO worker_wallets (worker_id) VALUES (?)`).run(uid);
      profile = db.prepare(`SELECT * FROM worker_profiles WHERE user_id = ?`).get(uid) as Record<string, unknown>;
    }

    const skills = db
      .prepare(
        `SELECT c.id, c.slug, c.name_en, c.name_hi FROM worker_skills ws
         JOIN categories c ON c.id = ws.category_id WHERE ws.worker_id = ?`
      )
      .all(uid);

    const documents = db
      .prepare(`SELECT id, doc_type, file_url, verified, created_at FROM worker_documents WHERE worker_id = ?`)
      .all(uid);

    const activeBooking = db
      .prepare(
        `SELECT b.*, u.name as customer_name, u.phone as customer_phone,
                c.name_en as category_name, s.name_en as sub_service_name
         FROM bookings b
         JOIN users u ON u.id = b.customer_id
         JOIN categories c ON c.id = b.category_id
         JOIN sub_services s ON s.id = b.sub_service_id
         WHERE b.worker_id = ? AND b.status IN (${ACTIVE_WORKER_BOOKING_STATUSES.map(() => "?").join(",")})
         ORDER BY b.created_at DESC LIMIT 1`
      )
      .get(uid, ...ACTIVE_WORKER_BOOKING_STATUSES);

    const recentJobs = db
      .prepare(
        `SELECT b.*, u.name as customer_name, c.name_en as category_name, s.name_en as sub_service_name
         FROM bookings b
         JOIN users u ON u.id = b.customer_id
         JOIN categories c ON c.id = b.category_id
         JOIN sub_services s ON s.id = b.sub_service_id
         WHERE b.worker_id = ?
         ORDER BY b.created_at DESC LIMIT 15`
      )
      .all(uid);

    const wallet = db.prepare(`SELECT * FROM worker_wallets WHERE worker_id = ?`).get(uid);
    const payouts = db
      .prepare(`SELECT * FROM payouts WHERE worker_id = ? ORDER BY created_at DESC LIMIT 10`)
      .all(uid);

    const reviews = db
      .prepare(
        `SELECT r.*, u.name as customer_name FROM reviews r
         JOIN users u ON u.id = r.customer_id WHERE r.worker_id = ? ORDER BY r.created_at DESC LIMIT 10`
      )
      .all(uid);

    const todayRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount - commission_amount), 0) as today_earn, COUNT(*) as today_jobs
         FROM bookings WHERE worker_id = ? AND status = 'completed' AND date(updated_at) = date('now')`
      )
      .get(uid) as { today_earn: number; today_jobs: number };

    const weekRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount - commission_amount), 0) as week_earn, COUNT(*) as week_jobs
         FROM bookings WHERE worker_id = ? AND status = 'completed' AND datetime(updated_at) >= datetime('now', '-7 days')`
      )
      .get(uid) as { week_earn: number; week_jobs: number };

    const monthRow = db
      .prepare(
        `SELECT COALESCE(SUM(total_amount - commission_amount), 0) as month_earn, COUNT(*) as month_jobs
         FROM bookings WHERE worker_id = ? AND status = 'completed' AND datetime(updated_at) >= datetime('now', '-30 days')`
      )
      .get(uid) as { month_earn: number; month_jobs: number };

    res.json({
      profile: {
        ...profile,
        languages_spoken: JSON.parse(String(profile.languages_spoken || '["Hindi","English"]')),
        is_on_duty: Number(profile.is_on_duty) === 1,
        is_police_verified: Number(profile.is_police_verified) === 1,
        is_top_rated: Number(profile.is_top_rated) === 1,
      },
      skills,
      documents,
      activeBooking: activeBooking || null,
      recentJobs,
      wallet,
      payouts,
      reviews,
      stats: {
        today: todayRow,
        week: weekRow,
        month: monthRow,
        weeklyIncentiveTarget: 10,
        weeklyIncentiveBonus: 500,
      },
      pendingOffer: getPendingOfferForWorker(uid),
    });
  });

  router.post("/onboarding", requireAuth(), async (req: AuthedRequest, res) => {
    if (req.user!.role === "admin") {
      res.status(403).json({
        error: "Admin accounts cannot onboard as workers. Please sign in with a phone number on /auth.",
      });
      return;
    }
    const uid = req.user!.id;
    const {
      name,
      age,
      city,
      area_name,
      languages_spoken,
      experience_years,
      bio,
      category_ids,
      service_radius_km,
      base_lat,
      base_lng,
      upi_id,
      bank_account_masked,
      documents,
    } = req.body || {};

    if (!name || !Array.isArray(category_ids) || category_ids.length === 0) {
      res.status(400).json({ error: "Name and at least one service category are required." });
      return;
    }

    const db = getDb();
    db.exec("BEGIN");
    try {
      db.prepare(`UPDATE users SET name = ?, role = 'worker', can_act_as_worker = 1, updated_at = datetime('now') WHERE id = ?`).run(
        String(name).trim(),
        uid
      );

      const lat = typeof base_lat === "number" ? base_lat : 28.4946;
      const lng = typeof base_lng === "number" ? base_lng : 77.0888;

      db.prepare(
        `INSERT INTO worker_profiles (
           user_id, age, city, area_name, languages_spoken, experience_years, bio,
           verification_status, base_lat, base_lng, current_lat, current_lng,
           service_radius_km, upi_id, bank_account_masked, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?, ?, ?, ?, datetime('now'))
         ON CONFLICT(user_id) DO UPDATE SET
           age = excluded.age,
           city = excluded.city,
           area_name = excluded.area_name,
           languages_spoken = excluded.languages_spoken,
           experience_years = excluded.experience_years,
           bio = excluded.bio,
           verification_status = CASE WHEN worker_profiles.verification_status = 'approved' THEN 'approved' ELSE 'pending' END,
           base_lat = excluded.base_lat,
           base_lng = excluded.base_lng,
           current_lat = excluded.current_lat,
           current_lng = excluded.current_lng,
           service_radius_km = excluded.service_radius_km,
           upi_id = excluded.upi_id,
           bank_account_masked = excluded.bank_account_masked,
           updated_at = datetime('now')`
      ).run(
        uid,
        Number(age) || 28,
        city || "Gurugram",
        area_name || "DLF Phase 3",
        JSON.stringify(Array.isArray(languages_spoken) ? languages_spoken : ["Hindi", "English"]),
        Number(experience_years) || 1,
        bio || "",
        lat,
        lng,
        lat,
        lng,
        Number(service_radius_km) || 5,
        upi_id || "",
        bank_account_masked || ""
      );

      db.prepare(`INSERT OR IGNORE INTO worker_wallets (worker_id) VALUES (?)`).run(uid);

      db.prepare(`DELETE FROM worker_skills WHERE worker_id = ?`).run(uid);
      for (const cid of category_ids) {
        db.prepare(`INSERT INTO worker_skills (id, worker_id, category_id) VALUES (?, ?, ?)`).run(
          crypto.randomUUID(),
          uid,
          String(cid)
        );
      }

      // Save uploaded KYC docs (aadhaar_front, aadhaar_back, live_selfie, skill_cert, police_verification)
      if (documents && typeof documents === "object") {
        for (const [docType, dataUrl] of Object.entries(documents as Record<string, string>)) {
          if (!dataUrl || !dataUrl.startsWith("data:")) continue;
          const saved = saveBase64Upload(dataUrl, "documents");
          db.prepare(
            `INSERT INTO worker_documents (id, worker_id, doc_type, file_url, encrypted_ref)
             VALUES (?, ?, ?, ?, ?)`
          ).run(crypto.randomUUID(), uid, docType, saved.url, saved.encryptedRef);
          if (docType === "live_selfie") {
            db.prepare(`UPDATE users SET avatar_url = ? WHERE id = ?`).run(saved.url, uid);
          }
        }
      }

      db.exec("COMMIT");
      await syncWorkerToSupabase(uid);
      emitAdminEvent(io, {
        type: "worker_kyc_submitted",
        title: `${name} submitted Worker KYC for review`,
        workerId: uid,
      });
      res.json({ ok: true, status: "pending" });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(400).json({ error: (err as Error).message });
    }
  });

  router.post("/duty", requireAuth(), (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const isOnDuty = Boolean(req.body?.isOnDuty);
    const db = getDb();

    const profile = db.prepare(`SELECT verification_status FROM worker_profiles WHERE user_id = ?`).get(uid) as
      | { verification_status: string }
      | undefined;

    if (!profile) {
      res.status(404).json({ error: "Complete worker onboarding first." });
      return;
    }
    if (isOnDuty && profile.verification_status !== "approved") {
      res.status(403).json({ error: "Your profile is pending admin verification before going ON DUTY." });
      return;
    }

    db.prepare(
      `UPDATE worker_profiles
       SET is_on_duty = ?,
           last_duty_toggle_at = datetime('now'),
           last_idle_since = CASE WHEN ? = 1 THEN datetime('now') ELSE last_idle_since END,
           updated_at = datetime('now')
       WHERE user_id = ?`
    ).run(isOnDuty ? 1 : 0, isOnDuty ? 1 : 0, uid);

    io.to("admin:live").emit("admin:worker_duty", { workerId: uid, isOnDuty });
    emitAdminEvent(io, {
      type: "worker_duty",
      title: `${req.user!.name} is now ${isOnDuty ? "ON DUTY" : "OFF DUTY"}`,
      workerId: uid,
    });
    syncWorkerToSupabase(uid).catch(() => {});
    res.json({ ok: true, isOnDuty });
  });

  router.post("/demo-approve", requireAuth(), (req: AuthedRequest, res) => {
    if (process.env.NODE_ENV === "production") {
      res.status(403).json({ error: "Only available in Demo / Dev mode." });
      return;
    }
    const uid = req.user!.id;
    const db = getDb();
    db.prepare(
      `UPDATE worker_profiles SET verification_status = 'approved', verification_note = 'Demo quick-approved', updated_at = datetime('now') WHERE user_id = ?`
    ).run(uid);
    db.prepare(`UPDATE worker_documents SET verified = 1 WHERE worker_id = ?`).run(uid);
    syncWorkerToSupabase(uid).catch(() => {});
    res.json({ ok: true, status: "approved" });
  });

  router.post("/demo-offer", requireAuth(), (req: AuthedRequest, res) => {
    if (process.env.NODE_ENV === "production") {
      res.status(403).json({ error: "Demo offer only available in dev/demo mode." });
      return;
    }
    const uid = req.user!.id;
    const db = getDb();
    const wp = db.prepare(`SELECT * FROM worker_profiles WHERE user_id = ?`).get(uid) as
      | Record<string, unknown>
      | undefined;
    if (!wp || wp.verification_status !== "approved" || Number(wp.is_on_duty) !== 1) {
      res.status(400).json({ error: "Turn ON DUTY first to receive demo job requests." });
      return;
    }

    const skill = db
      .prepare(
        `SELECT c.id, c.name_en FROM worker_skills ws
         JOIN categories c ON c.id = ws.category_id
         WHERE ws.worker_id = ? LIMIT 1`
      )
      .get(uid) as { id: string; name_en: string } | undefined;

    const category =
      skill ||
      (db.prepare(`SELECT id, name_en FROM categories LIMIT 1`).get() as { id: string; name_en: string });
    const sub = db
      .prepare(`SELECT * FROM sub_services WHERE category_id = ? LIMIT 1`)
      .get(category.id) as { id: string; name_en: string; visit_charge: number; min_estimate: number; max_estimate: number };
    const customer = db
      .prepare(`SELECT id, name FROM users WHERE role = 'customer' AND id != ? LIMIT 1`)
      .get(uid) as { id: string; name: string } | undefined;

    const custId = customer?.id || uid;
    const bookingId = crypto.randomUUID();
    const bookingCode = `HNR-${Math.floor(10000 + Math.random() * 89999)}`;
    const custLat = Number(wp.current_lat || 28.4946) + 0.006;
    const custLng = Number(wp.current_lng || 77.0888) + 0.005;

    db.prepare(
      `INSERT INTO bookings (
         id, booking_code, customer_id, category_id, sub_service_id,
         address_snapshot, landmark, floor_flat, lat, lng,
         problem_description, booking_type, status, start_otp,
         visit_charge, estimated_min, estimated_max, total_amount,
         commission_pct, payment_method, payment_status
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'now', 'matching', '1234', ?, ?, ?, ?, 15, 'upi', 'pending')`
    ).run(
      bookingId,
      bookingCode,
      custId,
      category.id,
      sub.id,
      `Tower C, ${wp.area_name || "DLF Phase 3"}, Gurugram`,
      "Near Main Gate",
      "Flat 402, 4th Floor",
      custLat,
      custLng,
      `Demo request: Need urgent ${sub.name_en} help.`,
      sub.visit_charge,
      sub.min_estimate,
      sub.max_estimate,
      sub.visit_charge
    );

    const offerPayload = {
      bookingId,
      bookingCode,
      categoryName: category.name_en,
      subServiceName: sub.name_en,
      addressSnapshot: `Tower C, ${wp.area_name || "DLF Phase 3"}, Gurugram`,
      landmark: "Near Main Gate",
      distanceKm: 0.8,
      etaMinutes: 5,
      visitCharge: sub.visit_charge,
      estimatedMin: sub.min_estimate,
      estimatedMax: sub.max_estimate,
      problemDescription: `Demo request: Need urgent ${sub.name_en} help.`,
      photos: [],
      expiresInSeconds: 35,
    };

    io.to(`user:${uid}`).emit("worker:job_offer", offerPayload);
    res.json({ ok: true, offer: offerPayload });
  });

  router.post("/offer/respond", requireAuth(), (req: AuthedRequest, res) => {
    const { bookingId, accepted } = req.body || {};
    if (!bookingId) {
      res.status(400).json({ error: "bookingId required" });
      return;
    }
    const result = handleWorkerOfferResponse(io, String(bookingId), req.user!.id, Boolean(accepted));
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post("/payout/request", requireAuth(), (req: AuthedRequest, res) => {
    const uid = req.user!.id;
    const db = getDb();
    const wallet = db.prepare(`SELECT * FROM worker_wallets WHERE worker_id = ?`).get(uid) as
      | { pending_payout: number }
      | undefined;
    const profile = db.prepare(`SELECT upi_id, bank_account_masked FROM worker_profiles WHERE user_id = ?`).get(uid) as
      | { upi_id: string; bank_account_masked: string }
      | undefined;

    if (!wallet || wallet.pending_payout < 100) {
      res.status(400).json({ error: "Minimum payout withdrawal is ₹100." });
      return;
    }

    const amount = wallet.pending_payout;
    const id = crypto.randomUUID();
    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO payouts (id, worker_id, amount, upi_or_bank, status)
         VALUES (?, ?, ?, ?, 'pending')`
      ).run(id, uid, amount, profile?.upi_id || profile?.bank_account_masked || "UPI On File");
      db.prepare(`UPDATE worker_wallets SET pending_payout = 0, updated_at = datetime('now') WHERE worker_id = ?`).run(
        uid
      );
      db.exec("COMMIT");
      emitAdminEvent(io, {
        type: "payout_requested",
        title: `${req.user!.name} requested ₹${amount} payout`,
        workerId: uid,
        amount,
      });
      syncWorkerToSupabase(uid).catch(() => {});
      res.json({ ok: true, id, amount });
    } catch (err) {
      db.exec("ROLLBACK");
      res.status(500).json({ error: (err as Error).message });
    }
  });

  return router;
}
