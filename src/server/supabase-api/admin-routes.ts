import crypto from "node:crypto";
import type { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "../../lib/supabase/api-auth";
import { ACTIVE_WORKER_BOOKING_STATUSES } from "../../lib/booking-rules";
import { errorJson, getSb, insertNotification, json } from "./helpers";

async function writeAudit(adminId: string, action: string, targetType: string, targetId: string, details?: unknown) {
  const sb = getSb();
  await sb.from("audit_logs").insert({
    id: crypto.randomUUID(),
    admin_id: adminId,
    action,
    target_type: targetType,
    target_id: targetId,
    details: details ? JSON.stringify(details) : null,
  });
}

export async function handleAdminRoutes(
  req: NextRequest,
  method: string,
  subPath: string
): Promise<NextResponse | null> {
  const user = await getSessionUser(req);
  if (!user || user.role !== "admin") {
    return errorJson("Admin access required.", 403);
  }

  const sb = getSb();

  if (method === "GET" && subPath === "overview") {
    const twoDaysAgo = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString();
    const [{ count: liveBookings }, { count: activeWorkersOnDuty }, { count: pendingVerifications }, { count: totalUsers }, { data: allBookings }, { data: completedRecent }, { data: approvedWorkers }, { data: workerSkills }, { data: cats }, { data: workerProfiles }, { data: demandPoints }] =
      await Promise.all([
        sb
          .from("bookings")
          .select("*", { count: "exact", head: true })
          .in("status", ["requested", "matching", ...ACTIVE_WORKER_BOOKING_STATUSES]),
        sb
          .from("worker_profiles")
          .select("*", { count: "exact", head: true })
          .eq("is_on_duty", true)
          .eq("verification_status", "approved"),
        sb
          .from("worker_profiles")
          .select("*", { count: "exact", head: true })
          .eq("verification_status", "pending"),
        sb.from("users").select("*", { count: "exact", head: true }).neq("role", "admin"),
        sb.from("bookings").select("id, category_id, status, total_amount"),
        sb
          .from("bookings")
          .select("total_amount")
          .eq("status", "completed")
          .gte("updated_at", twoDaysAgo),
        sb
          .from("worker_profiles")
          .select("*, users!inner(id, name)")
          .eq("verification_status", "approved"),
        sb.from("worker_skills").select("worker_id, categories!inner(name_en)"),
        sb.from("categories").select("id, name_en"),
        sb.from("worker_profiles").select("area_name, jobs_completed"),
        sb
          .from("bookings")
          .select("lat, lng, status, total_amount")
          .order("created_at", { ascending: false })
          .limit(100),
      ]);

    const todayRevenue = (completedRecent || []).reduce((s, r) => s + Number(r.total_amount || 0), 0);
    const totalCount = (allBookings || []).length || 1;
    const cancelledCount = (allBookings || []).filter((b) => b.status === "cancelled").length;
    const cancellationRate = Math.round((cancelledCount / totalCount) * 1000) / 10;

    const skillNamesByWorker = new Map<string, string[]>();
    for (const row of workerSkills || []) {
      const cat = row.categories as unknown as { name_en: string };
      const arr = skillNamesByWorker.get(row.worker_id) || [];
      arr.push(cat.name_en);
      skillNamesByWorker.set(row.worker_id, arr);
    }

    const activeWorkersMap = (approvedWorkers || []).map((w) => ({
      id: w.user_id,
      name: (w.users as unknown as { name: string }).name,
      area_name: w.area_name,
      current_lat: w.current_lat,
      current_lng: w.current_lng,
      is_on_duty: w.is_on_duty,
      rating_avg: w.rating_avg,
      skills: (skillNamesByWorker.get(w.user_id) || []).join(","),
    }));

    const byCategory = (cats || [])
      .map((c) => {
        const cb = (allBookings || []).filter((b) => b.category_id === c.id);
        return {
          category: c.name_en,
          bookings: cb.length,
          revenue: cb.reduce((s, b) => s + Number(b.total_amount || 0), 0),
        };
      })
      .sort((a, b) => b.bookings - a.bookings);

    const areaMap = new Map<string, { workers: number; jobs: number }>();
    for (const wp of workerProfiles || []) {
      const key = wp.area_name || "Gurugram";
      const cur = areaMap.get(key) || { workers: 0, jobs: 0 };
      cur.workers += 1;
      cur.jobs += Number(wp.jobs_completed || 0);
      areaMap.set(key, cur);
    }
    const byArea = Array.from(areaMap.entries())
      .map(([area, v]) => ({ area, ...v }))
      .sort((a, b) => b.jobs - a.jobs);

    return json({
      kpis: {
        liveBookings: liveBookings || 0,
        activeWorkersOnDuty: activeWorkersOnDuty || 0,
        pendingVerifications: pendingVerifications || 0,
        todayRevenue,
        totalUsers: totalUsers || 0,
        cancellationRate,
        avgMatchingSeconds: 24,
      },
      activeWorkersMap,
      analytics: { byCategory, byArea, demandPoints: demandPoints || [] },
    });
  }

  if (method === "GET" && subPath === "workers/queue") {
    const [{ data: profiles }, { data: docs }, { data: skills }] = await Promise.all([
      sb
        .from("worker_profiles")
        .select("*, users!inner(name, phone, avatar_url)")
        .order("verification_status", { ascending: true })
        .order("updated_at", { ascending: false }),
      sb.from("worker_documents").select("id, worker_id, doc_type, file_url, verified"),
      sb.from("worker_skills").select("worker_id, categories!inner(name_en)"),
    ]);

    const workers = (profiles || []).map((wp) => {
      const u = wp.users as unknown as { name: string; phone: string; avatar_url?: string };
      const wSkills = (skills || [])
        .filter((s) => s.worker_id === wp.user_id)
        .map((s) => (s.categories as unknown as { name_en: string }).name_en)
        .join(",");
      return {
        ...wp,
        name: u.name,
        phone: u.phone,
        avatar_url: u.avatar_url || null,
        skills: wSkills,
        documents: (docs || []).filter((d) => d.worker_id === wp.user_id),
      };
    });
    return json({ workers });
  }

  const verifyMatch = subPath.match(/^workers\/([^/]+)\/verify$/);
  if (method === "POST" && verifyMatch) {
    const wid = verifyMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const status = body.status;
    const policeVerified = Boolean(body.policeVerified);
    const note = String(body.note || "");

    if (status !== "approved" && status !== "rejected") {
      return errorJson("Status must be approved or rejected");
    }

    await sb
      .from("worker_profiles")
      .update({
        verification_status: status,
        verification_note: note,
        is_police_verified: policeVerified,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", wid);

    if (status === "approved") {
      await sb.from("worker_documents").update({ verified: true }).eq("worker_id", wid);
    }

    await writeAudit(user.id, `worker_${status}`, "worker", wid, { policeVerified, note });
    await insertNotification({
      userId: wid,
      title: status === "approved" ? "Profile Approved! You can now go ON DUTY" : "Verification Needs Attention",
      body:
        status === "approved"
          ? "Congratulations! Your Aadhaar & selfie are verified. Toggle ON DUTY to get nearby jobs."
          : `Your application was not approved: ${note || "Please re-upload clear documents."}`,
      type: "info",
      link: "/worker",
    });
    return json({ ok: true });
  }

  if (method === "GET" && subPath === "bookings") {
    const { data: rows } = await sb
      .from("bookings")
      .select(
        `*,
         categories!inner(name_en),
         sub_services!inner(name_en),
         customer:users!bookings_customer_id_fkey(name, phone),
         worker:users!bookings_worker_id_fkey(name, phone)`
      )
      .order("created_at", { ascending: false })
      .limit(200);

    const bookings = (rows || []).map((b) => ({
      ...b,
      category_name: (b.categories as unknown as { name_en?: string })?.name_en || "",
      sub_service_name: (b.sub_services as unknown as { name_en?: string })?.name_en || "",
      customer_name: (b.customer as unknown as { name?: string })?.name || "",
      customer_phone: (b.customer as unknown as { phone?: string })?.phone || "",
      worker_name: (b.worker as unknown as { name?: string } | null)?.name || null,
      worker_phone: (b.worker as unknown as { phone?: string } | null)?.phone || null,
    }));
    return json({ bookings });
  }

  if (method === "GET" && subPath === "users") {
    const { data: users } = await sb
      .from("users")
      .select("id, phone, email, name, role, is_blocked, created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    return json({ users: users || [] });
  }

  const blockMatch = subPath.match(/^users\/([^/]+)\/block$/);
  if (method === "POST" && blockMatch) {
    const uid = blockMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const blocked = Boolean(body.blocked);
    await sb.from("users").update({ is_blocked: blocked }).eq("id", uid);
    await writeAudit(user.id, blocked ? "user_blocked" : "user_unblocked", "user", uid);
    return json({ ok: true });
  }

  if (method === "GET" && subPath === "categories") {
    const [{ data: categories }, { data: subServices }] = await Promise.all([
      sb.from("categories").select("*").order("sort_order", { ascending: true }),
      sb.from("sub_services").select("*"),
    ]);
    return json({ categories: categories || [], subServices: subServices || [] });
  }

  const catPatchMatch = subPath.match(/^categories\/([^/]+)$/);
  if (method === "PATCH" && catPatchMatch) {
    const cid = catPatchMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if (body.commission_pct !== undefined) patch.commission_pct = Number(body.commission_pct);
    if (body.surge_multiplier !== undefined) patch.surge_multiplier = Number(body.surge_multiplier);
    if (body.is_active !== undefined) patch.is_active = Boolean(body.is_active);
    await sb.from("categories").update(patch).eq("id", cid);
    await writeAudit(user.id, "category_updated", "category", cid, body);
    return json({ ok: true });
  }

  const subPatchMatch = subPath.match(/^sub-services\/([^/]+)$/);
  if (method === "PATCH" && subPatchMatch) {
    const sid = subPatchMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    if (body.visit_charge !== undefined) patch.visit_charge = Number(body.visit_charge);
    if (body.min_estimate !== undefined) patch.min_estimate = Number(body.min_estimate);
    if (body.max_estimate !== undefined) patch.max_estimate = Number(body.max_estimate);
    if (body.city) patch.city = String(body.city);
    await sb.from("sub_services").update(patch).eq("id", sid);
    await writeAudit(user.id, "sub_service_updated", "sub_service", sid, body);
    return json({ ok: true });
  }

  if (method === "GET" && subPath === "complaints") {
    const { data: rows } = await sb
      .from("complaints")
      .select("*, bookings!inner(booking_code), users!complaints_raised_by_fkey(name, phone)")
      .order("created_at", { ascending: false });
    const complaints = (rows || []).map((c) => ({
      ...c,
      booking_code: (c.bookings as unknown as { booking_code?: string })?.booking_code || "",
      raised_by_name: (c.users as unknown as { name?: string })?.name || "",
      raised_by_phone: (c.users as unknown as { phone?: string })?.phone || "",
    }));
    return json({ complaints });
  }

  const compResMatch = subPath.match(/^complaints\/([^/]+)\/resolve$/);
  if (method === "POST" && compResMatch) {
    const cid = compResMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    await sb
      .from("complaints")
      .update({
        status: String(body.status || "resolved"),
        resolution_note: String(body.resolutionNote || ""),
        refund_amount: Number(body.refundAmount) || 0,
        assigned_admin_id: user.id,
        updated_at: new Date().toISOString(),
      })
      .eq("id", cid);
    await writeAudit(user.id, "complaint_resolved", "complaint", cid, body);
    return json({ ok: true });
  }

  if (method === "GET" && subPath === "payouts") {
    const { data: rows } = await sb
      .from("payouts")
      .select("*, users!inner(name, phone)")
      .order("created_at", { ascending: false });
    const payouts = (rows || [])
      .map((p) => ({
        ...p,
        worker_name: (p.users as unknown as { name?: string })?.name || "",
        worker_phone: (p.users as unknown as { phone?: string })?.phone || "",
      }))
      .sort((a, b) => (a.status === "pending" && b.status !== "pending" ? -1 : 0));
    return json({ payouts });
  }

  const payOutMatch = subPath.match(/^payouts\/([^/]+)\/pay$/);
  if (method === "POST" && payOutMatch) {
    const pid = payOutMatch[1];
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const refNo = String(body.referenceNo || `UTR${Date.now()}`);

    const { data: payout } = await sb.from("payouts").select("*").eq("id", pid).maybeSingle();
    if (!payout) return errorJson("Payout not found", 404);

    await sb
      .from("payouts")
      .update({ status: "paid", reference_no: refNo, paid_at: new Date().toISOString() })
      .eq("id", pid);

    if (payout.status !== "paid") {
      const { data: wallet } = await sb
        .from("worker_wallets")
        .select("paid_out_total")
        .eq("worker_id", payout.worker_id)
        .maybeSingle();
      await sb
        .from("worker_wallets")
        .update({ paid_out_total: Number(wallet?.paid_out_total || 0) + Number(payout.amount) })
        .eq("worker_id", payout.worker_id);
    }

    await writeAudit(user.id, "payout_paid", "payout", pid, { refNo, amount: payout.amount });
    await insertNotification({
      userId: payout.worker_id,
      title: `Payout of ₹${payout.amount} sent!`,
      body: `UTR Reference: ${refNo}`,
      type: "payment",
      link: "/worker/earnings",
    });
    return json({ ok: true });
  }

  if (subPath === "coupons") {
    if (method === "GET") {
      const { data: coupons } = await sb
        .from("coupons")
        .select("*")
        .order("created_at", { ascending: false });
      return json({ coupons: coupons || [] });
    }
    if (method === "POST") {
      const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
      if (!body.code || !body.discount_value) {
        return errorJson("Code and value required");
      }
      const id = crypto.randomUUID();
      await sb.from("coupons").insert({
        id,
        code: String(body.code).trim().toUpperCase(),
        discount_type: body.discount_type === "percent" ? "percent" : "flat",
        discount_value: Number(body.discount_value),
        max_discount: Number(body.max_discount) || 150,
        min_order: Number(body.min_order) || 199,
        is_active: true,
      });
      await writeAudit(user.id, "coupon_created", "coupon", id, { code: body.code });
      return json({ ok: true }, 201);
    }
  }

  if (method === "GET" && subPath === "audit-logs") {
    const { data: rows } = await sb
      .from("audit_logs")
      .select("*, users!inner(name)")
      .order("created_at", { ascending: false })
      .limit(100);
    return json({
      logs: (rows || []).map((l) => ({
        ...l,
        admin_name: (l.users as unknown as { name?: string })?.name || "Admin",
      })),
    });
  }

  return null;
}
