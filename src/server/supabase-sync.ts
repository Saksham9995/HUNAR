import fs from "node:fs";
import path from "node:path";
import { getDb } from "./db";
import { getSupabaseAdmin, isSupabaseConfigured } from "../lib/supabase/server";

function mapUserRow(u: Record<string, unknown>) {
  return {
    id: u.id,
    phone: u.phone,
    email: u.email || null,
    password_hash: u.password_hash || null,
    name: u.name,
    role: u.role,
    can_act_as_worker: Number(u.can_act_as_worker) === 1,
    preferred_language: u.preferred_language || "en",
    avatar_url: u.avatar_url || null,
    dpdp_consent_at: u.dpdp_consent_at || null,
    is_blocked: Number(u.is_blocked) === 1,
  };
}

function mapWorkerProfileRow(w: Record<string, unknown>) {
  return {
    user_id: w.user_id,
    age: w.age,
    city: w.city,
    area_name: w.area_name,
    languages_spoken:
      typeof w.languages_spoken === "string"
        ? JSON.parse(w.languages_spoken || '["Hindi","English"]')
        : w.languages_spoken,
    experience_years: w.experience_years,
    bio: w.bio || "",
    verification_status: w.verification_status,
    verification_note: w.verification_note || null,
    is_police_verified: Number(w.is_police_verified) === 1,
    is_top_rated: Number(w.is_top_rated) === 1,
    is_on_duty: Number(w.is_on_duty) === 1,
    base_lat: w.base_lat,
    base_lng: w.base_lng,
    current_lat: w.current_lat,
    current_lng: w.current_lng,
    service_radius_km: w.service_radius_km,
    upi_id: w.upi_id || null,
    bank_account_masked: w.bank_account_masked || null,
    rating_avg: w.rating_avg,
    jobs_completed: w.jobs_completed,
    acceptance_rate: w.acceptance_rate,
    cancellation_rate: w.cancellation_rate,
  };
}

async function ensureLocalFileInBucket(fileUrl: string, folder: "documents" | "bookings" | "avatars" | "voice") {
  if (!fileUrl || !fileUrl.startsWith(`/uploads/${folder}/`)) return;
  const filename = path.basename(fileUrl);
  const fullPath = path.resolve(process.cwd(), "public", "uploads", folder, filename);
  if (!fs.existsSync(fullPath)) return;

  const sb = getSupabaseAdmin();
  if (!sb) return;
  const buf = fs.readFileSync(fullPath);
  const ext = path.extname(filename).toLowerCase();
  const mime =
    ext === ".png"
      ? "image/png"
      : ext === ".webp"
      ? "image/webp"
      : ext === ".pdf"
      ? "application/pdf"
      : ext === ".webm"
      ? "audio/webm"
      : "image/jpeg";

  await sb.storage.from(folder).upload(filename, buf, { contentType: mime, upsert: true });
}

export async function syncUserToSupabase(userId: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = getSupabaseAdmin()!;
  const db = getDb();

  const u = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as Record<string, unknown> | undefined;
  if (!u) return;

  const { error: uErr } = await sb.from("users").upsert(mapUserRow(u), { onConflict: "id" });
  if (uErr) {
    console.error("[Supabase Sync] user:", uErr.message);
    return;
  }

  const cp = db.prepare(`SELECT * FROM customer_profiles WHERE user_id = ?`).get(userId) as
    | Record<string, unknown>
    | undefined;
  if (cp) {
    await sb.from("customer_profiles").upsert(cp, { onConflict: "user_id" });
  }
}

export async function syncWorkerToSupabase(workerId: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = getSupabaseAdmin()!;
  const db = getDb();

  await syncUserToSupabase(workerId);

  const wp = db.prepare(`SELECT * FROM worker_profiles WHERE user_id = ?`).get(workerId) as
    | Record<string, unknown>
    | undefined;
  if (!wp) return;

  const { error: wpErr } = await sb
    .from("worker_profiles")
    .upsert(mapWorkerProfileRow(wp), { onConflict: "user_id" });
  if (wpErr) {
    console.error("[Supabase Sync] worker_profile:", wpErr.message);
    return;
  }

  const skills = db.prepare(`SELECT * FROM worker_skills WHERE worker_id = ?`).all(workerId);
  await sb.from("worker_skills").delete().eq("worker_id", workerId);
  if (skills.length) {
    await sb.from("worker_skills").upsert(skills, { onConflict: "id" });
  }

  const wallet = db.prepare(`SELECT * FROM worker_wallets WHERE worker_id = ?`).get(workerId);
  if (wallet) {
    await sb.from("worker_wallets").upsert(wallet, { onConflict: "worker_id" });
  }

  const docs = db.prepare(`SELECT * FROM worker_documents WHERE worker_id = ?`).all(workerId) as Array<
    Record<string, unknown>
  >;
  if (docs.length) {
    for (const d of docs) {
      await ensureLocalFileInBucket(String(d.file_url || ""), "documents");
    }
    const { error: docErr } = await sb.from("worker_documents").upsert(
      docs.map((d) => ({
        id: d.id,
        worker_id: d.worker_id,
        doc_type: d.doc_type,
        file_url: d.file_url,
        encrypted_ref: d.encrypted_ref || null,
        verified: Number(d.verified) === 1,
        created_at: d.created_at,
      })),
      { onConflict: "id" }
    );
    if (docErr) console.error("[Supabase Sync] worker_documents:", docErr.message);
  }
}

export async function syncBookingToSupabase(bookingId: string): Promise<void> {
  if (!isSupabaseConfigured()) return;
  const sb = getSupabaseAdmin()!;
  const db = getDb();

  const b = db.prepare(`SELECT * FROM bookings WHERE id = ?`).get(bookingId) as Record<string, unknown> | undefined;
  if (!b) return;

  await syncUserToSupabase(String(b.customer_id));
  if (b.worker_id) await syncWorkerToSupabase(String(b.worker_id));

  const { error: bErr } = await sb.from("bookings").upsert(
    {
      id: b.id,
      booking_code: b.booking_code,
      customer_id: b.customer_id,
      worker_id: b.worker_id || null,
      category_id: b.category_id,
      sub_service_id: b.sub_service_id,
      address_id: b.address_id || null,
      address_snapshot: b.address_snapshot,
      landmark: b.landmark || null,
      floor_flat: b.floor_flat || null,
      lat: b.lat,
      lng: b.lng,
      problem_description: b.problem_description,
      voice_note_url: b.voice_note_url || null,
      booking_type: b.booking_type,
      scheduled_at: b.scheduled_at || null,
      status: b.status,
      start_otp: b.start_otp,
      visit_charge: b.visit_charge,
      estimated_min: b.estimated_min,
      estimated_max: b.estimated_max,
      approved_work_charge: b.approved_work_charge,
      materials_charge: b.materials_charge,
      gst_amount: b.gst_amount,
      discount_amount: b.discount_amount,
      tip_amount: b.tip_amount,
      cancellation_fee: b.cancellation_fee,
      total_amount: b.total_amount,
      commission_pct: b.commission_pct,
      commission_amount: b.commission_amount,
      payment_method: b.payment_method,
      payment_status: b.payment_status,
      coupon_code: b.coupon_code || null,
      warranty_expires_at: b.warranty_expires_at || null,
      warranty_claimed: Number(b.warranty_claimed) === 1,
    },
    { onConflict: "id" }
  );
  if (bErr) {
    console.error("[Supabase Sync] booking:", bErr.message);
    return;
  }

  const photos = db.prepare(`SELECT * FROM booking_photos WHERE booking_id = ?`).all(bookingId) as Array<
    Record<string, unknown>
  >;
  if (photos.length) {
    for (const p of photos) await ensureLocalFileInBucket(String(p.photo_url || ""), "bookings");
    await sb.from("booking_photos").upsert(photos, { onConflict: "id" });
  }

  const quotes = db.prepare(`SELECT * FROM quotes_extra_charges WHERE booking_id = ?`).all(bookingId);
  if (quotes.length) {
    await sb.from("quotes_extra_charges").upsert(quotes, { onConflict: "id" });
  }

  const payments = db.prepare(`SELECT * FROM payments WHERE booking_id = ?`).all(bookingId);
  if (payments.length) {
    await sb.from("payments").upsert(payments, { onConflict: "id" });
  }

  const reviews = db.prepare(`SELECT * FROM reviews WHERE booking_id = ?`).all(bookingId) as Array<
    Record<string, unknown>
  >;
  if (reviews.length) {
    await sb.from("reviews").upsert(
      reviews.map((r) => ({
        ...r,
        tags: typeof r.tags === "string" ? JSON.parse(r.tags || "[]") : r.tags,
      })),
      { onConflict: "id" }
    );
  }
}

export async function syncAllSqliteToSupabase(): Promise<void> {
  if (!isSupabaseConfigured()) {
    throw new Error("Supabase credentials missing in .env.local");
  }
  const sb = getSupabaseAdmin()!;
  const db = getDb();

  const categories = db.prepare(`SELECT * FROM categories`).all() as Array<Record<string, unknown>>;
  if (categories.length) {
    const { error } = await sb.from("categories").upsert(
      categories.map((c) => ({
        id: c.id,
        slug: c.slug,
        name_en: c.name_en,
        name_hi: c.name_hi,
        icon: c.icon,
        description_en: c.description_en,
        description_hi: c.description_hi,
        commission_pct: c.commission_pct,
        surge_multiplier: c.surge_multiplier,
        is_active: Number(c.is_active) === 1,
        sort_order: c.sort_order,
      })),
      { onConflict: "slug" }
    );
    if (error) throw new Error(`Categories sync failed: ${error.message}`);
  }

  const subServices = db.prepare(`SELECT * FROM sub_services`).all() as Array<Record<string, unknown>>;
  if (subServices.length) {
    const { error } = await sb.from("sub_services").upsert(
      subServices.map((s) => ({
        id: s.id,
        category_id: s.category_id,
        slug: s.slug,
        name_en: s.name_en,
        name_hi: s.name_hi,
        visit_charge: s.visit_charge,
        min_estimate: s.min_estimate,
        max_estimate: s.max_estimate,
        city: s.city,
        is_active: Number(s.is_active) === 1,
      })),
      { onConflict: "id" }
    );
    if (error) throw new Error(`Sub-services sync failed: ${error.message}`);
  }

  const users = db.prepare(`SELECT * FROM users`).all() as Array<Record<string, unknown>>;
  if (users.length) {
    const { error } = await sb.from("users").upsert(users.map(mapUserRow), { onConflict: "phone" });
    if (error) throw new Error(`Users sync failed: ${error.message}`);
  }

  const custProfiles = db.prepare(`SELECT * FROM customer_profiles`).all() as Array<Record<string, unknown>>;
  if (custProfiles.length) {
    const { error } = await sb.from("customer_profiles").upsert(custProfiles, { onConflict: "user_id" });
    if (error) throw new Error(`Customer profiles sync failed: ${error.message}`);
  }

  const workerProfiles = db.prepare(`SELECT * FROM worker_profiles`).all() as Array<Record<string, unknown>>;
  if (workerProfiles.length) {
    const { error } = await sb
      .from("worker_profiles")
      .upsert(workerProfiles.map(mapWorkerProfileRow), { onConflict: "user_id" });
    if (error) throw new Error(`Worker profiles sync failed: ${error.message}`);
  }

  const skills = db.prepare(`SELECT * FROM worker_skills`).all();
  if (skills.length) {
    const { error } = await sb.from("worker_skills").upsert(skills, { onConflict: "id" });
    if (error) throw new Error(`Worker skills sync failed: ${error.message}`);
  }

  const wallets = db.prepare(`SELECT * FROM worker_wallets`).all();
  if (wallets.length) {
    const { error } = await sb.from("worker_wallets").upsert(wallets, { onConflict: "worker_id" });
    if (error) throw new Error(`Worker wallets sync failed: ${error.message}`);
  }

  const docs = db.prepare(`SELECT * FROM worker_documents`).all() as Array<Record<string, unknown>>;
  if (docs.length) {
    for (const d of docs) {
      await ensureLocalFileInBucket(String(d.file_url || ""), "documents");
    }
    const { error } = await sb.from("worker_documents").upsert(
      docs.map((d) => ({
        id: d.id,
        worker_id: d.worker_id,
        doc_type: d.doc_type,
        file_url: d.file_url,
        encrypted_ref: d.encrypted_ref || null,
        verified: Number(d.verified) === 1,
      })),
      { onConflict: "id" }
    );
    if (error) throw new Error(`Worker documents sync failed: ${error.message}`);
  }

  const bookings = db.prepare(`SELECT id FROM bookings`).all() as Array<{ id: string }>;
  for (const b of bookings) {
    await syncBookingToSupabase(b.id);
  }

  const coupons = db.prepare(`SELECT * FROM coupons`).all() as Array<Record<string, unknown>>;
  if (coupons.length) {
    const { error } = await sb.from("coupons").upsert(
      coupons.map((c) => ({
        id: c.id,
        code: c.code,
        discount_type: c.discount_type,
        discount_value: c.discount_value,
        max_discount: c.max_discount,
        min_order: c.min_order,
        is_active: Number(c.is_active) === 1,
      })),
      { onConflict: "code" }
    );
    if (error) throw new Error(`Coupons sync failed: ${error.message}`);
  }
}
