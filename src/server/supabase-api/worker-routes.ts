import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "../../lib/supabase/api-auth";
import { uploadBase64ToSupabase } from "../../lib/supabase/api-storage";
import { ACTIVE_WORKER_BOOKING_STATUSES } from "../../lib/booking-rules";
import { errorJson, findPendingOfferForWorker, getSb, insertNotification, json } from "./helpers";

export async function handleWorkerRoutes(
  req: NextRequest,
  method: string,
  subPath: string
): Promise<NextResponse | null> {
  const user = await getSessionUser(req);
  if (!user) return errorJson("Authentication required.", 401);

  const sb = getSb();
  const uid = user.id;

  if (method === "GET" && subPath === "dashboard") {
    let { data: profile } = await sb.from("worker_profiles").select("*").eq("user_id", uid).maybeSingle();
    if (!profile) {
      await sb.from("worker_profiles").insert({ user_id: uid, verification_status: "draft" });
      await sb.from("worker_wallets").upsert({ worker_id: uid }, { onConflict: "worker_id" });
      const created = await sb.from("worker_profiles").select("*").eq("user_id", uid).single();
      profile = created.data;
    }

    const [{ data: skillRows }, { data: documents }, { data: activeRows }, { data: recentRows }, { data: wallet }, { data: payouts }, { data: reviewRows }, { data: completedRows }] =
      await Promise.all([
        sb.from("worker_skills").select("categories!inner(id, slug, name_en, name_hi)").eq("worker_id", uid),
        sb
          .from("worker_documents")
          .select("id, doc_type, file_url, verified, created_at")
          .eq("worker_id", uid),
        sb
          .from("bookings")
          .select(
            `*,
             users!bookings_customer_id_fkey(name, phone),
             categories!inner(name_en),
             sub_services!inner(name_en)`
          )
          .eq("worker_id", uid)
          .in("status", ACTIVE_WORKER_BOOKING_STATUSES)
          .order("created_at", { ascending: false })
          .limit(1),
        sb
          .from("bookings")
          .select(
            `*,
             users!bookings_customer_id_fkey(name),
             categories!inner(name_en),
             sub_services!inner(name_en)`
          )
          .eq("worker_id", uid)
          .order("created_at", { ascending: false })
          .limit(15),
        sb.from("worker_wallets").select("*").eq("worker_id", uid).maybeSingle(),
        sb.from("payouts").select("*").eq("worker_id", uid).order("created_at", { ascending: false }).limit(10),
        sb
          .from("reviews")
          .select("*, users!reviews_customer_id_fkey(name)")
          .eq("worker_id", uid)
          .order("created_at", { ascending: false })
          .limit(10),
        sb
          .from("bookings")
          .select("total_amount, commission_amount, updated_at")
          .eq("worker_id", uid)
          .eq("status", "completed"),
      ]);

    const skills = (skillRows || []).map((r) => r.categories);

    const mapBookingSummary = (b: Record<string, unknown>) => {
      const cust = b.users as unknown as { name?: string; phone?: string } | null;
      const cat = b.categories as unknown as { name_en?: string } | null;
      const sub = b.sub_services as unknown as { name_en?: string } | null;
      return {
        ...b,
        customer_name: cust?.name || "Customer",
        customer_phone: cust?.phone || "",
        category_name: cat?.name_en || "",
        sub_service_name: sub?.name_en || "",
      };
    };

    const activeBooking = activeRows?.[0] ? mapBookingSummary(activeRows[0] as Record<string, unknown>) : null;
    const recentJobs = (recentRows || []).map((r) => mapBookingSummary(r as Record<string, unknown>));
    const reviews = (reviewRows || []).map((r) => {
      const cu = r.users as unknown as { name?: string } | null;
      return { ...r, customer_name: cu?.name || "Customer" };
    });

    const nowMs = Date.now();
    const startOfToday = new Date();
    startOfToday.setHours(0, 0, 0, 0);
    const todayMs = startOfToday.getTime();
    const weekMs = nowMs - 7 * 24 * 60 * 60 * 1000;
    const monthMs = nowMs - 30 * 24 * 60 * 60 * 1000;

    let today_earn = 0;
    let today_jobs = 0;
    let week_earn = 0;
    let week_jobs = 0;
    let month_earn = 0;
    let month_jobs = 0;

    for (const c of completedRows || []) {
      const net = Number(c.total_amount || 0) - Number(c.commission_amount || 0);
      const t = new Date(String(c.updated_at)).getTime();
      if (t >= todayMs) {
        today_earn += net;
        today_jobs += 1;
      }
      if (t >= weekMs) {
        week_earn += net;
        week_jobs += 1;
      }
      if (t >= monthMs) {
        month_earn += net;
        month_jobs += 1;
      }
    }

    const pendingOffer = await findPendingOfferForWorker(uid);

    return json({
      profile: {
        ...profile,
        languages_spoken: Array.isArray(profile?.languages_spoken)
          ? profile.languages_spoken
          : JSON.parse(String(profile?.languages_spoken || '["Hindi","English"]')),
        is_on_duty: Boolean(profile?.is_on_duty),
        is_police_verified: Boolean(profile?.is_police_verified),
        is_top_rated: Boolean(profile?.is_top_rated),
      },
      skills,
      documents: documents || [],
      activeBooking,
      recentJobs,
      wallet: wallet || {
        worker_id: uid,
        total_earned: 0,
        cash_collected: 0,
        commission_owed: 0,
        pending_payout: 0,
        paid_out_total: 0,
      },
      payouts: payouts || [],
      reviews,
      stats: {
        today: { today_earn, today_jobs },
        week: { week_earn, week_jobs },
        month: { month_earn, month_jobs },
        weeklyIncentiveTarget: 10,
        weeklyIncentiveBonus: 500,
      },
      pendingOffer,
    });
  }

  if (method === "POST" && subPath === "onboarding") {
    if (user.role === "admin") {
      return errorJson("Admin accounts cannot onboard as workers. Please sign in with a phone number on /auth.", 403);
    }

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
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
    } = body;

    if (!name || !Array.isArray(category_ids) || category_ids.length === 0) {
      return errorJson("Name and at least one service category are required.");
    }

    try {
      await sb
        .from("users")
        .update({
          name: String(name).trim(),
          role: "worker",
          can_act_as_worker: true,
          updated_at: new Date().toISOString(),
        })
        .eq("id", uid);

      const { data: curWp } = await sb
        .from("worker_profiles")
        .select("verification_status")
        .eq("user_id", uid)
        .maybeSingle();

      const lat = typeof base_lat === "number" ? base_lat : 28.4946;
      const lng = typeof base_lng === "number" ? base_lng : 77.0888;
      const verStatus = curWp?.verification_status === "approved" ? "approved" : "pending";

      await sb.from("worker_profiles").upsert(
        {
          user_id: uid,
          age: Number(age) || 28,
          city: String(city || "Gurugram"),
          area_name: String(area_name || "DLF Phase 3"),
          languages_spoken: Array.isArray(languages_spoken) ? languages_spoken : ["Hindi", "English"],
          experience_years: Number(experience_years) || 1,
          bio: String(bio || ""),
          verification_status: verStatus,
          base_lat: lat,
          base_lng: lng,
          current_lat: lat,
          current_lng: lng,
          service_radius_km: Number(service_radius_km) || 5,
          upi_id: String(upi_id || ""),
          bank_account_masked: String(bank_account_masked || ""),
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );

      await sb.from("worker_wallets").upsert({ worker_id: uid }, { onConflict: "worker_id" });
      await sb.from("worker_skills").delete().eq("worker_id", uid);
      await sb.from("worker_skills").insert(
        category_ids.map((cid) => ({
          id: crypto.randomUUID(),
          worker_id: uid,
          category_id: String(cid),
        }))
      );

      if (documents && typeof documents === "object") {
        for (const [docType, dataUrl] of Object.entries(documents as Record<string, string>)) {
          if (!dataUrl || !dataUrl.startsWith("data:")) continue;
          const saved = await uploadBase64ToSupabase(dataUrl, "documents");
          await sb.from("worker_documents").insert({
            id: crypto.randomUUID(),
            worker_id: uid,
            doc_type: docType,
            file_url: saved.url,
            encrypted_ref: `supabase:${saved.path}`,
            verified: false,
          });
          if (docType === "live_selfie") {
            const avatarSaved = await uploadBase64ToSupabase(dataUrl, "avatars");
            await sb.from("users").update({ avatar_url: avatarSaved.url }).eq("id", uid);
          }
        }
      }

      return json({ ok: true, status: verStatus });
    } catch (err) {
      return errorJson((err as Error).message, 400);
    }
  }

  if (method === "POST" && subPath === "duty") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const isOnDuty = Boolean(body.isOnDuty);

    const { data: profile } = await sb
      .from("worker_profiles")
      .select("verification_status")
      .eq("user_id", uid)
      .maybeSingle();

    if (!profile) return errorJson("Complete worker onboarding first.", 404);
    if (isOnDuty && profile.verification_status !== "approved") {
      return errorJson("Your profile is pending admin verification before going ON DUTY.", 403);
    }

    const patch: Record<string, unknown> = {
      is_on_duty: isOnDuty,
      last_duty_toggle_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    };
    if (isOnDuty) patch.last_idle_since = new Date().toISOString();

    await sb.from("worker_profiles").update(patch).eq("user_id", uid);
    return json({ ok: true, isOnDuty });
  }

  if (method === "POST" && subPath === "demo-approve") {
    if (process.env.NEXT_PUBLIC_DEMO_MODE === "false") {
      return errorJson("Only available in Demo mode.", 403);
    }
    await sb
      .from("worker_profiles")
      .update({
        verification_status: "approved",
        verification_note: "Demo quick-approved",
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", uid);
    await sb.from("worker_documents").update({ verified: true }).eq("worker_id", uid);
    return json({ ok: true, status: "approved" });
  }

  if (method === "POST" && subPath === "demo-offer") {
    if (process.env.NEXT_PUBLIC_DEMO_MODE === "false") {
      return errorJson("Demo offer only available in Demo mode.", 403);
    }
    const { data: wp } = await sb.from("worker_profiles").select("*").eq("user_id", uid).maybeSingle();
    if (!wp || wp.verification_status !== "approved" || !wp.is_on_duty) {
      return errorJson("Turn ON DUTY first to receive demo job requests.");
    }

    const { data: sk } = await sb
      .from("worker_skills")
      .select("categories!inner(id, name_en)")
      .eq("worker_id", uid)
      .limit(1);

    let category = (sk?.[0]?.categories as unknown as { id: string; name_en: string } | undefined) || null;
    if (!category) {
      const { data: cats } = await sb.from("categories").select("id, name_en").limit(1);
      category = cats?.[0] || null;
    }
    if (!category) return errorJson("No service categories seeded.", 500);

    const { data: subs } = await sb.from("sub_services").select("*").eq("category_id", category.id).limit(1);
    const sub = subs?.[0];
    if (!sub) return errorJson("No sub-services seeded.", 500);

    const { data: custs } = await sb.from("users").select("id, name").eq("role", "customer").neq("id", uid).limit(1);
    const custId = custs?.[0]?.id || uid;

    const bookingId = crypto.randomUUID();
    const bookingCode = `HNR-${Math.floor(10000 + Math.random() * 89999)}`;
    const custLat = Number(wp.current_lat || 28.4946) + 0.006;
    const custLng = Number(wp.current_lng || 77.0888) + 0.005;

    await sb.from("bookings").insert({
      id: bookingId,
      booking_code: bookingCode,
      customer_id: custId,
      category_id: category.id,
      sub_service_id: sub.id,
      address_snapshot: `Tower C, ${wp.area_name || "DLF Phase 3"}, Gurugram`,
      landmark: "Near Main Gate",
      floor_flat: "Flat 402, 4th Floor",
      lat: custLat,
      lng: custLng,
      problem_description: `Demo request: Need urgent ${sub.name_en} help.`,
      booking_type: "now",
      status: "matching",
      start_otp: "1234",
      visit_charge: sub.visit_charge,
      estimated_min: sub.min_estimate,
      estimated_max: sub.max_estimate,
      total_amount: sub.visit_charge,
      commission_pct: 15,
      payment_method: "upi",
      payment_status: "pending",
    });

    await insertNotification({
      userId: uid,
      title: `Demo Job Offer: ${category.name_en}`,
      body: `${bookingCode} • Est ₹${sub.min_estimate}-₹${sub.max_estimate}`,
      type: "job_offer",
      link: `/worker?offer=${bookingId}`,
    });

    return json({
      ok: true,
      offer: {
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
      },
    });
  }

  if (method === "POST" && subPath === "offer/respond") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const bookingId = String(body.bookingId || "");
    const accepted = Boolean(body.accepted);
    if (!bookingId) return errorJson("bookingId required");

    const { data: booking } = await sb.from("bookings").select("*").eq("id", bookingId).maybeSingle();
    if (!booking) return json({ ok: false, error: "Booking not found" }, 400);

    if (!accepted) {
      await sb.from("booking_status_history").insert({
        id: crypto.randomUUID(),
        booking_id: bookingId,
        from_status: booking.status,
        to_status: booking.status,
        actor_id: uid,
        note: "worker_declined",
      });
      await sb
        .from("notifications")
        .update({ is_read: true })
        .eq("user_id", uid)
        .eq("type", "job_offer");

      const { data: wp } = await sb
        .from("worker_profiles")
        .select("acceptance_rate")
        .eq("user_id", uid)
        .maybeSingle();
      if (wp) {
        await sb
          .from("worker_profiles")
          .update({ acceptance_rate: Math.max(50, Number(wp.acceptance_rate) - 2) })
          .eq("user_id", uid);
      }
      return json({ ok: true, accepted: false });
    }

    if (booking.worker_id || !["requested", "matching"].includes(String(booking.status))) {
      return json({ ok: false, error: "Job already accepted or no longer available." }, 400);
    }

    const { data: activeBusy } = await sb
      .from("bookings")
      .select("id")
      .eq("worker_id", uid)
      .in("status", ACTIVE_WORKER_BOOKING_STATUSES)
      .limit(1);

    if (activeBusy && activeBusy.length > 0) {
      return json({ ok: false, error: "Complete your current active job first." }, 400);
    }

    await sb
      .from("bookings")
      .update({ worker_id: uid, status: "accepted", updated_at: new Date().toISOString() })
      .eq("id", bookingId)
      .in("status", ["requested", "matching"]);

    await sb.from("booking_status_history").insert({
      id: crypto.randomUUID(),
      booking_id: bookingId,
      from_status: booking.status,
      to_status: "accepted",
      actor_id: uid,
      note: "Worker accepted job offer",
    });

    await sb
      .from("notifications")
      .update({ is_read: true })
      .eq("user_id", uid)
      .eq("type", "job_offer");

    const { data: wp } = await sb
      .from("worker_profiles")
      .select("acceptance_rate")
      .eq("user_id", uid)
      .maybeSingle();
    if (wp) {
      await sb
        .from("worker_profiles")
        .update({ acceptance_rate: Math.min(100, Number(wp.acceptance_rate) + 1) })
        .eq("user_id", uid);
    }

    await insertNotification({
      userId: booking.customer_id,
      title: `Hunar Captain Accepted: ${booking.booking_code}`,
      body: `${user.name} accepted your request and is preparing to depart.`,
      type: "booking",
      link: `/bookings/${bookingId}`,
    });

    return json({ ok: true, accepted: true, bookingId });
  }

  if (method === "POST" && subPath === "payout/request") {
    const [{ data: wallet }, { data: profile }] = await Promise.all([
      sb.from("worker_wallets").select("*").eq("worker_id", uid).maybeSingle(),
      sb.from("worker_profiles").select("upi_id, bank_account_masked").eq("user_id", uid).maybeSingle(),
    ]);

    if (!wallet || Number(wallet.pending_payout) < 100) {
      return errorJson("Minimum payout withdrawal is ₹100.");
    }

    const amount = Number(wallet.pending_payout);
    const id = crypto.randomUUID();
    await sb.from("payouts").insert({
      id,
      worker_id: uid,
      amount,
      upi_or_bank: profile?.upi_id || profile?.bank_account_masked || "UPI On File",
      status: "pending",
    });
    await sb
      .from("worker_wallets")
      .update({ pending_payout: 0, updated_at: new Date().toISOString() })
      .eq("worker_id", uid);

    return json({ ok: true, id, amount });
  }

  return null;
}
