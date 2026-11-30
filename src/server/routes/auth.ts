import { Router } from "express";
import crypto from "node:crypto";
import { getDb } from "../db";
import {
  AUTH_COOKIE,
  checkRateLimit,
  getUserFromRequest,
  normalizeIndianPhone,
  requestEmailOtpSupabase,
  requestOtpAuto,
  requireAuth,
  signAuthToken,
  verifyEmailOtpSupabase,
  verifyOtpAuto,
  verifyPassword,
  type AuthedRequest,
} from "../auth";
import { syncUserToSupabase } from "../supabase-sync";
import type { UserRole } from "../../lib/types";

export const authRouter = Router();

function findOrCreateAuthUser(opts: {
  phone?: string | null;
  email?: string | null;
  name?: string;
  role?: string;
  consent?: boolean;
  referralCode?: string;
}): { user?: Record<string, unknown>; blocked?: boolean } {
  const db = getDb();
  let user: Record<string, unknown> | undefined;

  if (opts.phone) {
    user = db.prepare(`SELECT * FROM users WHERE phone = ?`).get(opts.phone) as Record<string, unknown> | undefined;
  }
  if (!user && opts.email) {
    user = db.prepare(`SELECT * FROM users WHERE lower(email) = ?`).get(opts.email.toLowerCase()) as
      | Record<string, unknown>
      | undefined;
  }

  if (!user) {
    const requestedRole: UserRole = opts.role === "worker" ? "worker" : "customer";
    const userId = crypto.randomUUID();
    const displayName =
      String(opts.name || "").trim() || (requestedRole === "worker" ? "New Hunar Partner" : "New Neighbour");
    const assignedPhone =
      opts.phone || `+9100${String(Math.floor(10000000 + Math.random() * 89999999))}`;

    db.exec("BEGIN");
    try {
      db.prepare(
        `INSERT INTO users (id, phone, email, name, role, can_act_as_worker, preferred_language, dpdp_consent_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        userId,
        assignedPhone,
        opts.email ? String(opts.email).trim().toLowerCase() : null,
        displayName,
        requestedRole,
        requestedRole === "worker" ? 1 : 0,
        requestedRole === "worker" ? "hi" : "en",
        opts.consent ? new Date().toISOString() : new Date().toISOString()
      );

      const refCode = `HNR${Math.floor(1000 + Math.random() * 9000)}`;
      let referredBy: string | null = null;
      if (opts.referralCode) {
        const refRow = db
          .prepare(`SELECT user_id FROM customer_profiles WHERE referral_code = ?`)
          .get(String(opts.referralCode).trim().toUpperCase()) as { user_id: string } | undefined;
        if (refRow) referredBy = refRow.user_id;
      }

      db.prepare(
        `INSERT INTO customer_profiles (user_id, city, referral_code, referred_by, wallet_credits)
         VALUES (?, 'Gurugram', ?, ?, ?)`
      ).run(userId, refCode, referredBy, referredBy ? 100 : 0);

      if (referredBy) {
        db.prepare(`UPDATE customer_profiles SET wallet_credits = wallet_credits + 100 WHERE user_id = ?`).run(
          referredBy
        );
        db.prepare(
          `INSERT INTO referrals (id, referrer_id, referee_id, reward_amount) VALUES (?, ?, ?, 100)`
        ).run(crypto.randomUUID(), referredBy, userId);
      }

      if (requestedRole === "worker") {
        db.prepare(`INSERT INTO worker_profiles (user_id, verification_status) VALUES (?, 'draft')`).run(userId);
        db.prepare(`INSERT INTO worker_wallets (worker_id) VALUES (?)`).run(userId);
      }

      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    user = db.prepare(`SELECT * FROM users WHERE id = ?`).get(userId) as Record<string, unknown>;
  }

  if (Number(user.is_blocked) === 1) {
    return { blocked: true };
  }
  syncUserToSupabase(String(user.id)).catch(() => {});
  return { user };
}

function finalizeLoginSession(
  res: import("express").Response,
  user: Record<string, unknown>,
  requestedRole?: string
) {
  const db = getDb();
  let activeUser = user;

  if (
    activeUser.role !== "admin" &&
    (requestedRole === "worker" || requestedRole === "customer") &&
    activeUser.role !== requestedRole
  ) {
    if (requestedRole === "worker") {
      db.prepare(`INSERT OR IGNORE INTO worker_profiles (user_id, verification_status) VALUES (?, 'draft')`).run(
        String(activeUser.id)
      );
      db.prepare(`INSERT OR IGNORE INTO worker_wallets (worker_id) VALUES (?)`).run(String(activeUser.id));
    }
    db.prepare(
      `UPDATE users SET role = ?, can_act_as_worker = CASE WHEN ? = 'worker' THEN 1 ELSE can_act_as_worker END, updated_at = datetime('now') WHERE id = ?`
    ).run(requestedRole, requestedRole, String(activeUser.id));
    activeUser = db.prepare(`SELECT * FROM users WHERE id = ?`).get(String(activeUser.id)) as Record<string, unknown>;
    syncUserToSupabase(String(activeUser.id)).catch(() => {});
  }

  const wp = db
    .prepare(`SELECT verification_status FROM worker_profiles WHERE user_id = ?`)
    .get(String(activeUser.id)) as { verification_status: string } | undefined;

  const hasWorkerId = Boolean(wp && wp.verification_status !== "draft");
  const token = signAuthToken({ id: String(activeUser.id), role: activeUser.role as UserRole });
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: "/",
  });

  return {
    ok: true,
    hasWorkerId,
    workerVerificationStatus: wp?.verification_status || null,
    user: {
      id: activeUser.id,
      phone: activeUser.phone,
      email: activeUser.email,
      name: activeUser.name,
      role: activeUser.role,
      can_act_as_worker: Number(activeUser.can_act_as_worker) === 1,
      preferred_language: activeUser.preferred_language,
    },
  };
}

authRouter.post("/email-otp/request", async (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    res.status(400).json({ error: "Please enter a valid email address." });
    return;
  }
  if (!checkRateLimit(`emailotp:${email}`, 5, 10 * 60 * 1000)) {
    res.status(429).json({ error: "Too many OTP requests. Please wait a few minutes." });
    return;
  }
  try {
    await requestEmailOtpSupabase(email);
    res.json({
      ok: true,
      email,
      message: "OTP / verification code sent to your email via Supabase.",
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

authRouter.post("/email-otp/verify", async (req, res) => {
  const { email, otp, phone, name, role, consent, referralCode } = req.body || {};
  if (!email || !otp) {
    res.status(400).json({ error: "Email and 6-digit OTP are required." });
    return;
  }
  const check = await verifyEmailOtpSupabase(String(email), String(otp));
  if (!check.valid) {
    res.status(400).json({ error: check.error || "Invalid email OTP." });
    return;
  }

  const normalizedPhone =
    phone && String(phone).replace(/\D/g, "").length >= 10 ? normalizeIndianPhone(String(phone)) : null;

  const { user, blocked } = findOrCreateAuthUser({
    phone: normalizedPhone,
    email: check.email,
    name,
    role,
    consent,
    referralCode,
  });

  if (blocked || !user) {
    res.status(403).json({ error: "Account is suspended. Contact Hunar support." });
    return;
  }

  res.json(finalizeLoginSession(res, user, role));
});

authRouter.post("/otp/request", async (req, res) => {
  const { phone } = req.body || {};
  if (!phone || String(phone).replace(/\D/g, "").length < 10) {
    res.status(400).json({ error: "Please enter a valid 10-digit Indian mobile number." });
    return;
  }

  const normalized = normalizeIndianPhone(String(phone));
  if (!checkRateLimit(`otp:${normalized}`, 6, 10 * 60 * 1000)) {
    res.status(429).json({ error: "Too many OTP requests. Please wait a few minutes." });
    return;
  }

  try {
    const out = await requestOtpAuto(normalized);
    res.json({
      ok: true,
      phone: out.phone,
      provider: out.provider,
      message: out.provider === "supabase" ? "Real SMS OTP sent via Supabase." : "Demo OTP issued.",
      devOtpHint: out.provider === "demo" && process.env.NODE_ENV !== "production" ? out.devOtp : undefined,
    });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

authRouter.post("/otp/verify", async (req, res) => {
  const { phone, otp, name, email, role, consent, referralCode } = req.body || {};
  if (!phone || !otp) {
    res.status(400).json({ error: "Phone and OTP are required." });
    return;
  }

  const check = await verifyOtpAuto(String(phone), String(otp));
  if (!check.valid) {
    res.status(400).json({ error: check.error || "Invalid OTP" });
    return;
  }

  const { user, blocked } = findOrCreateAuthUser({
    phone: check.phone,
    email,
    name,
    role,
    consent,
    referralCode,
  });

  if (blocked || !user) {
    res.status(403).json({ error: "Account is suspended. Contact Hunar support." });
    return;
  }

  res.json(finalizeLoginSession(res, user, role));
});

authRouter.post("/admin/login", (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    res.status(400).json({ error: "Email and password are required." });
    return;
  }
  const db = getDb();
  const user = db
    .prepare(`SELECT * FROM users WHERE email = ? AND role = 'admin'`)
    .get(String(email).trim().toLowerCase()) as Record<string, unknown> | undefined;

  if (!user || !user.password_hash || !verifyPassword(String(password), String(user.password_hash))) {
    res.status(401).json({ error: "Invalid admin credentials." });
    return;
  }

  const token = signAuthToken({ id: String(user.id), role: "admin" });
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: "/",
  });

  res.json({
    ok: true,
    user: {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      role: user.role,
    },
  });
});

/**
 * 1-click demo login for testing Customer, Worker, or Admin locally without typing credentials.
 */
authRouter.post("/demo-login", (req, res) => {
  const { persona } = req.body || {};
  const db = getDb();
  let phone = "+919876543210"; // Aarav Mehta (Customer)
  if (persona === "worker") phone = "+919988776655"; // Ramesh Kumar (Worker)
  if (persona === "admin") phone = "+919000000001"; // Admin

  const user = db.prepare(`SELECT * FROM users WHERE phone = ?`).get(phone) as Record<string, unknown> | undefined;
  if (!user) {
    res.status(404).json({ error: "Demo account not seeded." });
    return;
  }

  const token = signAuthToken({ id: String(user.id), role: user.role as UserRole });
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: "/",
  });

  res.json({
    ok: true,
    user: {
      id: user.id,
      phone: user.phone,
      email: user.email,
      name: user.name,
      role: user.role,
      can_act_as_worker: Number(user.can_act_as_worker) === 1,
      preferred_language: user.preferred_language,
    },
  });
});

authRouter.post("/switch-role", requireAuth(), (req: AuthedRequest, res) => {
  const user = req.user!;
  if (user.role === "admin") {
    res.status(400).json({ error: "Admin accounts cannot switch to customer/worker mode." });
    return;
  }
  const targetRole: UserRole = req.body?.role === "worker" ? "worker" : "customer";
  const db = getDb();

  if (targetRole === "worker") {
    const wp = db.prepare(`SELECT user_id FROM worker_profiles WHERE user_id = ?`).get(user.id);
    if (!wp) {
      db.prepare(`INSERT INTO worker_profiles (user_id, verification_status) VALUES (?, 'draft')`).run(user.id);
      db.prepare(`INSERT OR IGNORE INTO worker_wallets (worker_id) VALUES (?)`).run(user.id);
    }
    db.prepare(`UPDATE users SET role = 'worker', can_act_as_worker = 1, updated_at = datetime('now') WHERE id = ?`).run(
      user.id
    );
  } else {
    const cp = db.prepare(`SELECT user_id FROM customer_profiles WHERE user_id = ?`).get(user.id);
    if (!cp) {
      db.prepare(
        `INSERT INTO customer_profiles (user_id, city, referral_code) VALUES (?, 'Gurugram', ?)`
      ).run(user.id, `PDS${Math.floor(1000 + Math.random() * 9000)}`);
    }
    db.prepare(`UPDATE users SET role = 'customer', updated_at = datetime('now') WHERE id = ?`).run(user.id);
  }

  const token = signAuthToken({ id: user.id, role: targetRole });
  res.cookie(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 14 * 24 * 60 * 60 * 1000,
    path: "/",
  });
  res.json({ ok: true, role: targetRole });
});

authRouter.get("/me", (req, res) => {
  const user = getUserFromRequest(req);
  if (!user) {
    res.json({ user: null });
    return;
  }
  const db = getDb();
  const customerProfile = db.prepare(`SELECT * FROM customer_profiles WHERE user_id = ?`).get(user.id);
  const workerProfile = db.prepare(`SELECT * FROM worker_profiles WHERE user_id = ?`).get(user.id);
  const addresses = db
    .prepare(`SELECT * FROM addresses WHERE user_id = ? ORDER BY is_default DESC, created_at DESC`)
    .all(user.id);
  const unreadCount = db
    .prepare(`SELECT COUNT(*) as cnt FROM notifications WHERE user_id = ? AND is_read = 0`)
    .get(user.id) as { cnt: number };

  res.json({
    user,
    customerProfile: customerProfile || null,
    workerProfile: workerProfile || null,
    addresses,
    unreadNotifications: unreadCount.cnt,
  });
});

authRouter.post("/logout", (_req, res) => {
  res.clearCookie(AUTH_COOKIE, { path: "/" });
  res.json({ ok: true });
});
