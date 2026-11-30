import { Router } from "express";
import crypto from "node:crypto";
import { getDb } from "../db";
import { maskPhone, requireAuth, type AuthedRequest } from "../auth";
import { haversineKm } from "../matching";
import { computeCouponDiscount } from "../pricing";

export const publicRouter = Router();

publicRouter.get("/categories", (req, res) => {
  const db = getDb();
  const q = String(req.query.q || "").trim().toLowerCase();
  const city = String(req.query.city || "Gurugram");

  const categories = db
    .prepare(`SELECT * FROM categories WHERE is_active = 1 ORDER BY sort_order ASC`)
    .all() as Array<Record<string, unknown>>;

  const subServices = db
    .prepare(`SELECT * FROM sub_services WHERE is_active = 1 AND city = ?`)
    .all(city) as Array<Record<string, unknown>>;

  const enriched = categories
    .map((c) => {
      const subs = subServices.filter((s) => s.category_id === c.id);
      return {
        ...c,
        name_en: String(c.name_en || ""),
        name_hi: String(c.name_hi || ""),
        is_active: Number(c.is_active) === 1,
        sub_services: subs,
      };
    })
    .filter((c) => {
      if (!q) return true;
      const matchCat =
        c.name_en.toLowerCase().includes(q) || c.name_hi.toLowerCase().includes(q);
      const matchSub = c.sub_services.some(
        (s) => String(s.name_en).toLowerCase().includes(q) || String(s.name_hi).toLowerCase().includes(q)
      );
      return matchCat || matchSub;
    });

  res.json({ categories: enriched });
});

publicRouter.get("/workers/nearby", (req, res) => {
  const lat = Number(req.query.lat) || 28.4946;
  const lng = Number(req.query.lng) || 77.0888;
  const categorySlug = req.query.category ? String(req.query.category) : null;

  const db = getDb();
  const rows = db
    .prepare(
      `SELECT u.id as user_id, u.name, u.phone, u.avatar_url,
              wp.age, wp.city, wp.area_name, wp.languages_spoken, wp.experience_years,
              wp.verification_status, wp.is_police_verified, wp.is_top_rated, wp.is_on_duty,
              wp.current_lat, wp.current_lng, wp.service_radius_km,
              wp.rating_avg, wp.jobs_completed, wp.acceptance_rate, wp.cancellation_rate,
              GROUP_CONCAT(c.name_en) as skill_names,
              GROUP_CONCAT(c.slug) as skill_slugs
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       LEFT JOIN worker_skills ws ON ws.worker_id = wp.user_id
       LEFT JOIN categories c ON c.id = ws.category_id
       WHERE wp.verification_status = 'approved' AND u.is_blocked = 0
       GROUP BY u.id`
    )
    .all() as Array<Record<string, unknown>>;

  const list = rows
    .map((r) => {
      const dist = haversineKm(lat, lng, Number(r.current_lat), Number(r.current_lng));
      const skillSlugs = String(r.skill_slugs || "").split(",").filter(Boolean);
      return {
        user_id: r.user_id,
        name: r.name,
        phone_masked: maskPhone(String(r.phone)),
        avatar_url: r.avatar_url,
        city: r.city,
        area_name: r.area_name,
        languages_spoken: JSON.parse(String(r.languages_spoken || '["Hindi"]')),
        experience_years: Number(r.experience_years),
        is_police_verified: Number(r.is_police_verified) === 1,
        is_top_rated: Number(r.is_top_rated) === 1,
        is_on_duty: Number(r.is_on_duty) === 1,
        current_lat: Number(r.current_lat),
        current_lng: Number(r.current_lng),
        rating_avg: Number(r.rating_avg),
        jobs_completed: Number(r.jobs_completed),
        distance_km: dist,
        eta_minutes: Math.max(4, Math.round((dist / 22) * 60 + 3)),
        skills: String(r.skill_names || "").split(",").filter(Boolean),
        skill_slugs: skillSlugs,
      };
    })
    .filter((w) => !categorySlug || w.skill_slugs.includes(categorySlug))
    .sort((a, b) => Number(b.is_on_duty) - Number(a.is_on_duty) || a.distance_km - b.distance_km)
    .slice(0, 12);

  res.json({ workers: list });
});

publicRouter.get("/coupons/validate", (req, res) => {
  const code = String(req.query.code || "").trim().toUpperCase();
  const subtotal = Number(req.query.subtotal) || 0;
  if (!code) {
    res.status(400).json({ error: "Coupon code required" });
    return;
  }
  const db = getDb();
  const coupon = db.prepare(`SELECT * FROM coupons WHERE code = ?`).get(code) as
    | {
        code: string;
        discount_type: "flat" | "percent";
        discount_value: number;
        max_discount: number;
        min_order: number;
        is_active: number;
      }
    | undefined;

  if (!coupon || Number(coupon.is_active) !== 1) {
    res.status(404).json({ error: "Invalid or expired coupon code." });
    return;
  }
  if (subtotal < coupon.min_order) {
    res.status(400).json({ error: `Minimum order ₹${coupon.min_order} required for ${coupon.code}.` });
    return;
  }
  const discount = computeCouponDiscount(subtotal, { ...coupon, is_active: true });
  res.json({ ok: true, code: coupon.code, discount });
});

publicRouter.get("/addresses", requireAuth(), (req: AuthedRequest, res) => {
  const db = getDb();
  const addresses = db
    .prepare(`SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`)
    .all(req.user!.id);
  res.json({ addresses });
});

publicRouter.post("/addresses", requireAuth(), (req: AuthedRequest, res) => {
  const { label, full_address, landmark, floor_flat, city, lat, lng } = req.body || {};
  if (!full_address || typeof lat !== "number" || typeof lng !== "number") {
    res.status(400).json({ error: "Address and map pin coordinates are required." });
    return;
  }
  const db = getDb();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO addresses (id, user_id, label, full_address, landmark, floor_flat, city, lat, lng, is_default)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
  ).run(id, req.user!.id, label || "Home", full_address, landmark || "", floor_flat || "", city || "Gurugram", lat, lng);

  const created = db.prepare(`SELECT * FROM addresses WHERE id = ?`).get(id);
  res.json({ ok: true, address: created });
});
