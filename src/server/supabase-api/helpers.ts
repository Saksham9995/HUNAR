import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getSupabaseAdmin } from "../../lib/supabase/server";
import { ACTIVE_WORKER_BOOKING_STATUSES } from "../../lib/booking-rules";
import { haversineKm, rankCandidateWorkers, type CandidateWorker } from "../matching";

export function json(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, { status });
}

export function errorJson(message: string, status = 400): NextResponse {
  return NextResponse.json({ error: message }, { status });
}

export function getSb() {
  const sb = getSupabaseAdmin();
  if (!sb) {
    throw new Error("Supabase is not configured on the server.");
  }
  return sb;
}

export async function insertNotification(params: {
  userId: string;
  title: string;
  body: string;
  type?: string;
  link?: string;
}): Promise<void> {
  const sb = getSb();
  await sb.from("notifications").insert({
    id: crypto.randomUUID(),
    user_id: params.userId,
    title: params.title,
    body: params.body,
    type: params.type || "info",
    link: params.link || null,
    is_read: false,
  });
}

export async function dispatchMatchOffer(
  bookingId: string,
  preferredWorkerId?: string | null
): Promise<{ matchedWorkerId?: string; noWorkerFound?: boolean }> {
  const sb = getSb();

  const { data: booking } = await sb
    .from("bookings")
    .select("*")
    .eq("id", bookingId)
    .maybeSingle();

  if (!booking) return {};

  const [{ data: declinedRows }, { data: workers }, { data: skills }, { data: busyBookings }, { data: cat }] =
    await Promise.all([
      sb
        .from("booking_status_history")
        .select("actor_id")
        .eq("booking_id", bookingId)
        .eq("note", "worker_declined"),
      sb
        .from("worker_profiles")
        .select("*, users!inner(id, name, is_blocked)")
        .eq("is_on_duty", true)
        .eq("verification_status", "approved"),
      sb.from("worker_skills").select("worker_id, category_id"),
      sb.from("bookings").select("worker_id").in("status", ACTIVE_WORKER_BOOKING_STATUSES),
      sb.from("categories").select("name_en").eq("id", booking.category_id).maybeSingle(),
    ]);

  const declinedSet = new Set((declinedRows || []).map((r) => String(r.actor_id)));
  const busySet = new Set((busyBookings || []).map((r) => String(r.worker_id || "")));
  const skillMap = new Map<string, string[]>();
  for (const s of skills || []) {
    const arr = skillMap.get(s.worker_id) || [];
    arr.push(s.category_id);
    skillMap.set(s.worker_id, arr);
  }

  const candidates: CandidateWorker[] = (workers || [])
    .filter((w) => {
      const userObj = w.users as unknown as { id: string; name: string; is_blocked: boolean };
      return !userObj?.is_blocked && !declinedSet.has(w.user_id);
    })
    .map((w) => {
      const userObj = w.users as unknown as { id: string; name: string };
      return {
        user_id: w.user_id,
        name: userObj.name,
        is_on_duty: Boolean(w.is_on_duty),
        verification_status: String(w.verification_status),
        is_busy: busySet.has(w.user_id),
        skill_category_ids: skillMap.get(w.user_id) || [],
        current_lat: Number(w.current_lat || 28.4946),
        current_lng: Number(w.current_lng || 77.0888),
        service_radius_km: Number(w.service_radius_km || 5),
        rating_avg: Number(w.rating_avg || 5),
        acceptance_rate: Number(w.acceptance_rate || 100),
        last_idle_since_ms: w.last_idle_since ? new Date(w.last_idle_since).getTime() : Date.now(),
      };
    });

  let ranked = rankCandidateWorkers(
    candidates,
    Number(booking.lat),
    Number(booking.lng),
    String(booking.category_id),
    Date.now(),
    5,
    12
  );

  if (preferredWorkerId) {
    const idx = ranked.findIndex((r) => r.user_id === preferredWorkerId);
    if (idx > 0) {
      const [pref] = ranked.splice(idx, 1);
      ranked.unshift(pref);
    }
  }

  if (ranked.length === 0) {
    await sb
      .from("bookings")
      .update({ status: "no_worker_found", updated_at: new Date().toISOString() })
      .eq("id", bookingId)
      .in("status", ["requested", "matching"]);

    await sb.from("booking_status_history").insert({
      id: crypto.randomUUID(),
      booking_id: bookingId,
      from_status: "matching",
      to_status: "no_worker_found",
      actor_id: booking.customer_id,
      note: "No eligible verified worker found within radius",
    });
    return { noWorkerFound: true };
  }

  const top = ranked[0];
  await sb
    .from("bookings")
    .update({ status: "matching", updated_at: new Date().toISOString() })
    .eq("id", bookingId);

  await insertNotification({
    userId: top.user_id,
    title: `New Job Offer: ${cat?.name_en || "Service"} (${top.distance_km} km)`,
    body: `${booking.booking_code} • Est ₹${booking.estimated_min}-₹${booking.estimated_max}. Open Worker Dashboard to accept!`,
    type: "job_offer",
    link: `/worker?offer=${bookingId}`,
  });

  return { matchedWorkerId: top.user_id };
}

export async function findPendingOfferForWorker(workerId: string): Promise<Record<string, unknown> | null> {
  const sb = getSb();

  const [{ data: profile }, { data: skills }, { data: activeList }, { data: declinedRows }] =
    await Promise.all([
      sb
        .from("worker_profiles")
        .select("verification_status, is_on_duty, current_lat, current_lng, service_radius_km")
        .eq("user_id", workerId)
        .maybeSingle(),
      sb.from("worker_skills").select("category_id").eq("worker_id", workerId),
      sb
        .from("bookings")
        .select("id")
        .eq("worker_id", workerId)
        .in("status", ACTIVE_WORKER_BOOKING_STATUSES)
        .limit(1),
      sb
        .from("booking_status_history")
        .select("booking_id")
        .eq("actor_id", workerId)
        .eq("note", "worker_declined"),
    ]);

  if (!profile || profile.verification_status !== "approved" || !profile.is_on_duty) {
    return null;
  }
  if (activeList && activeList.length > 0) {
    return null;
  }

  const skillIds = new Set((skills || []).map((s) => String(s.category_id)));
  const declinedIds = new Set((declinedRows || []).map((r) => String(r.booking_id)));

  const { data: matchingBookings } = await sb
    .from("bookings")
    .select(
      `*,
       categories!inner(id, name_en),
       sub_services!inner(id, name_en)`
    )
    .eq("status", "matching")
    .order("created_at", { ascending: false })
    .limit(15);

  if (!matchingBookings || matchingBookings.length === 0) return null;

  // Check unread targeted job_offer notifications first
  const { data: offerNotifs } = await sb
    .from("notifications")
    .select("link")
    .eq("user_id", workerId)
    .eq("type", "job_offer")
    .eq("is_read", false)
    .order("created_at", { ascending: false })
    .limit(5);

  const targetedBookingIds = new Set(
    (offerNotifs || [])
      .map((n) => {
        const m = String(n.link || "").match(/offer=([^&]+)/);
        return m ? m[1] : null;
      })
      .filter(Boolean) as string[]
  );

  const wLat = Number(profile.current_lat || 28.4946);
  const wLng = Number(profile.current_lng || 77.0888);
  const maxRadius = Math.max(12, Number(profile.service_radius_km || 5));

  const sorted = [...matchingBookings].sort((a, b) => {
    const aPref = targetedBookingIds.has(a.id) ? 1 : 0;
    const bPref = targetedBookingIds.has(b.id) ? 1 : 0;
    return bPref - aPref;
  });

  for (const b of sorted) {
    if (declinedIds.has(b.id)) continue;
    const hasSkill = skillIds.size === 0 || skillIds.has(b.category_id);
    if (!hasSkill && !targetedBookingIds.has(b.id)) continue;

    const dist = haversineKm(wLat, wLng, Number(b.lat), Number(b.lng));
    if (dist > maxRadius && !targetedBookingIds.has(b.id)) continue;

    const { data: photos } = await sb
      .from("booking_photos")
      .select("photo_url")
      .eq("booking_id", b.id);

    const catObj = b.categories as unknown as { name_en?: string };
    const subObj = b.sub_services as unknown as { name_en?: string };

    return {
      bookingId: b.id,
      bookingCode: b.booking_code,
      categoryName: catObj?.name_en || "Home Service",
      subServiceName: subObj?.name_en || "Standard Visit",
      addressSnapshot: b.address_snapshot,
      landmark: b.landmark || "",
      distanceKm: dist,
      etaMinutes: Math.max(4, Math.round((dist / 22) * 60 + 3)),
      visitCharge: b.visit_charge,
      estimatedMin: b.estimated_min,
      estimatedMax: b.estimated_max,
      problemDescription: b.problem_description,
      photos: (photos || []).map((p) => p.photo_url),
      expiresInSeconds: 35,
    };
  }

  return null;
}
