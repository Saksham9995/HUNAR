import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createClient } from "@supabase/supabase-js";
import type { Request, Response, NextFunction } from "express";
import { getDb } from "./db";
import { getSupabaseAdmin, isSupabaseConfigured } from "../lib/supabase/server";
import type { UserDTO, UserRole } from "../lib/types";

const JWT_SECRET = process.env.JWT_SECRET || "dev-hunar-local-secret-change-me-in-prod";
export const AUTH_COOKIE = "hunar_token";

interface OtpEntry {
  otp: string;
  expiresAt: number;
  attempts: number;
}

const otpStore = new Map<string, OtpEntry>();
const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

/**
 * Simple in-memory rate limiter for OTP & booking endpoints.
 */
export function checkRateLimit(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = rateLimitStore.get(key);
  if (!entry || entry.resetAt < now) {
    rateLimitStore.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) return false;
  entry.count += 1;
  return true;
}

export function normalizeIndianPhone(phone: string): string {
  const digits = phone.replace(/\D/g, "");
  if (digits.length === 10) return `+91${digits}`;
  if (digits.length === 12 && digits.startsWith("91")) return `+${digits}`;
  if (phone.startsWith("+") && digits.length >= 10) return `+${digits}`;
  return phone.trim();
}

export function maskPhone(phone: string): string {
  if (!phone || phone.length < 6) return "******";
  return `${phone.slice(0, 5)}XXXX${phone.slice(-2)}`;
}

/**
 * Generates and stores a 6-digit OTP.
 * In local/dev mode, "123456" is always accepted as a universal demo OTP
 * alongside the generated code logged to console.
 */
export function issuePhoneOtp(rawPhone: string): { phone: string; devOtp: string } {
  const phone = normalizeIndianPhone(rawPhone);
  const code = process.env.NODE_ENV === "production"
    ? String(Math.floor(100000 + Math.random() * 900000))
    : "123456";

  otpStore.set(phone, {
    otp: code,
    expiresAt: Date.now() + 5 * 60 * 1000,
    attempts: 0,
  });

  // Placeholder SMS hook
  console.log(`[SMS_OTP_PLACEHOLDER] Sending OTP ${code} to ${phone}`);
  return { phone, devOtp: code };
}

export function verifyPhoneOtp(rawPhone: string, otpInput: string): { valid: boolean; phone: string; error?: string } {
  const phone = normalizeIndianPhone(rawPhone);
  const cleanOtp = otpInput.trim();

  // In non-production mode, allow demo OTP 123456 even if server restarted
  if (process.env.NODE_ENV !== "production" && cleanOtp === "123456") {
    otpStore.delete(phone);
    return { valid: true, phone };
  }

  const record = otpStore.get(phone);
  if (!record) {
    return { valid: false, phone, error: "OTP expired or not requested. Please request a new OTP." };
  }
  if (Date.now() > record.expiresAt) {
    otpStore.delete(phone);
    return { valid: false, phone, error: "OTP expired. Please request a new one." };
  }
  if (record.attempts >= 5) {
    return { valid: false, phone, error: "Too many wrong attempts. Request a new OTP." };
  }
  if (record.otp !== cleanOtp) {
    record.attempts += 1;
    return { valid: false, phone, error: "Invalid OTP code." };
  }
  otpStore.delete(phone);
  return { valid: true, phone };
}

export async function requestOtpAuto(rawPhone: string): Promise<{ phone: string; devOtp?: string; provider: "supabase" | "demo" }> {
  const phone = normalizeIndianPhone(rawPhone);
  if (process.env.SUPABASE_PHONE_AUTH === "true" && isSupabaseConfigured()) {
    const sb = getSupabaseAdmin()!;
    const { error } = await sb.auth.signInWithOtp({ phone });
    if (error) throw new Error(error.message);
    return { phone, provider: "supabase" };
  }
  const { devOtp } = issuePhoneOtp(phone);
  return { phone, devOtp, provider: "demo" };
}

export async function verifyOtpAuto(
  rawPhone: string,
  otpInput: string
): Promise<{ valid: boolean; phone: string; error?: string }> {
  const phone = normalizeIndianPhone(rawPhone);
  if (process.env.SUPABASE_PHONE_AUTH === "true" && isSupabaseConfigured()) {
    const sb = getSupabaseAdmin()!;
    const { error } = await sb.auth.verifyOtp({ phone, token: otpInput.trim(), type: "sms" });
    if (error) return { valid: false, phone, error: error.message };
    return { valid: true, phone };
  }
  return verifyPhoneOtp(phone, otpInput);
}

function getSupabaseAnonAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL;
  const pubKey =
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ||
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !pubKey) return null;
  return createClient(url, pubKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

export async function requestEmailOtpSupabase(rawEmail: string): Promise<{ email: string }> {
  const email = rawEmail.trim().toLowerCase();
  const sb = getSupabaseAnonAuthClient();
  if (!sb) {
    throw new Error("Supabase is not configured in .env.local.");
  }
  const { error } = await sb.auth.signInWithOtp({
    email,
    options: { shouldCreateUser: true },
  });
  if (error) throw new Error(error.message);
  return { email };
}

export async function verifyEmailOtpSupabase(
  rawEmail: string,
  otpInput: string
): Promise<{ valid: boolean; email: string; error?: string }> {
  const email = rawEmail.trim().toLowerCase();
  const sb = getSupabaseAnonAuthClient();
  if (!sb) {
    return { valid: false, email, error: "Supabase is not configured in .env.local." };
  }
  const { error } = await sb.auth.verifyOtp({
    email,
    token: otpInput.trim(),
    type: "email",
  });
  if (error) {
    return { valid: false, email, error: error.message };
  }
  return { valid: true, email };
}

export function signAuthToken(user: { id: string; role: UserRole }): string {
  return jwt.sign({ sub: user.id, role: user.role }, JWT_SECRET, { expiresIn: "14d" });
}

export function parseCookieHeader(cookieHeader?: string): Record<string, string> {
  const result: Record<string, string> = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = decodeURIComponent(part.slice(idx + 1).trim());
    result[k] = v;
  }
  return result;
}

export function getUserFromRequest(req: Request): UserDTO | null {
  const cookies = parseCookieHeader(req.headers.cookie);
  const bearer = req.headers.authorization?.startsWith("Bearer ")
    ? req.headers.authorization.slice(7)
    : undefined;
  const token = bearer || cookies[AUTH_COOKIE];
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, JWT_SECRET) as { sub: string; role: UserRole };
    const db = getDb();
    const row = db
      .prepare(
        `SELECT id, phone, email, name, role, can_act_as_worker, preferred_language, avatar_url, is_blocked
         FROM users WHERE id = ?`
      )
      .get(decoded.sub) as Record<string, unknown> | undefined;
    if (!row || Number(row.is_blocked) === 1) return null;
    return {
      id: String(row.id),
      phone: String(row.phone),
      email: row.email ? String(row.email) : null,
      name: String(row.name),
      role: row.role as UserRole,
      can_act_as_worker: Number(row.can_act_as_worker) === 1,
      preferred_language: String(row.preferred_language || "en"),
      avatar_url: row.avatar_url ? String(row.avatar_url) : null,
      is_blocked: Number(row.is_blocked) === 1,
    };
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  user?: UserDTO;
}

export function requireAuth(roles?: UserRole[]) {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const user = getUserFromRequest(req);
    if (!user) {
      res.status(401).json({ error: "Authentication required" });
      return;
    }
    if (roles && !roles.includes(user.role)) {
      res.status(403).json({ error: "Access denied for your role" });
      return;
    }
    req.user = user;
    next();
  };
}

export function hashPassword(plain: string): string {
  return bcrypt.hashSync(plain, 10);
}

export function verifyPassword(plain: string, hash: string): boolean {
  return bcrypt.compareSync(plain, hash);
}
