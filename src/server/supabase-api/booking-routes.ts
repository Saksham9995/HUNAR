import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getSessionUser, maskPhone, checkRateLimit } from "../../lib/supabase/api-auth";
import { uploadBase64ToSupabase } from "../../lib/supabase/api-storage";
import { assertBookingTransition, ACTIVE_WORKER_BOOKING_STATUSES } from "../../lib/booking-rules";
import type { BookingStatus } from "../../lib/types";
import {
  calculateCancellationFee,
  calculatePriceBreakdown,
  computeCouponDiscount,
} from "../pricing";
import { createRazorpayOrder, verifyRazorpaySignature } from "../razorpay";
import { haversineKm } from "../matching";
import { dispatchMatchOffer, errorJson, getSb, insertNotification, json } from "./helpers";

async function settleWorkerWalletOnPayment(params: {
  bookingId: string;
  workerId: string;
  paymentMethod: string;
  workerNet: number;
  commissionAmount: number;
}) {
  const sb = getSb();
  const [{ data: wallet }, { data: wp }] = await Promise.all([
    sb.from("worker_wallets").select("*").eq("worker_id", params.workerId).maybeSingle(),
    sb.from("worker_profiles").select("jobs_completed").eq("user_id", params.workerId).maybeSingle(),
  ]);

  let bonusCredited = 0;
  if (wp && Number(wp.jobs_completed) > 0 && Number(wp.jobs_completed) % 10 === 0) {
    bonusCredited = 500;
  }

  const totalEarned = Number(wallet?.total_earned || 0) + params.workerNet + bonusCredited;
  const isCash = params.paymentMethod === "cash";
  const cashCollected = Number(wallet?.cash_collected || 0) + (isCash ? params.workerNet + params.commissionAmount : 0);
  const commissionOwed = Number(wallet?.commission_owed || 0) + (isCash ? params.commissionAmount : 0);
  const pendingPayout =
    Number(wallet?.pending_payout || 0) + (isCash ? bonusCredited : params.workerNet + bonusCredited);

  await sb.from("worker_wallets").upsert(
    {
      worker_id: params.workerId,
      total_earned: totalEarned,
      cash_collected: cashCollected,
      commission_owed: commissionOwed,
      pending_payout: pendingPayout,
      paid_out_total: Number(wallet?.paid_out_total || 0),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "worker_id" }
  );

  await insertNotification({
    userId: params.workerId,
    title: isCash
      ? `Cash Collected: ₹${params.workerNet} net credited`
      : `Wallet Credited: +₹${params.workerNet + bonusCredited}`,
    body: bonusCredited
      ? `Includes +₹${bonusCredited} 10-Job Milestone Bonus!`
      : `Settled to your Hunar Captain wallet.`,
    type: "payment",
    link: "/worker/earnings",
  });

  return { bonusCredited };
}

export async function handleBookingAndUserRoutes(
  req: NextRequest,
  method: string,
  subPath: string
): Promise<NextResponse | null> {
  const user = await getSessionUser(req);
  if (!user) return errorJson("Authentication required.", 401);

  const sb = getSb();
  const uid = user.id;

  // GET /api/bookings
  if (method === "GET" && subPath === "bookings") {
    const asWorker = req.nextUrl.searchParams.get("as") === "worker" || user.role === "worker";
    const query = sb
      .from("bookings")
      .select(
        `*,
         categories!inner(name_en, name_hi, icon),
         sub_services!inner(name_en, name_hi),
         customer:users!bookings_customer_id_fkey(name, phone),
         worker:users!bookings_worker_id_fkey(name, phone)`
      )
      .eq(asWorker ? "worker_id" : "customer_id", uid)
      .order("created_at", { ascending: false });

    const { data: rows, error } = await query;
    if (error) return errorJson(error.message, 500);

    const bookings = (rows || []).map((b) => {
      const cat = b.categories as unknown as { name_en?: string; name_hi?: string; icon?: string } | null;
      const sub = b.sub_services as unknown as { name_en?: string; name_hi?: string } | null;
      const cu = b.customer as unknown as { name?: string; phone?: string } | null;
      const wu = b.worker as unknown as { name?: string; phone?: string } | null;
      return {
        ...b,
        category_name: cat?.name_en || "",
        category_name_hi: cat?.name_hi || "",
        category_icon: cat?.icon || "wrench",
        sub_service_name: sub?.name_en || "",
        sub_service_name_hi: sub?.name_hi || "",
        customer_name: cu?.name || "",
        customer_phone: cu?.phone || "",
        worker_name: wu?.name || null,
      };
    });
    return json({ bookings });
  }

  // POST /api/bookings
  if (method === "POST" && subPath === "bookings") {
    if (!checkRateLimit(`booking:${uid}`, 12, 10 * 60 * 1000)) {
      return errorJson("Too many booking requests. Please slow down.", 429);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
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
    } = body;

    if (!categoryId || !subServiceId || !addressSnapshot || typeof lat !== "number" || typeof lng !== "number") {
      return errorJson("Category, sub-service, and address with map coordinates are required.");
    }

    const [{ data: cat }, { data: sub }] = await Promise.all([
      sb.from("categories").select("*").eq("id", String(categoryId)).maybeSingle(),
      sb.from("sub_services").select("*").eq("id", String(subServiceId)).maybeSingle(),
    ]);

    if (!cat || !sub) {
      return errorJson("Selected category or sub-service not found.", 404);
    }

    const visitCharge = Math.round(Number(sub.visit_charge) * Number(cat.surge_multiplier || 1));
    let discountAmount = 0;
    let appliedCoupon: string | null = null;
    if (couponCode) {
      const { data: cp } = await sb
        .from("coupons")
        .select("*")
        .eq("code", String(couponCode).trim().toUpperCase())
        .maybeSingle();
      if (cp && cp.is_active) {
        discountAmount = computeCouponDiscount(visitCharge, {
          discount_type: cp.discount_type as "flat" | "percent",
          discount_value: Number(cp.discount_value),
          max_discount: Number(cp.max_discount),
          min_order: Number(cp.min_order),
          is_active: true,
        });
        if (discountAmount > 0) appliedCoupon = cp.code;
      }
    }

    const bill = calculatePriceBreakdown({
      visitCharge,
      approvedWorkCharge: 0,
      discountAmount,
      commissionPct: Number(cat.commission_pct),
    });

    const bookingId = crypto.randomUUID();
    const bookingCode = `HNR-${Math.floor(10000 + Math.random() * 89999)}`;
    const startOtp = String(Math.floor(1000 + Math.random() * 9000));
    let voiceNoteUrl: string | null = null;

    try {
      if (voiceNoteDataUrl && String(voiceNoteDataUrl).startsWith("data:")) {
        voiceNoteUrl = (await uploadBase64ToSupabase(String(voiceNoteDataUrl), "voice")).url;
      }

      const { error: insErr } = await sb.from("bookings").insert({
        id: bookingId,
        booking_code: bookingCode,
        customer_id: uid,
        category_id: cat.id,
        sub_service_id: sub.id,
        address_snapshot: String(addressSnapshot),
        landmark: landmark ? String(landmark) : "",
        floor_flat: floorFlat ? String(floorFlat) : "",
        lat,
        lng,
        problem_description: String(problemDescription || "Standard service request"),
        voice_note_url: voiceNoteUrl,
        booking_type: bookingType === "scheduled" ? "scheduled" : "now",
        scheduled_at: scheduledAt ? String(scheduledAt) : null,
        status: "matching",
        start_otp: startOtp,
        visit_charge: visitCharge,
        estimated_min: sub.min_estimate,
        estimated_max: sub.max_estimate,
        gst_amount: bill.gst_amount,
        discount_amount: bill.discount_amount,
        total_amount: bill.total_amount,
        commission_pct: cat.commission_pct,
        commission_amount: bill.commission_amount,
        payment_method: paymentMethod === "cash" ? "cash" : paymentMethod === "card" ? "card" : "upi",
        payment_status: "pending",
        coupon_code: appliedCoupon,
      });
      if (insErr) return errorJson(insErr.message, 500);

      await sb.from("booking_status_history").insert({
        id: crypto.randomUUID(),
        booking_id: bookingId,
        from_status: null,
        to_status: "requested",
        actor_id: uid,
        note: "Booking created by customer",
      });

      if (Array.isArray(photos)) {
        for (const p of photos.slice(0, 3)) {
          if (typeof p === "string" && p.startsWith("data:")) {
            const saved = await uploadBase64ToSupabase(p, "bookings");
            await sb.from("booking_photos").insert({
              id: crypto.randomUUID(),
              booking_id: bookingId,
              photo_url: saved.url,
            });
          }
        }
      }

      const matchRes = await dispatchMatchOffer(
        bookingId,
        preferredWorkerId ? String(preferredWorkerId) : null
      );

      return json(
        {
          ok: true,
          bookingId,
          bookingCode,
          startOtp,
          totalAmount: bill.total_amount,
          noWorkerFound: Boolean(matchRes.noWorkerFound),
        },
        201
      );
    } catch (err) {
      return errorJson((err as Error).message, 500);
    }
  }

  // Booking detail & sub-routes: /api/bookings/:id/...
  const bMatch = subPath.match(/^bookings\/([^/]+)(?:\/(.*))?$/);
  if (bMatch) {
    const bid = bMatch[1];
    const action = bMatch[2] || "";

    // GET /api/bookings/:id
    if (method === "GET" && action === "") {
      const { data: b } = await sb
        .from("bookings")
        .select(
          `*,
           categories!inner(name_en, name_hi, icon),
           sub_services!inner(name_en, name_hi),
           customer:users!bookings_customer_id_fkey(name, phone),
           worker:users!bookings_worker_id_fkey(name, phone)`
        )
        .eq("id", bid)
        .maybeSingle();

      if (!b) return errorJson("Booking not found.", 404);
      if (b.customer_id !== uid && b.worker_id !== uid && user.role !== "admin") {
        return errorJson("Forbidden", 403);
      }

      const [{ data: wp }, { data: photos }, { data: quotes }, { data: history }, { data: messages }, { data: review }] =
        await Promise.all([
          b.worker_id
            ? sb
                .from("worker_profiles")
                .select("rating_avg, jobs_completed, is_police_verified, current_lat, current_lng, area_name")
                .eq("user_id", b.worker_id)
                .maybeSingle()
            : Promise.resolve({ data: null }),
          sb.from("booking_photos").select("*").eq("booking_id", bid),
          sb
            .from("quotes_extra_charges")
            .select("*")
            .eq("booking_id", bid)
            .order("created_at", { ascending: false }),
          sb
            .from("booking_status_history")
            .select("*")
            .eq("booking_id", bid)
            .order("created_at", { ascending: true }),
          sb
            .from("booking_messages")
            .select("*")
            .eq("booking_id", bid)
            .order("created_at", { ascending: true }),
          sb.from("reviews").select("*").eq("booking_id", bid).maybeSingle(),
        ]);

      const cat = b.categories as unknown as { name_en?: string; name_hi?: string; icon?: string } | null;
      const sub = b.sub_services as unknown as { name_en?: string; name_hi?: string } | null;
      const cu = b.customer as unknown as { name?: string; phone?: string } | null;
      const wu = b.worker as unknown as { name?: string; phone?: string } | null;

      const breakdown = calculatePriceBreakdown({
        visitCharge: Number(b.visit_charge),
        approvedWorkCharge: Number(b.approved_work_charge),
        materialsCharge: Number(b.materials_charge),
        discountAmount: Number(b.discount_amount),
        tipAmount: Number(b.tip_amount),
        cancellationFee: Number(b.cancellation_fee),
        commissionPct: Number(b.commission_pct),
      });

      return json({
        booking: {
          ...b,
          category_name: cat?.name_en || "",
          category_name_hi: cat?.name_hi || "",
          category_icon: cat?.icon || "wrench",
          sub_service_name: sub?.name_en || "",
          sub_service_name_hi: sub?.name_hi || "",
          customer_name: cu?.name || "",
          customer_phone_masked: maskPhone(String(cu?.phone || "")),
          worker_name: wu?.name || null,
          worker_phone_masked: wu?.phone ? maskPhone(String(wu.phone)) : null,
          worker_rating: wp?.rating_avg || null,
          worker_jobs_completed: wp?.jobs_completed || 0,
          worker_is_police_verified: Boolean(wp?.is_police_verified),
          worker_lat: wp?.current_lat || null,
          worker_lng: wp?.current_lng || null,
          worker_area: wp?.area_name || null,
          breakdown,
        },
        photos: photos || [],
        quotes: quotes || [],
        history: history || [],
        messages: messages || [],
        review: review || null,
      });
    }

    // POST /api/bookings/:id/demo-accept
    if (method === "POST" && action === "demo-accept") {
      if (process.env.NEXT_PUBLIC_DEMO_MODE === "false") {
        return errorJson("Only available in Demo mode.", 403);
      }
      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found.", 404);
      if (b.worker_id) return json({ ok: true, workerId: b.worker_id });

      const { data: skills } = await sb.from("worker_skills").select("worker_id").eq("category_id", b.category_id);
      const skillIds = (skills || []).map((s) => s.worker_id);
      const { data: candidates } = await sb
        .from("worker_profiles")
        .select("*, users!inner(name)")
        .eq("verification_status", "approved")
        .eq("is_on_duty", true);

      const filtered = (candidates || [])
        .filter((w) => skillIds.length === 0 || skillIds.includes(w.user_id))
        .sort(
          (a, c) =>
            haversineKm(Number(b.lat), Number(b.lng), Number(a.current_lat), Number(a.current_lng)) -
            haversineKm(Number(b.lat), Number(b.lng), Number(c.current_lat), Number(c.current_lng))
        );

      const chosen = filtered[0] || (candidates || [])[0];
      if (!chosen) return errorJson("No verified ON DUTY worker available for demo accept.", 400);

      await sb
        .from("bookings")
        .update({ worker_id: chosen.user_id, status: "accepted", updated_at: new Date().toISOString() })
        .eq("id", bid);
      await sb.from("booking_status_history").insert({
        id: crypto.randomUUID(),
        booking_id: bid,
        from_status: b.status,
        to_status: "accepted",
        actor_id: chosen.user_id,
        note: "Demo Captain auto-accepted",
      });
      return json({ ok: true, workerId: chosen.user_id });
    }

    // POST /api/bookings/:id/demo-advance
    if (method === "POST" && action === "demo-advance") {
      if (process.env.NEXT_PUBLIC_DEMO_MODE === "false") {
        return errorJson("Only available in Demo mode.", 403);
      }
      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found.", 404);
      const order: BookingStatus[] = ["accepted", "on_the_way", "arrived", "work_started", "completed"];
      const idx = order.indexOf(b.status as BookingStatus);
      if (idx === -1 || idx >= order.length - 1) {
        return json({ ok: true, status: b.status });
      }
      const nextStatus = order[idx + 1];
      const patch: Record<string, unknown> = { status: nextStatus, updated_at: new Date().toISOString() };
      if (nextStatus === "completed") {
        patch.warranty_expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
      await sb.from("bookings").update(patch).eq("id", bid);
      if (nextStatus === "completed" && b.worker_id) {
        const { data: wp } = await sb
          .from("worker_profiles")
          .select("jobs_completed")
          .eq("user_id", b.worker_id)
          .maybeSingle();
        await sb
          .from("worker_profiles")
          .update({ jobs_completed: Number(wp?.jobs_completed || 0) + 1 })
          .eq("user_id", b.worker_id);
      }
      return json({ ok: true, status: nextStatus });
    }

    // POST /api/bookings/:id/retry-match
    if (method === "POST" && action === "retry-match") {
      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found", 404);
      await sb
        .from("bookings")
        .update({ status: "matching", updated_at: new Date().toISOString() })
        .eq("id", bid);
      const matchRes = await dispatchMatchOffer(bid);
      return json({ ok: true, noWorkerFound: Boolean(matchRes.noWorkerFound) });
    }

    // POST /api/bookings/:id/status
    if (method === "POST" && action === "status") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const status = String(body.status || "") as BookingStatus;
      const startOtp = body.startOtp ? String(body.startOtp) : undefined;

      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found.", 404);
      if (b.worker_id !== uid && user.role !== "admin") {
        return errorJson("Only the assigned worker can update job milestones.", 403);
      }

      try {
        assertBookingTransition(b.status as BookingStatus, status);
      } catch (e) {
        return errorJson((e as Error).message, 400);
      }

      if (status === "work_started") {
        if (!startOtp || String(startOtp).trim() !== String(b.start_otp)) {
          return errorJson("Invalid 4-digit Start OTP. Ask customer for OTP.");
        }
      }

      const patch: Record<string, unknown> = { status, updated_at: new Date().toISOString() };
      if (status === "completed") {
        patch.warranty_expires_at = new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString();
      }
      await sb.from("bookings").update(patch).eq("id", bid);
      await sb.from("booking_status_history").insert({
        id: crypto.randomUUID(),
        booking_id: bid,
        from_status: b.status,
        to_status: status,
        actor_id: uid,
        note: `Updated to ${status}`,
      });

      if (status === "completed" && b.worker_id) {
        const { data: wp } = await sb
          .from("worker_profiles")
          .select("jobs_completed")
          .eq("user_id", b.worker_id)
          .maybeSingle();
        await sb
          .from("worker_profiles")
          .update({
            jobs_completed: Number(wp?.jobs_completed || 0) + 1,
            last_idle_since: new Date().toISOString(),
          })
          .eq("user_id", b.worker_id);
      }

      await insertNotification({
        userId: b.customer_id,
        title: `Booking ${b.booking_code}: ${status.replace("_", " ").toUpperCase()}`,
        body:
          status === "completed"
            ? "Job completed! Review your itemized bill & complete payment."
            : `Your captain updated status to ${status.replace("_", " ")}.`,
        type: "booking",
        link: `/bookings/${bid}`,
      });

      return json({ ok: true, status });
    }

    // POST /api/bookings/:id/cancel
    if (method === "POST" && action === "cancel") {
      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found.", 404);
      if (b.customer_id !== uid && b.worker_id !== uid && user.role !== "admin") {
        return errorJson("Forbidden", 403);
      }
      try {
        assertBookingTransition(b.status as BookingStatus, "cancelled");
        const { fee, reason } = calculateCancellationFee(b.status as BookingStatus, Number(b.visit_charge));
        await sb
          .from("bookings")
          .update({
            status: "cancelled",
            cancellation_fee: fee,
            total_amount: fee,
            updated_at: new Date().toISOString(),
          })
          .eq("id", bid);
        await sb.from("booking_status_history").insert({
          id: crypto.randomUUID(),
          booking_id: bid,
          from_status: b.status,
          to_status: "cancelled",
          actor_id: uid,
          note: reason,
        });
        return json({ ok: true, fee, reason });
      } catch (e) {
        return errorJson((e as Error).message, 400);
      }
    }

    // POST /api/bookings/:id/quotes
    if (method === "POST" && action === "quotes") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const workCharge = Number(body.workCharge) || 0;
      const materialsCharge = Number(body.materialsCharge) || 0;
      const materialsNote = String(body.materialsNote || "");
      const reason = String(body.reason || "");

      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b || b.worker_id !== uid) {
        return errorJson("Only assigned worker can submit an estimate quote.", 403);
      }
      if (!reason || workCharge < 0 || materialsCharge < 0) {
        return errorJson("Reason and non-negative amounts required.");
      }

      const id = crypto.randomUUID();
      await sb.from("quotes_extra_charges").insert({
        id,
        booking_id: bid,
        worker_id: uid,
        work_charge: workCharge,
        materials_charge: materialsCharge,
        materials_note: materialsNote,
        reason,
        status: "pending",
      });

      await insertNotification({
        userId: b.customer_id,
        title: `New Work Estimate for ${b.booking_code}`,
        body: `₹${workCharge + materialsCharge} — Tap to Approve or Reject before work begins.`,
        type: "quote",
        link: `/bookings/${bid}`,
      });

      return json({ ok: true, id }, 201);
    }

    // POST /api/bookings/:id/quotes/:quoteId/respond
    const qMatch = action.match(/^quotes\/([^/]+)\/respond$/);
    if (method === "POST" && qMatch) {
      const quoteId = qMatch[1];
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const approved = Boolean(body.approved);

      const [{ data: b }, { data: q }] = await Promise.all([
        sb.from("bookings").select("*").eq("id", bid).maybeSingle(),
        sb.from("quotes_extra_charges").select("*").eq("id", quoteId).eq("booking_id", bid).maybeSingle(),
      ]);

      if (!b || b.customer_id !== uid) return errorJson("Only the customer can respond to quotes.", 403);
      if (!q || q.status !== "pending") return errorJson("Pending quote not found.", 404);

      const newStatus = approved ? "approved" : "rejected";
      await sb
        .from("quotes_extra_charges")
        .update({ status: newStatus, responded_at: new Date().toISOString() })
        .eq("id", quoteId);

      if (approved) {
        const newWork = Number(b.approved_work_charge) + Number(q.work_charge);
        const newMat = Number(b.materials_charge) + Number(q.materials_charge);
        const bill = calculatePriceBreakdown({
          visitCharge: Number(b.visit_charge),
          approvedWorkCharge: newWork,
          materialsCharge: newMat,
          discountAmount: Number(b.discount_amount),
          tipAmount: Number(b.tip_amount),
          commissionPct: Number(b.commission_pct),
        });
        await sb
          .from("bookings")
          .update({
            approved_work_charge: newWork,
            materials_charge: newMat,
            gst_amount: bill.gst_amount,
            total_amount: bill.total_amount,
            commission_amount: bill.commission_amount,
            updated_at: new Date().toISOString(),
          })
          .eq("id", bid);
      }

      if (b.worker_id) {
        await insertNotification({
          userId: b.worker_id,
          title: `Estimate ${approved ? "Approved ✅" : "Rejected ❌"}`,
          body: `Customer responded to quote on ${b.booking_code}.`,
          type: "quote",
          link: `/worker`,
        });
      }
      return json({ ok: true, status: newStatus });
    }

    // POST /api/bookings/:id/razorpay/order
    if (method === "POST" && action === "razorpay/order") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const tipAmount = Math.max(0, Math.round(Number(body.tipAmount) || 0));

      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found.", 404);
      if (b.customer_id !== uid && user.role !== "admin") return errorJson("Forbidden", 403);
      if (b.payment_status === "paid") return errorJson("This booking is already paid.");

      const bill = calculatePriceBreakdown({
        visitCharge: Number(b.visit_charge),
        approvedWorkCharge: Number(b.approved_work_charge),
        materialsCharge: Number(b.materials_charge),
        discountAmount: Number(b.discount_amount),
        tipAmount,
        commissionPct: Number(b.commission_pct),
      });

      const [cuRes, wuRes] = await Promise.all([
        sb.from("users").select("name, phone").eq("id", b.customer_id).maybeSingle(),
        b.worker_id ? sb.from("users").select("name").eq("id", b.worker_id).maybeSingle() : Promise.resolve({ data: null }),
      ]);

      try {
        const order = await createRazorpayOrder({
          amountInr: bill.total_amount,
          receipt: String(b.booking_code),
          notes: { bookingId: bid, customerId: String(b.customer_id) },
        });
        return json({
          ok: true,
          ...order,
          bookingCode: b.booking_code,
          customerName: cuRes.data?.name || "Hunar Customer",
          customerPhone: cuRes.data?.phone || "",
          workerName: wuRes.data?.name || "Hunar Partner",
        });
      } catch (err) {
        return errorJson((err as Error).message, 502);
      }
    }

    // POST /api/bookings/:id/pay
    if (method === "POST" && action === "pay") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const paymentMethod = String(body.paymentMethod || "upi");
      const tipAmount = Math.max(0, Math.round(Number(body.tipAmount) || 0));
      const razorpay_order_id = body.razorpay_order_id ? String(body.razorpay_order_id) : undefined;
      const razorpay_payment_id = body.razorpay_payment_id ? String(body.razorpay_payment_id) : undefined;
      const razorpay_signature = body.razorpay_signature ? String(body.razorpay_signature) : undefined;

      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found", 404);
      if (b.customer_id !== uid && user.role !== "admin") return errorJson("Forbidden", 403);
      if (b.payment_status === "paid") return errorJson("This booking is already paid.");

      if (paymentMethod !== "cash" && razorpay_signature && razorpay_order_id && razorpay_payment_id) {
        const valid = verifyRazorpaySignature({
          orderId: razorpay_order_id,
          paymentId: razorpay_payment_id,
          signature: razorpay_signature,
        });
        if (!valid) return errorJson("Razorpay payment signature verification failed.");
      }

      const bill = calculatePriceBreakdown({
        visitCharge: Number(b.visit_charge),
        approvedWorkCharge: Number(b.approved_work_charge),
        materialsCharge: Number(b.materials_charge),
        discountAmount: Number(b.discount_amount),
        tipAmount,
        commissionPct: Number(b.commission_pct),
      });

      const methodClean = paymentMethod === "cash" ? "cash" : paymentMethod === "card" ? "card" : "upi";
      const orderId = razorpay_order_id || `order_hunar_${Date.now()}`;
      const payId = razorpay_payment_id || `pay_${crypto.randomUUID().slice(0, 12)}`;

      await sb
        .from("bookings")
        .update({
          tip_amount: tipAmount,
          gst_amount: bill.gst_amount,
          total_amount: bill.total_amount,
          commission_amount: bill.commission_amount,
          payment_method: methodClean,
          payment_status: "paid",
          updated_at: new Date().toISOString(),
        })
        .eq("id", bid);

      await sb.from("payments").insert({
        id: crypto.randomUUID(),
        booking_id: bid,
        customer_id: b.customer_id,
        method: methodClean,
        amount: bill.total_amount,
        razorpay_order_id: orderId,
        razorpay_payment_id: payId,
        status: "paid",
      });

      let bonusCredited = 0;
      if (b.worker_id) {
        const res = await settleWorkerWalletOnPayment({
          bookingId: bid,
          workerId: String(b.worker_id),
          paymentMethod: methodClean,
          workerNet: bill.worker_net_earning,
          commissionAmount: bill.commission_amount,
        });
        bonusCredited = res.bonusCredited;
      }

      return json({ ok: true, paidAmount: bill.total_amount, paymentId: payId, bonusCredited });
    }

    // POST /api/bookings/:id/review
    if (method === "POST" && action === "review") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const numRating = Math.min(5, Math.max(1, Math.round(Number(body.rating) || 5)));
      const tags = Array.isArray(body.tags) ? body.tags : [];
      const comment = String(body.comment || "");

      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b || !b.worker_id) return errorJson("Completed booking with worker required.", 400);
      if (b.customer_id !== uid && user.role !== "admin") return errorJson("Only customer can review.", 403);

      await sb.from("reviews").upsert(
        {
          id: crypto.randomUUID(),
          booking_id: bid,
          customer_id: uid,
          worker_id: b.worker_id,
          rating: numRating,
          tags,
          comment,
        },
        { onConflict: "booking_id" }
      );

      const { data: allRevs } = await sb.from("reviews").select("rating").eq("worker_id", b.worker_id);
      if (allRevs && allRevs.length > 0) {
        const avg = allRevs.reduce((s, r) => s + Number(r.rating), 0) / allRevs.length;
        const rounded = Math.round(avg * 100) / 100;
        await sb
          .from("worker_profiles")
          .update({ rating_avg: rounded, is_top_rated: rounded >= 4.7 })
          .eq("user_id", b.worker_id);
      }
      return json({ ok: true, rating: numRating });
    }

    // POST /api/bookings/:id/warranty-claim
    if (method === "POST" && action === "warranty-claim") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const reason = String(body.reason || "Issue recurred within 30-day warranty period");
      const { data: b } = await sb.from("bookings").select("*").eq("id", bid).maybeSingle();
      if (!b) return errorJson("Booking not found", 404);
      if (b.customer_id !== uid && user.role !== "admin") {
        return errorJson("Only the customer can raise a warranty claim.", 403);
      }

      await sb
        .from("bookings")
        .update({ warranty_claimed: true, updated_at: new Date().toISOString() })
        .eq("id", bid);

      const compId = crypto.randomUUID();
      await sb.from("complaints").insert({
        id: compId,
        booking_id: bid,
        raised_by: uid,
        subject: "30-Day Warranty Claim",
        description: reason,
        status: "open",
      });
      return json({ ok: true, complaintId: compId });
    }

    // POST /api/bookings/:id/sos
    if (method === "POST" && action === "sos") {
      const [{ data: b }, { data: admins }] = await Promise.all([
        sb.from("bookings").select("booking_code").eq("id", bid).maybeSingle(),
        sb.from("users").select("id").eq("role", "admin"),
      ]);
      for (const adm of admins || []) {
        await insertNotification({
          userId: adm.id,
          title: `URGENT SOS ALERT: ${b?.booking_code || bid}`,
          body: `Triggered by ${user.name} (${user.phone}). Immediate review needed.`,
          type: "alert",
          link: "/admin",
        });
      }
      return json({
        ok: true,
        emergencyHelpline: "112",
        hunarSafetyDesk: "+91-1800-HUNAR-SOS",
        message: "SOS logged & Hunar Safety Team alerted immediately.",
      });
    }

    // POST /api/bookings/:id/masked-call
    if (method === "POST" && action === "masked-call") {
      return json({
        ok: true,
        virtualNumber: "+91-80-4568-XXXX",
        pin: String(Math.floor(1000 + Math.random() * 9000)),
        message: "Demo masked bridge ready (Exotel/Twilio Voice webhook placeholder).",
      });
    }

    // GET/POST /api/bookings/:id/messages
    if (action === "messages") {
      if (method === "GET") {
        const { data: messages } = await sb
          .from("booking_messages")
          .select("*")
          .eq("booking_id", bid)
          .order("created_at", { ascending: true });
        return json({ messages: messages || [] });
      }
      if (method === "POST") {
        const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
        const text = String(body.message || "").trim();
        if (!text) return errorJson("Message cannot be empty");
        const id = crypto.randomUUID();
        const { data: msg } = await sb
          .from("booking_messages")
          .insert({
            id,
            booking_id: bid,
            sender_id: uid,
            sender_name: user.name,
            message: text,
          })
          .select("*")
          .single();
        return json({ ok: true, message: msg }, 201);
      }
    }
  }

  // Favorites
  if (method === "GET" && subPath === "favorites") {
    const { data: rows } = await sb
      .from("favorites")
      .select("worker_id, users!favorites_worker_id_fkey(name, avatar_url)")
      .eq("customer_id", uid);

    const workerIds = (rows || []).map((r) => r.worker_id);
    if (workerIds.length === 0) return json({ favorites: [] });

    const [{ data: profiles }, { data: skills }] = await Promise.all([
      sb.from("worker_profiles").select("*").in("user_id", workerIds),
      sb.from("worker_skills").select("worker_id, categories!inner(id, name_en)").in("worker_id", workerIds),
    ]);

    const favorites = (rows || []).map((r) => {
      const u = r.users as unknown as { name?: string; avatar_url?: string } | null;
      const wp = (profiles || []).find((p) => p.user_id === r.worker_id);
      const wks = (skills || []).filter((s) => s.worker_id === r.worker_id);
      return {
        worker_id: r.worker_id,
        name: u?.name || "Partner",
        avatar_url: u?.avatar_url || null,
        rating_avg: wp?.rating_avg || 5,
        jobs_completed: wp?.jobs_completed || 0,
        area_name: wp?.area_name || "",
        is_police_verified: Boolean(wp?.is_police_verified),
        is_on_duty: Boolean(wp?.is_on_duty),
        skills: wks.map((s) => (s.categories as unknown as { name_en: string }).name_en).join(","),
        primary_category_id: (wks[0]?.categories as unknown as { id: string } | undefined)?.id || null,
      };
    });
    return json({ favorites });
  }

  if (method === "POST" && subPath === "favorites/toggle") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const workerId = String(body.workerId || "");
    if (!workerId) return errorJson("workerId required");

    const { data: existing } = await sb
      .from("favorites")
      .select("id")
      .eq("customer_id", uid)
      .eq("worker_id", workerId)
      .maybeSingle();

    if (existing) {
      await sb.from("favorites").delete().eq("id", existing.id);
      return json({ ok: true, favorite: false });
    }
    await sb.from("favorites").insert({ id: crypto.randomUUID(), customer_id: uid, worker_id: workerId });
    return json({ ok: true, favorite: true });
  }

  // Complaints
  if (subPath === "complaints") {
    if (method === "GET") {
      const { data: rows } = await sb
        .from("complaints")
        .select("*, bookings!inner(booking_code)")
        .eq("raised_by", uid)
        .order("created_at", { ascending: false });
      return json({
        complaints: (rows || []).map((c) => ({
          ...c,
          booking_code: (c.bookings as unknown as { booking_code?: string })?.booking_code || "",
        })),
      });
    }
    if (method === "POST") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const { bookingId, subject, description } = body;
      if (!bookingId || !subject || !description) {
        return errorJson("Booking, subject, and description are required.");
      }
      const id = crypto.randomUUID();
      await sb.from("complaints").insert({
        id,
        booking_id: String(bookingId),
        raised_by: uid,
        subject: String(subject),
        description: String(description),
        status: "open",
      });
      return json({ ok: true, id }, 201);
    }
  }

  // Notifications
  if (method === "GET" && subPath === "notifications") {
    const { data: notifications } = await sb
      .from("notifications")
      .select("*")
      .eq("user_id", uid)
      .order("created_at", { ascending: false })
      .limit(25);
    return json({ notifications: notifications || [] });
  }

  if (method === "POST" && subPath === "notifications/read") {
    await sb.from("notifications").update({ is_read: true }).eq("user_id", uid);
    return json({ ok: true });
  }

  if (method === "POST" && subPath === "push/subscribe") {
    const body = await req.json().catch(() => ({}));
    await sb.from("push_subscriptions").insert({
      id: crypto.randomUUID(),
      user_id: uid,
      subscription_json: JSON.stringify(body),
    });
    return json({ ok: true });
  }

  return null;
}
