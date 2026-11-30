import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getSessionUser, maskPhone } from "../../lib/supabase/api-auth";
import { haversineKm } from "../matching";
import { computeCouponDiscount } from "../pricing";
import { errorJson, getSb, json } from "./helpers";

export async function handlePublicRoutes(
  req: NextRequest,
  method: string,
  subPath: string
): Promise<NextResponse | null> {
  const sb = getSb();

  if (method === "GET" && subPath === "categories") {
    const q = (req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const city = req.nextUrl.searchParams.get("city") || "Gurugram";

    const [{ data: categories }, { data: subServices }] = await Promise.all([
      sb.from("categories").select("*").eq("is_active", true).order("sort_order", { ascending: true }),
      sb.from("sub_services").select("*").eq("is_active", true).eq("city", city),
    ]);

    const enriched = (categories || [])
      .map((c) => {
        const subs = (subServices || []).filter((s) => s.category_id === c.id);
        return {
          ...c,
          name_en: String(c.name_en || ""),
          name_hi: String(c.name_hi || ""),
          is_active: Boolean(c.is_active),
          sub_services: subs,
        };
      })
      .filter((c) => {
        if (!q) return true;
        const matchCat = c.name_en.toLowerCase().includes(q) || c.name_hi.toLowerCase().includes(q);
        const matchSub = c.sub_services.some(
          (s: Record<string, unknown>) =>
            String(s.name_en || "").toLowerCase().includes(q) ||
            String(s.name_hi || "").toLowerCase().includes(q)
        );
        return matchCat || matchSub;
      });

    return json({ categories: enriched });
  }

  if (method === "GET" && subPath === "workers/nearby") {
    const lat = Number(req.nextUrl.searchParams.get("lat")) || 28.4946;
    const lng = Number(req.nextUrl.searchParams.get("lng")) || 77.0888;
    const categorySlug = req.nextUrl.searchParams.get("category");

    const [{ data: profiles }, { data: skills }] = await Promise.all([
      sb
        .from("worker_profiles")
        .select("*, users!inner(id, name, phone, avatar_url, is_blocked)")
        .eq("verification_status", "approved"),
      sb.from("worker_skills").select("worker_id, categories!inner(id, slug, name_en)"),
    ]);

    const skillMap = new Map<string, { names: string[]; slugs: string[] }>();
    for (const row of skills || []) {
      const cat = row.categories as unknown as { slug: string; name_en: string };
      const cur = skillMap.get(row.worker_id) || { names: [], slugs: [] };
      cur.names.push(cat.name_en);
      cur.slugs.push(cat.slug);
      skillMap.set(row.worker_id, cur);
    }

    const list = (profiles || [])
      .filter((r) => {
        const u = r.users as unknown as { is_blocked?: boolean };
        return !u?.is_blocked;
      })
      .map((r) => {
        const u = r.users as unknown as { id: string; name: string; phone: string; avatar_url?: string | null };
        const dist = haversineKm(lat, lng, Number(r.current_lat), Number(r.current_lng));
        const sk = skillMap.get(u.id) || { names: [], slugs: [] };
        return {
          user_id: u.id,
          name: u.name,
          phone_masked: maskPhone(String(u.phone)),
          avatar_url: u.avatar_url || null,
          city: r.city,
          area_name: r.area_name,
          languages_spoken: Array.isArray(r.languages_spoken)
            ? r.languages_spoken
            : JSON.parse(String(r.languages_spoken || '["Hindi"]')),
          experience_years: Number(r.experience_years),
          is_police_verified: Boolean(r.is_police_verified),
          is_top_rated: Boolean(r.is_top_rated),
          is_on_duty: Boolean(r.is_on_duty),
          current_lat: Number(r.current_lat),
          current_lng: Number(r.current_lng),
          rating_avg: Number(r.rating_avg),
          jobs_completed: Number(r.jobs_completed),
          distance_km: dist,
          eta_minutes: Math.max(4, Math.round((dist / 22) * 60 + 3)),
          skills: sk.names,
          skill_slugs: sk.slugs,
        };
      })
      .filter((w) => !categorySlug || w.skill_slugs.includes(categorySlug))
      .sort((a, b) => Number(b.is_on_duty) - Number(a.is_on_duty) || a.distance_km - b.distance_km)
      .slice(0, 12);

    return json({ workers: list });
  }

  if (method === "GET" && subPath === "coupons/validate") {
    const code = (req.nextUrl.searchParams.get("code") || "").trim().toUpperCase();
    const subtotal = Number(req.nextUrl.searchParams.get("subtotal")) || 0;
    if (!code) return errorJson("Coupon code required");

    const { data: coupon } = await sb.from("coupons").select("*").eq("code", code).maybeSingle();
    if (!coupon || !coupon.is_active) {
      return errorJson("Invalid or expired coupon code.", 404);
    }
    if (subtotal < Number(coupon.min_order)) {
      return errorJson(`Minimum order ₹${coupon.min_order} required for ${coupon.code}.`);
    }
    const discount = computeCouponDiscount(subtotal, {
      discount_type: coupon.discount_type as "flat" | "percent",
      discount_value: Number(coupon.discount_value),
      max_discount: Number(coupon.max_discount),
      min_order: Number(coupon.min_order),
      is_active: true,
    });
    return json({ ok: true, code: coupon.code, discount });
  }

  if (subPath === "addresses") {
    const user = await getSessionUser(req);
    if (!user) return errorJson("Authentication required.", 401);

    if (method === "GET") {
      const { data: addresses } = await sb
        .from("addresses")
        .select("*")
        .eq("user_id", user.id)
        .order("is_default", { ascending: false })
        .order("created_at", { ascending: false });
      return json({ addresses: addresses || [] });
    }

    if (method === "POST") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      const { label, full_address, landmark, floor_flat, city, lat, lng } = body;
      if (!full_address || typeof lat !== "number" || typeof lng !== "number") {
        return errorJson("Address and map pin coordinates are required.");
      }
      const id = crypto.randomUUID();
      const { data: created, error } = await sb
        .from("addresses")
        .insert({
          id,
          user_id: user.id,
          label: String(label || "Home"),
          full_address: String(full_address),
          landmark: String(landmark || ""),
          floor_flat: String(floor_flat || ""),
          city: String(city || "Gurugram"),
          lat,
          lng,
          is_default: false,
        })
        .select("*")
        .single();

      if (error) return errorJson(error.message, 500);
      return json({ ok: true, address: created });
    }
  }

  return null;
}
