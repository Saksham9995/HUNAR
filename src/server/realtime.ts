import type { Server as SocketIOServer, Socket } from "socket.io";
import crypto from "node:crypto";
import { getDb } from "./db";
import { rankCandidateWorkers, haversineKm, type CandidateWorker } from "./matching";
import { sendNotification } from "./notifications";
import { syncBookingToSupabase, syncWorkerToSupabase } from "./supabase-sync";
import { ACTIVE_WORKER_BOOKING_STATUSES } from "../lib/booking-rules";

export interface JobOfferPayload {
  bookingId: string;
  bookingCode: string;
  categoryName: string;
  subServiceName: string;
  addressSnapshot: string;
  landmark?: string;
  distanceKm: number;
  etaMinutes: number;
  visitCharge: number;
  estimatedMin: number;
  estimatedMax: number;
  problemDescription: string;
  photos: string[];
  expiresInSeconds: number;
}

interface OfferSession {
  bookingId: string;
  candidates: Array<{
    user_id: string;
    name: string;
    distance_km: number;
    eta_minutes: number;
  }>;
  currentIndex: number;
  currentOffer?: JobOfferPayload;
  currentExpiresAtMs?: number;
  timer?: NodeJS.Timeout;
  cancelled: boolean;
}

const activeOffers = new Map<string, OfferSession>();
const lastLocationPersist = new Map<string, number>();
const connectedUsers = new Map<string, Set<string>>(); // userId -> set of socket ids

export function emitAdminEvent(
  io: SocketIOServer,
  event: { type: string; title: string; bookingId?: string; workerId?: string; amount?: number }
): void {
  io.to("admin:live").emit("admin:event", {
    ...event,
    timestamp: new Date().toISOString(),
  });
}

export function getPendingOfferForWorker(workerId: string): JobOfferPayload | null {
  const now = Date.now();
  for (const session of activeOffers.values()) {
    if (session.cancelled) continue;
    const candidate = session.candidates[session.currentIndex];
    if (candidate?.user_id === workerId && session.currentOffer && session.currentExpiresAtMs) {
      const remaining = Math.max(1, Math.ceil((session.currentExpiresAtMs - now) / 1000));
      return { ...session.currentOffer, expiresInSeconds: remaining };
    }
  }
  return null;
}

export function setupRealtime(io: SocketIOServer): void {
  io.on("connection", (socket: Socket) => {
    let boundUserId: string | null = null;

    socket.on("auth:join", (payload: { userId?: string; role?: string }) => {
      if (payload?.userId) {
        boundUserId = payload.userId;
        socket.join(`user:${payload.userId}`);
        if (!connectedUsers.has(payload.userId)) connectedUsers.set(payload.userId, new Set());
        connectedUsers.get(payload.userId)!.add(socket.id);

        // Immediately replay any pending job offer targeted at this worker
        const pending = getPendingOfferForWorker(payload.userId);
        if (pending) {
          socket.emit("worker:job_offer", pending);
        }
      }
      if (payload?.role === "admin") {
        socket.join("admin:live");
      }
    });

    socket.on("disconnect", () => {
      if (boundUserId && connectedUsers.has(boundUserId)) {
        const set = connectedUsers.get(boundUserId)!;
        set.delete(socket.id);
        if (set.size === 0) connectedUsers.delete(boundUserId);
      }
    });

    socket.on("booking:join", (bookingId: string) => {
      if (bookingId) socket.join(`booking:${bookingId}`);
    });

    socket.on("booking:leave", (bookingId: string) => {
      if (bookingId) socket.leave(`booking:${bookingId}`);
    });

    // Throttled worker GPS location update (every 10-15 seconds)
    socket.on("worker:location", (payload: { workerId: string; lat: number; lng: number; bookingId?: string }) => {
      if (!payload?.workerId || typeof payload.lat !== "number" || typeof payload.lng !== "number") return;

      const db = getDb();
      db.prepare(
        `UPDATE worker_profiles SET current_lat = ?, current_lng = ?, updated_at = datetime('now') WHERE user_id = ?`
      ).run(payload.lat, payload.lng, payload.workerId);

      // Throttle location history writes to >= 10 seconds
      const now = Date.now();
      const prev = lastLocationPersist.get(payload.workerId) ?? 0;
      if (now - prev >= 10_000) {
        lastLocationPersist.set(payload.workerId, now);
        db.prepare(
          `INSERT INTO worker_location_logs (id, worker_id, booking_id, lat, lng) VALUES (?, ?, ?, ?, ?)`
        ).run(crypto.randomUUID(), payload.workerId, payload.bookingId || null, payload.lat, payload.lng);
      }

      if (payload.bookingId) {
        io.to(`booking:${payload.bookingId}`).emit("booking:worker_location", {
          bookingId: payload.bookingId,
          lat: payload.lat,
          lng: payload.lng,
          updatedAt: new Date().toISOString(),
        });
      }

      io.to("admin:live").emit("admin:worker_location", {
        workerId: payload.workerId,
        lat: payload.lat,
        lng: payload.lng,
      });
    });

    // Worker responds to an incoming job offer popup
    socket.on("worker:offer_response", (payload: { bookingId: string; workerId: string; accepted: boolean }) => {
      handleWorkerOfferResponse(io, payload.bookingId, payload.workerId, payload.accepted);
    });
  });

  // Auto-OFF duty reminder & cutoff for workers inactive > 4 hours (checked every 5 mins)
  setInterval(() => {
    try {
      const db = getDb();
      const staleWorkers = db
        .prepare(
          `SELECT wp.user_id, u.name
           FROM worker_profiles wp
           JOIN users u ON u.id = wp.user_id
           WHERE wp.is_on_duty = 1
             AND wp.last_duty_toggle_at IS NOT NULL
             AND datetime(wp.last_duty_toggle_at) < datetime('now', '-4 hours')
             AND wp.user_id NOT IN (
               SELECT worker_id FROM bookings WHERE worker_id IS NOT NULL AND status IN ('accepted','on_the_way','arrived','work_started')
             )`
        )
        .all() as Array<{ user_id: string; name: string }>;

      for (const sw of staleWorkers) {
        db.prepare(`UPDATE worker_profiles SET is_on_duty = 0, updated_at = datetime('now') WHERE user_id = ?`).run(
          sw.user_id
        );
        sendNotification({
          userId: sw.user_id,
          title: "Duty turned OFF automatically",
          body: "You were inactive for over 4 hours. Tap ON DUTY whenever you are ready for new jobs.",
          type: "info",
          link: "/worker",
        });
        io.to(`user:${sw.user_id}`).emit("worker:duty_auto_off", { workerId: sw.user_id });
        syncWorkerToSupabase(sw.user_id).catch(() => {});
      }
    } catch {
      // ignore interval errors if DB is closing
    }
  }, 5 * 60 * 1000);
}

/**
 * Queries SQLite for eligible workers (excluding self), ranks them,
 * prioritizes live connected workers so active app users receive offers instantly,
 * and dispatches sequentially up to 5 workers with a 35s timeout per worker.
 */
export function startMatchingWaterfall(
  io: SocketIOServer,
  bookingId: string,
  options?: { widenRadiusKm?: number }
): { candidateCount: number } {
  const db = getDb();
  const booking = db
    .prepare(
      `SELECT b.*, c.name_en as category_name, s.name_en as sub_service_name
       FROM bookings b
       JOIN categories c ON c.id = b.category_id
       JOIN sub_services s ON s.id = b.sub_service_id
       WHERE b.id = ?`
    )
    .get(bookingId) as Record<string, unknown> | undefined;

  if (!booking) return { candidateCount: 0 };

  // Fetch approved, on-duty workers with matching skill, excluding the customer themselves
  const rows = db
    .prepare(
      `SELECT u.id as user_id, u.name, wp.is_on_duty, wp.verification_status,
              wp.current_lat, wp.current_lng, wp.service_radius_km,
              wp.rating_avg, wp.acceptance_rate, wp.last_idle_since,
              GROUP_CONCAT(ws.category_id) as skill_ids
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       JOIN worker_skills ws ON ws.worker_id = wp.user_id
       WHERE wp.is_on_duty = 1
         AND wp.verification_status = 'approved'
         AND u.is_blocked = 0
         AND u.id != ?
       GROUP BY u.id`
    )
    .all(String(booking.customer_id)) as Array<Record<string, unknown>>;

  const busyRows = db
    .prepare(
      `SELECT DISTINCT worker_id FROM bookings WHERE worker_id IS NOT NULL AND status IN (${ACTIVE_WORKER_BOOKING_STATUSES.map(() => "?").join(",")})`
    )
    .all(...ACTIVE_WORKER_BOOKING_STATUSES) as Array<{ worker_id: string }>;
  const busySet = new Set(busyRows.map((r) => r.worker_id));

  const candidatesInput: CandidateWorker[] = rows.map((r) => ({
    user_id: String(r.user_id),
    name: String(r.name),
    is_on_duty: Number(r.is_on_duty) === 1,
    verification_status: String(r.verification_status),
    is_busy: busySet.has(String(r.user_id)),
    skill_category_ids: String(r.skill_ids || "").split(",").filter(Boolean),
    current_lat: Number(r.current_lat),
    current_lng: Number(r.current_lng),
    service_radius_km: Number(r.service_radius_km),
    rating_avg: Number(r.rating_avg),
    acceptance_rate: Number(r.acceptance_rate),
    last_idle_since_ms: new Date(String(r.last_idle_since)).getTime() || Date.now(),
  }));

  // Rank all eligible candidates, then prioritize live socket-connected workers first
  const allRanked = rankCandidateWorkers(
    candidatesInput,
    Number(booking.lat),
    Number(booking.lng),
    String(booking.category_id),
    Date.now(),
    25,
    options?.widenRadiusKm
  );

  allRanked.sort((a, b) => {
    const aOnline = connectedUsers.has(a.user_id) ? 1 : 0;
    const bOnline = connectedUsers.has(b.user_id) ? 1 : 0;
    if (aOnline !== bOnline) return bOnline - aOnline;
    return b.score - a.score;
  });
  const ranked = allRanked.slice(0, 5);

  if (ranked.length === 0) {
    db.prepare(`UPDATE bookings SET status = 'no_worker_found', updated_at = datetime('now') WHERE id = ?`).run(
      bookingId
    );
    io.to(`booking:${bookingId}`).emit("booking:status", { bookingId, status: "no_worker_found" });
    sendNotification({
      userId: String(booking.customer_id),
      title: "No Hunar nearby right now",
      body: "All nearby technicians are busy. Try widening search radius or scheduling a slot.",
      type: "alert",
      link: `/bookings/${bookingId}`,
    });
    emitAdminEvent(io, {
      type: "no_worker_found",
      title: `No worker found for ${booking.booking_code}`,
      bookingId,
    });
    syncBookingToSupabase(bookingId).catch(() => {});
    return { candidateCount: 0 };
  }

  db.prepare(`UPDATE bookings SET status = 'matching', updated_at = datetime('now') WHERE id = ?`).run(bookingId);

  const session: OfferSession = {
    bookingId,
    candidates: ranked.map((r) => ({
      user_id: r.user_id,
      name: r.name,
      distance_km: r.distance_km,
      eta_minutes: r.eta_minutes,
    })),
    currentIndex: 0,
    cancelled: false,
  };
  activeOffers.set(bookingId, session);
  dispatchNextOffer(io, bookingId);
  return { candidateCount: ranked.length };
}

function dispatchNextOffer(io: SocketIOServer, bookingId: string): void {
  const session = activeOffers.get(bookingId);
  if (!session || session.cancelled) return;

  const db = getDb();
  const booking = db
    .prepare(
      `SELECT b.*, c.name_en as category_name, s.name_en as sub_service_name
       FROM bookings b
       JOIN categories c ON c.id = b.category_id
       JOIN sub_services s ON s.id = b.sub_service_id
       WHERE b.id = ?`
    )
    .get(bookingId) as Record<string, unknown> | undefined;

  if (!booking || booking.status !== "matching") {
    activeOffers.delete(bookingId);
    return;
  }

  if (session.currentIndex >= session.candidates.length) {
    activeOffers.delete(bookingId);
    db.prepare(`UPDATE bookings SET status = 'no_worker_found', updated_at = datetime('now') WHERE id = ?`).run(
      bookingId
    );
    io.to(`booking:${bookingId}`).emit("booking:status", { bookingId, status: "no_worker_found" });
    sendNotification({
      userId: String(booking.customer_id),
      title: "No technician accepted yet",
      body: "Try widening your search radius or scheduling for a slightly later slot.",
      type: "alert",
      link: `/bookings/${bookingId}`,
    });
    emitAdminEvent(io, {
      type: "no_worker_found",
      title: `Offer waterfall ended for ${booking.booking_code}`,
      bookingId,
    });
    syncBookingToSupabase(bookingId).catch(() => {});
    return;
  }

  const candidate = session.candidates[session.currentIndex];
  const photos = db
    .prepare(`SELECT photo_url FROM booking_photos WHERE booking_id = ?`)
    .all(bookingId) as Array<{ photo_url: string }>;

  const offerPayload: JobOfferPayload = {
    bookingId,
    bookingCode: String(booking.booking_code),
    categoryName: String(booking.category_name),
    subServiceName: String(booking.sub_service_name),
    addressSnapshot: String(booking.address_snapshot),
    landmark: booking.landmark ? String(booking.landmark) : undefined,
    distanceKm: candidate.distance_km,
    etaMinutes: candidate.eta_minutes,
    visitCharge: Number(booking.visit_charge),
    estimatedMin: Number(booking.estimated_min),
    estimatedMax: Number(booking.estimated_max),
    problemDescription: String(booking.problem_description),
    photos: photos.map((p) => p.photo_url),
    expiresInSeconds: 35,
  };

  session.currentOffer = offerPayload;
  session.currentExpiresAtMs = Date.now() + 35_000;

  // Emit real-time popup AND persist in-app notification for the targeted active worker
  io.to(`user:${candidate.user_id}`).emit("worker:job_offer", offerPayload);
  sendNotification({
    userId: candidate.user_id,
    title: `⚡ New Job: ${offerPayload.categoryName} (${offerPayload.distanceKm} km)`,
    body: `${offerPayload.subServiceName} • Visit ₹${offerPayload.visitCharge} • Tap to accept in 35s!`,
    type: "job",
    link: "/worker",
  });

  io.to(`booking:${bookingId}`).emit("booking:matching_progress", {
    attempt: session.currentIndex + 1,
    totalCandidates: session.candidates.length,
    candidateName: candidate.name,
  });

  if (session.timer) clearTimeout(session.timer);
  session.timer = setTimeout(() => {
    session.currentIndex += 1;
    dispatchNextOffer(io, bookingId);
  }, 35_000);
}

export function handleWorkerOfferResponse(
  io: SocketIOServer,
  bookingId: string,
  workerId: string,
  accepted: boolean
): { ok: boolean; error?: string } {
  const db = getDb();
  const booking = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bookingId) as Record<string, unknown> | undefined;
  if (!booking) return { ok: false, error: "Booking not found" };
  if (booking.status !== "matching" && booking.status !== "requested") {
    return { ok: false, error: "Booking is no longer available" };
  }

  const session = activeOffers.get(bookingId);
  if (accepted) {
    if (session?.timer) clearTimeout(session.timer);
    if (session) session.cancelled = true;
    activeOffers.delete(bookingId);

    db.prepare(
      `UPDATE bookings SET worker_id = ?, status = 'accepted', updated_at = datetime('now') WHERE id = ?`
    ).run(workerId, bookingId);

    db.prepare(
      `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
       VALUES (?, ?, ?, 'accepted', ?, 'Worker accepted job request')`
    ).run(crypto.randomUUID(), bookingId, String(booking.status), workerId);

    const workerRow = db
      .prepare(
        `SELECT u.id as user_id, u.name, u.avatar_url, wp.rating_avg, wp.jobs_completed,
                wp.is_police_verified, wp.current_lat, wp.current_lng, wp.area_name
         FROM users u JOIN worker_profiles wp ON wp.user_id = u.id WHERE u.id = ?`
      )
      .get(workerId) as Record<string, unknown>;

    const dist = haversineKm(
      Number(booking.lat),
      Number(booking.lng),
      Number(workerRow.current_lat),
      Number(workerRow.current_lng)
    );

    io.to(`booking:${bookingId}`).emit("booking:matched", {
      bookingId,
      status: "accepted",
      worker: {
        ...workerRow,
        distance_km: dist,
        eta_minutes: Math.max(4, Math.round((dist / 22) * 60 + 3)),
      },
    });
    io.to(`user:${booking.customer_id}`).emit("booking:matched", { bookingId, status: "accepted" });

    sendNotification({
      userId: String(booking.customer_id),
      title: `${workerRow.name} accepted your request!`,
      body: `Verified Hunar is ${dist} km away. Share OTP ${booking.start_otp} when they arrive.`,
      type: "job",
      link: `/bookings/${bookingId}`,
    });

    emitAdminEvent(io, {
      type: "booking_accepted",
      title: `${workerRow.name} accepted ${booking.booking_code}`,
      bookingId,
      workerId,
    });
    syncBookingToSupabase(bookingId).catch(() => {});

    return { ok: true };
  }

  // Rejected -> move immediately to next candidate
  if (session) {
    if (session.timer) clearTimeout(session.timer);
    session.currentIndex += 1;
    dispatchNextOffer(io, bookingId);
  }
  return { ok: true };
}

/**
 * Demo Mode Simulator: allows testing the full matching -> live tracking -> arrival
 * flow solo without a second device logged in as a worker.
 */
export function simulateDemoWorkerAccept(
  io: SocketIOServer,
  bookingId: string
): { ok: boolean; workerName?: string; error?: string } {
  const db = getDb();
  const booking = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bookingId) as Record<string, unknown> | undefined;
  if (!booking) return { ok: false, error: "Booking not found" };

  let worker = db
    .prepare(
      `SELECT u.id, u.name, wp.current_lat, wp.current_lng
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       JOIN worker_skills ws ON ws.worker_id = wp.user_id
       WHERE ws.category_id = ? AND wp.verification_status = 'approved' AND u.id != ?
       ORDER BY wp.is_on_duty DESC, wp.rating_avg DESC
       LIMIT 1`
    )
    .get(String(booking.category_id), String(booking.customer_id)) as
    | { id: string; name: string; current_lat: number; current_lng: number }
    | undefined;

  if (!worker) {
    worker = db
      .prepare(
        `SELECT u.id, u.name, wp.current_lat, wp.current_lng
         FROM worker_profiles wp JOIN users u ON u.id = wp.user_id
         WHERE wp.verification_status = 'approved' AND u.id != ? LIMIT 1`
      )
      .get(String(booking.customer_id)) as
      | { id: string; name: string; current_lat: number; current_lng: number }
      | undefined;
  }

  if (!worker) return { ok: false, error: "No approved demo worker found in database." };

  const acceptRes = handleWorkerOfferResponse(io, bookingId, worker.id, true);
  if (!acceptRes.ok) return acceptRes;

  const targetLat = Number(booking.lat);
  const targetLng = Number(booking.lng);
  const startLat = targetLat + 0.012;
  const startLng = targetLng + 0.012;

  setTimeout(() => {
    const cur = db.prepare(`SELECT status FROM bookings WHERE id = ?`).get(bookingId) as { status: string } | undefined;
    if (!cur || cur.status !== "accepted") return;

    db.prepare(`UPDATE bookings SET status = 'on_the_way', updated_at = datetime('now') WHERE id = ?`).run(bookingId);
    db.prepare(
      `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
       VALUES (?, ?, 'accepted', 'on_the_way', ?, 'Demo worker started heading to customer')`
    ).run(crypto.randomUUID(), bookingId, worker!.id);

    io.to(`booking:${bookingId}`).emit("booking:status", { bookingId, status: "on_the_way" });

    let step = 1;
    const totalSteps = 4;
    const moveInterval = setInterval(() => {
      const bCheck = db.prepare(`SELECT status FROM bookings WHERE id = ?`).get(bookingId) as
        | { status: string }
        | undefined;
      if (!bCheck || bCheck.status !== "on_the_way") {
        clearInterval(moveInterval);
        return;
      }
      const progress = step / totalSteps;
      const lat = startLat + (targetLat - startLat) * progress;
      const lng = startLng + (targetLng - startLng) * progress;

      db.prepare(`UPDATE worker_profiles SET current_lat = ?, current_lng = ? WHERE user_id = ?`).run(
        lat,
        lng,
        worker!.id
      );
      io.to(`booking:${bookingId}`).emit("booking:worker_location", {
        bookingId,
        lat,
        lng,
        updatedAt: new Date().toISOString(),
      });

      if (step >= totalSteps) {
        clearInterval(moveInterval);
        db.prepare(`UPDATE bookings SET status = 'arrived', updated_at = datetime('now') WHERE id = ?`).run(bookingId);
        db.prepare(
          `INSERT INTO booking_status_history (id, booking_id, from_status, to_status, actor_id, note)
           VALUES (?, ?, 'on_the_way', 'arrived', ?, 'Demo worker arrived at location')`
        ).run(crypto.randomUUID(), bookingId, worker!.id);
        io.to(`booking:${bookingId}`).emit("booking:status", { bookingId, status: "arrived" });
        sendNotification({
          userId: String(booking.customer_id),
          title: `${worker!.name} has arrived!`,
          body: `Share 4-digit OTP ${booking.start_otp} with ${worker!.name} to begin work.`,
          type: "job",
          link: `/bookings/${bookingId}`,
        });
        syncBookingToSupabase(bookingId).catch(() => {});
      }
      step += 1;
    }, 2000);
  }, 2000);

  return { ok: true, workerName: worker.name };
}
