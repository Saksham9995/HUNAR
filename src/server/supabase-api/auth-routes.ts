import crypto from "node:crypto";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import {
  checkRateLimit,
  clearAuthCookie,
  getSessionUser,
  normalizeIndianPhone,
  requestEmailOtpSupabase,
  requestOtpStateless,
  rowToUserDto,
  setAuthCookie,
  signToken,
  verifyEmailOtpSupabase,
  verifyOtpStateless,
  verifyPassword,
} from "../../lib/supabase/api-auth";
import { checkSupabaseConnection, isSupabaseConfigured } from "../../lib/supabase/server";
import { errorJson, getSb, json } from "./helpers";

export async function handleHealth() {
  const status = await checkSupabaseConnection();
  return json({
    ok: true,
    service: "hunar-api",
    runtime: "vercel-nextjs",
    realtime: "polling",
    supabaseConfigured: isSupabaseConfigured(),
    supabaseConnected: status.connected,
    supabaseError: status.error || null,
    timestamp: new Date().toISOString(),
  });
}

export async function handleFiles(req: NextRequest) {
  const bucket = req.nextUrl.searchParams.get("bucket") || "documents";
  const filePath = req.nextUrl.searchParams.get("path");
  if (!filePath || !["documents", "bookings", "avatars", "voice"].includes(bucket)) {
    return errorJson("Invalid file request.", 400);
  }

  const user = await getSessionUser(req);
  if (bucket === "documents" && (!user || (user.role !== "admin" && user.role !== "worker"))) {
    return errorJson("Authentication required to view KYC documents.", 403);
  }

  const sb = getSb();
  const { data, error } = await sb.storage.from(bucket).download(filePath);
  if (error || !data) {
    return errorJson("File not found.", 404);
  }

  const arrayBuffer = await data.arrayBuffer();
  return new NextResponse(arrayBuffer, {
    status: 200,
    headers: {
      "Content-Type": data.type || "application/octet-stream",
      "Cache-Control": "private, max-age=300",
    },
  });
}

export async function handleAuthRoutes(
  req: NextRequest,
  method: string,
  subPath: string
): Promise<NextResponse | null> {
  const sb = getSb();

  if (method === "GET" && subPath === "me") {
    const user = await getSessionUser(req);
    if (!user) {
      return json({ user: null, unreadNotifications: 0, workerProfile: null });
    }
    const [{ count: unread }, { data: wp }] = await Promise.all([
      sb
        .from("notifications")
        .select("*", { count: "exact", head: true })
        .eq("user_id", user.id)
        .eq("is_read", false),
      sb
        .from("worker_profiles")
        .select("verification_status, is_on_duty, rating_avg, jobs_completed")
        .eq("user_id", user.id)
        .maybeSingle(),
    ]);

    return json({ user, unreadNotifications: unread || 0, workerProfile: wp || null });
  }

  if (method === "POST" && subPath === "otp/request") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const rawPhone = String(body.phone || "").trim();
    if (!rawPhone || rawPhone.replace(/\D/g, "").length < 10) {
      return errorJson("Please enter a valid 10-digit Indian mobile number.");
    }
    if (!checkRateLimit(`otp:${rawPhone}`, 8, 5 * 60 * 1000)) {
      return errorJson("Too many OTP requests. Please wait a couple of minutes.", 429);
    }
    const { phone, devOtp, provider } = await requestOtpStateless(rawPhone);
    const { data: existing } = await sb.from("users").select("id, role").eq("phone", phone).maybeSingle();
    return json({
      ok: true,
      phone,
      provider,
      devOtp,
      isNewUser: !existing,
      expiresInSeconds: 300,
    });
  }

  if (method === "POST" && subPath === "otp/verify") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const { phone: rawPhone, otp, name, city, dpdpConsent, referralCode, intentRole } = body;
    if (!rawPhone || !otp) {
      return errorJson("Phone and OTP are required.");
    }
    const check = await verifyOtpStateless(String(rawPhone), String(otp));
    if (!check.valid) {
      return errorJson(check.error || "Invalid OTP");
    }

    const { data: existing } = await sb.from("users").select("*").eq("phone", check.phone).maybeSingle();
    let userRow = existing as Record<string, unknown> | null;
    const isWorkerIntent = intentRole === "worker";

    if (!userRow) {
      const uid = crypto.randomUUID();
      const userName = String(name || "").trim() || (isWorkerIntent ? "Hunar Partner" : "Hunar Customer");
      const newUser = {
        id: uid,
        phone: check.phone,
        name: userName,
        role: isWorkerIntent ? "worker" : "customer",
        can_act_as_worker: isWorkerIntent,
        preferred_language: "en",
        dpdp_consent_at: dpdpConsent !== false ? new Date().toISOString() : null,
        is_blocked: false,
      };
      const { error: insErr } = await sb.from("users").insert(newUser);
      if (insErr) return errorJson(insErr.message, 500);

      const myRefCode = `HNR${Math.floor(1000 + Math.random() * 8999)}`;
      let walletBonus = 0;
      let referredByUserId: string | null = null;
      if (referralCode) {
        const { data: refRow } = await sb
          .from("customer_profiles")
          .select("user_id")
          .eq("referral_code", String(referralCode).trim().toUpperCase())
          .maybeSingle();
        if (refRow) {
          referredByUserId = String(refRow.user_id);
          walletBonus = 100;
          await sb.from("referrals").insert({
            id: crypto.randomUUID(),
            referrer_id: referredByUserId,
            referee_id: uid,
            reward_amount: 100,
          });
        }
      }

      await sb.from("customer_profiles").insert({
        user_id: uid,
        city: String(city || "Gurugram"),
        referral_code: myRefCode,
        referred_by: referredByUserId,
        wallet_credits: walletBonus,
      });

      const { data: created } = await sb.from("users").select("*").eq("id", uid).single();
      userRow = created as Record<string, unknown>;
    } else if (isWorkerIntent) {
      await sb
        .from("users")
        .update({ role: "worker", can_act_as_worker: true, updated_at: new Date().toISOString() })
        .eq("id", userRow.id);
      const { data: updated } = await sb.from("users").select("*").eq("id", userRow.id).single();
      userRow = updated as Record<string, unknown>;
    }

    if (userRow.is_blocked) {
      return errorJson("Account suspended. Contact Hunar support.", 403);
    }

    const dto = rowToUserDto(userRow);
    const { data: wp } = await sb.from("worker_profiles").select("user_id").eq("user_id", dto.id).maybeSingle();
    const token = signToken({ userId: dto.id, role: dto.role });
    const res = json({ ok: true, user: dto, hasWorkerProfile: Boolean(wp) });
    setAuthCookie(res, token);
    return res;
  }

  if (method === "POST" && subPath === "email-otp/request") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email || "").trim().toLowerCase();
    if (!email || !email.includes("@")) {
      return errorJson("Please enter a valid email address.");
    }
    if (!checkRateLimit(`email-otp:${email}`, 6, 5 * 60 * 1000)) {
      return errorJson("Too many OTP emails sent. Please wait 2 minutes.", 429);
    }
    try {
      await requestEmailOtpSupabase(email);
      const { data: existing } = await sb.from("users").select("id, role").eq("email", email).maybeSingle();
      return json({
        ok: true,
        email,
        isNewUser: !existing,
        message: "Verification code sent to your email via Supabase.",
      });
    } catch (err) {
      return errorJson((err as Error).message);
    }
  }

  if (method === "POST" && subPath === "email-otp/verify") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const { email: rawEmail, otp, name, phone: optionalPhone, city, dpdpConsent, referralCode, intentRole } = body;
    if (!rawEmail || !otp) {
      return errorJson("Email and verification code are required.");
    }
    const check = await verifyEmailOtpSupabase(String(rawEmail), String(otp));
    if (!check.valid) {
      return errorJson(check.error || "Invalid or expired email verification code");
    }

    const normalizedOptionalPhone =
      optionalPhone && String(optionalPhone).replace(/\D/g, "").length >= 10
        ? normalizeIndianPhone(String(optionalPhone))
        : null;

    let { data: existing } = await sb.from("users").select("*").eq("email", check.email).maybeSingle();
    if (!existing && normalizedOptionalPhone) {
      const byPhone = await sb.from("users").select("*").eq("phone", normalizedOptionalPhone).maybeSingle();
      existing = byPhone.data;
    }

    let userRow = existing as Record<string, unknown> | null;
    const isWorkerIntent = intentRole === "worker";

    if (!userRow) {
      const uid = crypto.randomUUID();
      const syntheticPhone = normalizedOptionalPhone || `em-${uid.slice(0, 12)}`;
      const userName =
        String(name || "").trim() || check.email.split("@")[0] || (isWorkerIntent ? "Hunar Partner" : "Hunar Customer");

      const { error: insErr } = await sb.from("users").insert({
        id: uid,
        phone: syntheticPhone,
        email: check.email,
        name: userName,
        role: isWorkerIntent ? "worker" : "customer",
        can_act_as_worker: isWorkerIntent,
        preferred_language: "en",
        dpdp_consent_at: dpdpConsent !== false ? new Date().toISOString() : null,
        is_blocked: false,
      });
      if (insErr) return errorJson(insErr.message, 500);

      const myRefCode = `HNR${Math.floor(1000 + Math.random() * 8999)}`;
      let walletBonus = 0;
      let referredByUserId: string | null = null;
      if (referralCode) {
        const { data: refRow } = await sb
          .from("customer_profiles")
          .select("user_id")
          .eq("referral_code", String(referralCode).trim().toUpperCase())
          .maybeSingle();
        if (refRow) {
          referredByUserId = String(refRow.user_id);
          walletBonus = 100;
          await sb.from("referrals").insert({
            id: crypto.randomUUID(),
            referrer_id: referredByUserId,
            referee_id: uid,
            reward_amount: 100,
          });
        }
      }

      await sb.from("customer_profiles").insert({
        user_id: uid,
        city: String(city || "Gurugram"),
        referral_code: myRefCode,
        referred_by: referredByUserId,
        wallet_credits: walletBonus,
      });

      const { data: created } = await sb.from("users").select("*").eq("id", uid).single();
      userRow = created as Record<string, unknown>;
    } else {
      await sb
        .from("users")
        .update({
          email: check.email,
          role: isWorkerIntent ? "worker" : existing.role,
          can_act_as_worker: isWorkerIntent ? true : existing.can_act_as_worker,
          updated_at: new Date().toISOString(),
        })
        .eq("id", userRow.id);
      const { data: updated } = await sb.from("users").select("*").eq("id", userRow.id).single();
      userRow = updated as Record<string, unknown>;
    }

    if (userRow.is_blocked) {
      return errorJson("Account suspended. Contact Hunar support.", 403);
    }

    const dto = rowToUserDto(userRow);
    const { data: wp } = await sb.from("worker_profiles").select("user_id").eq("user_id", dto.id).maybeSingle();
    const token = signToken({ userId: dto.id, role: dto.role });
    const res = json({ ok: true, user: dto, hasWorkerProfile: Boolean(wp) });
    setAuthCookie(res, token);
    return res;
  }

  if (method === "POST" && subPath === "admin/login") {
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    if (!email || !password) {
      return errorJson("Email and password are required.");
    }
    const { data: adminRow } = await sb
      .from("users")
      .select("*")
      .eq("email", email)
      .eq("role", "admin")
      .maybeSingle();

    if (!adminRow || !adminRow.password_hash) {
      return errorJson("Invalid admin credentials.", 401);
    }
    const valid = await verifyPassword(password, String(adminRow.password_hash));
    if (!valid) {
      return errorJson("Invalid admin credentials.", 401);
    }
    const dto = rowToUserDto(adminRow as Record<string, unknown>);
    const token = signToken({ userId: dto.id, role: dto.role });
    const res = json({ ok: true, user: dto });
    setAuthCookie(res, token);
    return res;
  }

  if (method === "POST" && subPath === "demo-login") {
    if (process.env.NEXT_PUBLIC_DEMO_MODE === "false") {
      return errorJson("Demo login disabled in this environment.", 403);
    }
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const { role, phone } = body;

    let query = sb.from("users").select("*");
    if (phone) {
      query = query.eq("phone", normalizeIndianPhone(String(phone)));
    } else if (role === "admin") {
      query = query.eq("role", "admin").limit(1);
    } else if (role === "worker") {
      query = query.eq("phone", "+919811001101");
    } else {
      query = query.eq("phone", "+919876543210");
    }

    const { data: rows } = await query;
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) {
      return errorJson("Demo account not seeded yet.", 404);
    }
    const dto = rowToUserDto(row as Record<string, unknown>);
    const token = signToken({ userId: dto.id, role: dto.role });
    const res = json({ ok: true, user: dto });
    setAuthCookie(res, token);
    return res;
  }

  if (method === "POST" && subPath === "switch-role") {
    const user = await getSessionUser(req);
    if (!user) return errorJson("Authentication required.", 401);

    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    const targetRole = body.role;
    if (targetRole !== "customer" && targetRole !== "worker") {
      return errorJson("Invalid target role");
    }

    await sb
      .from("users")
      .update({
        role: targetRole,
        can_act_as_worker: targetRole === "worker" ? true : user.can_act_as_worker,
        updated_at: new Date().toISOString(),
      })
      .eq("id", user.id);

    const { data: updated } = await sb.from("users").select("*").eq("id", user.id).single();
    const dto = rowToUserDto(updated as Record<string, unknown>);
    const token = signToken({ userId: dto.id, role: dto.role });
    const res = json({ ok: true, user: dto });
    setAuthCookie(res, token);
    return res;
  }

  if (method === "POST" && subPath === "logout") {
    const res = json({ ok: true });
    clearAuthCookie(res);
    return res;
  }

  return null;
}
