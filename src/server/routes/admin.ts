import { Router } from "express";
import crypto from "node:crypto";
import { getDb } from "../db";
import { requireAuth, type AuthedRequest } from "../auth";
import { sendNotification } from "../notifications";
import { syncWorkerToSupabase } from "../supabase-sync";

export const adminRouter = Router();
adminRouter.use(requireAuth(["admin"]));

function writeAudit(adminId: string, action: string, targetType: string, targetId: string, details?: unknown) {
  const db = getDb();
  db.prepare(
    `INSERT INTO audit_logs (id, admin_id, action, target_type, target_id, details) VALUES (?, ?, ?, ?, ?, ?)`
  ).run(crypto.randomUUID(), adminId, action, targetType, targetId, details ? JSON.stringify(details) : null);
}

adminRouter.get("/overview", (_req, res) => {
  const db = getDb();

  const kpis = {
    liveBookings: (
      db
        .prepare(
          `SELECT COUNT(*) as c FROM bookings WHERE status IN ('requested','matching','accepted','on_the_way','arrived','work_started')`
        )
        .get() as { c: number }
    ).c,
    activeWorkersOnDuty: (
      db
        .prepare(`SELECT COUNT(*) as c FROM worker_profiles WHERE is_on_duty = 1 AND verification_status = 'approved'`)
        .get() as { c: number }
    ).c,
    pendingVerifications: (
      db.prepare(`SELECT COUNT(*) as c FROM worker_profiles WHERE verification_status = 'pending'`).get() as { c: number }
    ).c,
    todayRevenue: (
      db
        .prepare(
          `SELECT COALESCE(SUM(total_amount), 0) as r FROM bookings WHERE status = 'completed' AND date(updated_at) >= date('now', '-2 days')`
        )
        .get() as { r: number }
    ).r,
    totalUsers: (db.prepare(`SELECT COUNT(*) as c FROM users WHERE role != 'admin'`).get() as { c: number }).c,
    cancellationRate: (() => {
      const tot = (db.prepare(`SELECT COUNT(*) as c FROM bookings`).get() as { c: number }).c || 1;
      const can = (db.prepare(`SELECT COUNT(*) as c FROM bookings WHERE status = 'cancelled'`).get() as { c: number }).c;
      return Math.round((can / tot) * 1000) / 10;
    })(),
    avgMatchingSeconds: 24,
  };

  const activeWorkersMap = db
    .prepare(
      `SELECT u.id, u.name, wp.area_name, wp.current_lat, wp.current_lng, wp.is_on_duty, wp.rating_avg,
              GROUP_CONCAT(c.name_en) as skills
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       LEFT JOIN worker_skills ws ON ws.worker_id = wp.user_id
       LEFT JOIN categories c ON c.id = ws.category_id
       WHERE wp.verification_status = 'approved'
       GROUP BY u.id`
    )
    .all();

  const byCategory = db
    .prepare(
      `SELECT c.name_en as category, COUNT(b.id) as bookings, COALESCE(SUM(b.total_amount), 0) as revenue
       FROM categories c LEFT JOIN bookings b ON b.category_id = c.id
       GROUP BY c.id ORDER BY bookings DESC`
    )
    .all();

  const byArea = db
    .prepare(
      `SELECT wp.area_name as area, COUNT(wp.user_id) as workers, COALESCE(SUM(wp.jobs_completed), 0) as jobs
       FROM worker_profiles wp GROUP BY wp.area_name ORDER BY jobs DESC`
    )
    .all();

  const demandPoints = db
    .prepare(`SELECT lat, lng, status, total_amount FROM bookings ORDER BY created_at DESC LIMIT 100`)
    .all();

  res.json({ kpis, activeWorkersMap, analytics: { byCategory, byArea, demandPoints } });
});

adminRouter.get("/workers/queue", (_req, res) => {
  const db = getDb();
  const workers = db
    .prepare(
      `SELECT u.id, u.name, u.phone, u.created_at, wp.*,
              GROUP_CONCAT(c.name_en) as skills
       FROM worker_profiles wp
       JOIN users u ON u.id = wp.user_id
       LEFT JOIN worker_skills ws ON ws.worker_id = wp.user_id
       LEFT JOIN categories c ON c.id = ws.category_id
       GROUP BY u.id
       ORDER BY CASE wp.verification_status WHEN 'pending' THEN 0 WHEN 'draft' THEN 1 ELSE 2 END, wp.created_at DESC`
    )
    .all() as Array<Record<string, unknown>>;

  const docs = db.prepare(`SELECT * FROM worker_documents`).all() as Array<Record<string, unknown>>;
  const enriched = workers.map((w) => ({
    ...w,
    documents: docs.filter((d) => d.worker_id === w.id),
  }));
  res.json({ workers: enriched });
});

adminRouter.post("/workers/:id/verify", (req: AuthedRequest, res) => {
  const workerId = String(req.params.id);
  const { status, note, isPoliceVerified } = req.body || {};
  if (!["approved", "rejected"].includes(status)) {
    res.status(400).json({ error: "Status must be 'approved' or 'rejected'." });
    return;
  }

  const db = getDb();
  db.prepare(
    `UPDATE worker_profiles
     SET verification_status = ?, verification_note = ?, is_police_verified = ?, updated_at = datetime('now')
     WHERE user_id = ?`
  ).run(status, note || "", isPoliceVerified ? 1 : 0, workerId);

  if (status === "approved") {
    db.prepare(`UPDATE worker_documents SET verified = 1 WHERE worker_id = ?`).run(workerId);
  }

  writeAudit(req.user!.id, `worker_${status}`, "worker", workerId, { note, isPoliceVerified });
  syncWorkerToSupabase(workerId).catch(() => {});
  sendNotification({
    userId: workerId,
    title: status === "approved" ? "Profile Verified! Go ON DUTY" : "Verification Update Needed",
    body:
      status === "approved"
        ? "Congratulations! Your Aadhaar & selfie are verified. Toggle ON DUTY to get nearby jobs."
        : `Your application was not approved: ${note || "Please re-upload clear documents."}`,
    type: "info",
    link: "/worker",
  });

  res.json({ ok: true });
});

adminRouter.get("/bookings", (_req, res) => {
  const db = getDb();
  const bookings = db
    .prepare(
      `SELECT b.*, c.name_en as category_name, s.name_en as sub_service_name,
              cu.name as customer_name, cu.phone as customer_phone,
              wu.name as worker_name, wu.phone as worker_phone
       FROM bookings b
       JOIN categories c ON c.id = b.category_id
       JOIN sub_services s ON s.id = b.sub_service_id
       JOIN users cu ON cu.id = b.customer_id
       LEFT JOIN users wu ON wu.id = b.worker_id
       ORDER BY b.created_at DESC LIMIT 200`
    )
    .all();
  res.json({ bookings });
});

adminRouter.get("/users", (_req, res) => {
  const db = getDb();
  const users = db
    .prepare(`SELECT id, phone, email, name, role, is_blocked, created_at FROM users ORDER BY created_at DESC LIMIT 200`)
    .all();
  res.json({ users });
});

adminRouter.post("/users/:id/block", (req: AuthedRequest, res) => {
  const uid = String(req.params.id);
  const blocked = Boolean(req.body?.blocked);
  const db = getDb();
  db.prepare(`UPDATE users SET is_blocked = ? WHERE id = ?`).run(blocked ? 1 : 0, uid);
  writeAudit(req.user!.id, blocked ? "user_blocked" : "user_unblocked", "user", uid);
  res.json({ ok: true });
});

adminRouter.get("/categories", (_req, res) => {
  const db = getDb();
  const categories = db.prepare(`SELECT * FROM categories ORDER BY sort_order ASC`).all();
  const subServices = db.prepare(`SELECT * FROM sub_services`).all();
  res.json({ categories, subServices });
});

adminRouter.patch("/categories/:id", (req: AuthedRequest, res) => {
  const cid = String(req.params.id);
  const { commission_pct, surge_multiplier, is_active } = req.body || {};
  const db = getDb();
  db.prepare(
    `UPDATE categories SET commission_pct = COALESCE(?, commission_pct),
       surge_multiplier = COALESCE(?, surge_multiplier),
       is_active = COALESCE(?, is_active) WHERE id = ?`
  ).run(
    commission_pct !== undefined ? Number(commission_pct) : null,
    surge_multiplier !== undefined ? Number(surge_multiplier) : null,
    is_active !== undefined ? (is_active ? 1 : 0) : null,
    cid
  );
  writeAudit(req.user!.id, "category_updated", "category", cid, req.body);
  res.json({ ok: true });
});

adminRouter.patch("/sub-services/:id", (req: AuthedRequest, res) => {
  const sid = String(req.params.id);
  const { visit_charge, min_estimate, max_estimate, city } = req.body || {};
  const db = getDb();
  db.prepare(
    `UPDATE sub_services
     SET visit_charge = COALESCE(?, visit_charge),
         min_estimate = COALESCE(?, min_estimate),
         max_estimate = COALESCE(?, max_estimate),
         city = COALESCE(?, city)
     WHERE id = ?`
  ).run(
    visit_charge !== undefined ? Number(visit_charge) : null,
    min_estimate !== undefined ? Number(min_estimate) : null,
    max_estimate !== undefined ? Number(max_estimate) : null,
    city ? String(city) : null,
    sid
  );
  writeAudit(req.user!.id, "sub_service_updated", "sub_service", sid, req.body);
  res.json({ ok: true });
});

adminRouter.get("/complaints", (_req, res) => {
  const db = getDb();
  const complaints = db
    .prepare(
      `SELECT cp.*, b.booking_code, u.name as raised_by_name, u.phone as raised_by_phone
       FROM complaints cp
       JOIN bookings b ON b.id = cp.booking_id
       JOIN users u ON u.id = cp.raised_by
       ORDER BY cp.created_at DESC`
    )
    .all();
  res.json({ complaints });
});

adminRouter.post("/complaints/:id/resolve", (req: AuthedRequest, res) => {
  const cid = String(req.params.id);
  const { status, resolutionNote, refundAmount } = req.body || {};
  const db = getDb();
  db.prepare(
    `UPDATE complaints
     SET status = ?, resolution_note = ?, refund_amount = ?, assigned_admin_id = ?, updated_at = datetime('now')
     WHERE id = ?`
  ).run(status || "resolved", resolutionNote || "", Number(refundAmount) || 0, req.user!.id, cid);
  writeAudit(req.user!.id, "complaint_resolved", "complaint", cid, { status, refundAmount });
  res.json({ ok: true });
});

adminRouter.get("/payouts", (_req, res) => {
  const db = getDb();
  const payouts = db
    .prepare(
      `SELECT p.*, u.name as worker_name, u.phone as worker_phone
       FROM payouts p JOIN users u ON u.id = p.worker_id
       ORDER BY CASE p.status WHEN 'pending' THEN 0 ELSE 1 END, p.created_at DESC`
    )
    .all();
  res.json({ payouts });
});

adminRouter.post("/payouts/:id/pay", (req: AuthedRequest, res) => {
  const pid = String(req.params.id);
  const refNo = String(req.body?.referenceNo || `UTR${Date.now()}`);
  const db = getDb();
  const payout = db.prepare(`SELECT * FROM payouts WHERE id = ?`).get(pid) as
    | { worker_id: string; amount: number; status: string }
    | undefined;
  if (!payout) {
    res.status(404).json({ error: "Payout not found" });
    return;
  }

  db.exec("BEGIN");
  try {
    db.prepare(`UPDATE payouts SET status = 'paid', reference_no = ?, paid_at = datetime('now') WHERE id = ?`).run(
      refNo,
      pid
    );
    if (payout.status !== "paid") {
      db.prepare(`UPDATE worker_wallets SET paid_out_total = paid_out_total + ? WHERE worker_id = ?`).run(
        payout.amount,
        payout.worker_id
      );
    }
    writeAudit(req.user!.id, "payout_paid", "payout", pid, { refNo, amount: payout.amount });
    db.exec("COMMIT");

    sendNotification({
      userId: payout.worker_id,
      title: `Payout of ₹${payout.amount} sent!`,
      body: `UTR Reference: ${refNo}`,
      type: "payment",
      link: "/worker/earnings",
    });
    res.json({ ok: true });
  } catch (err) {
    db.exec("ROLLBACK");
    res.status(500).json({ error: (err as Error).message });
  }
});

adminRouter.get("/coupons", (_req, res) => {
  const db = getDb();
  const coupons = db.prepare(`SELECT * FROM coupons ORDER BY created_at DESC`).all();
  res.json({ coupons });
});

adminRouter.post("/coupons", (req: AuthedRequest, res) => {
  const { code, discount_type, discount_value, max_discount, min_order } = req.body || {};
  if (!code || !discount_value) {
    res.status(400).json({ error: "Code and value required" });
    return;
  }
  const db = getDb();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO coupons (id, code, discount_type, discount_value, max_discount, min_order, is_active)
     VALUES (?, ?, ?, ?, ?, ?, 1)`
  ).run(
    id,
    String(code).trim().toUpperCase(),
    discount_type === "percent" ? "percent" : "flat",
    Number(discount_value),
    Number(max_discount) || 150,
    Number(min_order) || 199
  );
  writeAudit(req.user!.id, "coupon_created", "coupon", id, { code });
  res.status(201).json({ ok: true });
});

adminRouter.get("/audit-logs", (_req, res) => {
  const db = getDb();
  const logs = db
    .prepare(
      `SELECT al.*, u.name as admin_name FROM audit_logs al
       JOIN users u ON u.id = al.admin_id ORDER BY al.created_at DESC LIMIT 100`
    )
    .all();
  res.json({ logs });
});
