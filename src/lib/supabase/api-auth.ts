import jwt from "jsonwebtoken";
import bcrypt from "bcryptjs";
import { createClient } from "@supabase/supabase-js";
import type { NextRequest, NextResponse } from "next/server";
import { getSupabaseAdmin, isSupabaseConfigured } from "./server";
import type { UserDTO, UserRole } from "../types";

const JWT_SECRET = process.env.JWT_SECRET || "dev-hunar-local-secret-change-me-in-prod";
export const AUTH_COOKIE = "hunar_token";

const rateLimitStore = new Map<string, { count: number; resetAt: number }>();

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
  return `${phone.slice(0, 4)}****${phone.slice(-3)}`;
}

export function signToken(payload: { userId: string; role: UserRole }): string {
  return jwt.sign(payload, JWT_SECRET, { expiresIn: "14d" });
}

export function verifyToken(token: string): { userId: string; role: UserRole } | null {
  try {
    return jwt.verify(token, JWT_SECRET) as { userId: string; role: UserRole };
  } catch {
    return null;
  }
}

export function setAuthCookie(res: NextResponse, token: string): void {
  res.cookies.set(AUTH_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 14 * 24 * 60 * 60,
    path: "/",
  });
}

export function clearAuthCookie(res: NextResponse): void {
  res.cookies.set(AUTH_COOKIE, "", {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 0,
    path: "/",
  });
}

export async function hashPassword(plain: string): Promise<string> {
  return bcrypt.hash(plain, 10);
}

export async function verifyPassword(plain: string, hash: string): Promise<boolean> {
  return bcrypt.compare(plain, hash);
}

export async function requestOtpStateless(
  rawPhone: string
): Promise<{ phone: string; devOtp?: string; provider: "supabase" | "demo" }> {
  const phone = normalizeIndianPhone(rawPhone);
  if (process.env.SUPABASE_PHONE_AUTH === "true" && isSupabaseConfigured()) {
    const sb = getSupabaseAdmin()!;
    const { error } = await sb.auth.signInWithOtp({ phone });
    if (error) throw new Error(error.message);
    return { phone, provider: "supabase" };
  }
  return { phone, devOtp: "123456", provider: "demo" };
}

export async function verifyOtpStateless(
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

  // In demo/sandbox mode across stateless Vercel lambdas, 123456 always verifies
  if (otpInput.trim() !== "123456") {
    return { valid: false, phone, error: "Invalid OTP. Use demo OTP 123456." };
  }
  return { valid: true, phone };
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
    throw new Error("Supabase is not configured in environment variables.");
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
    return { valid: false, email, error: "Supabase is not configured in environment variables." };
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

export function rowToUserDto(row: Record<string, unknown>): UserDTO {
  return {
    id: String(row.id),
    phone: String(row.phone),
    email: row.email ? String(row.email) : null,
    name: String(row.name),
    role: row.role as UserRole,
    can_act_as_worker: Boolean(row.can_act_as_worker),
    preferred_language: String(row.preferred_language || "en"),
    avatar_url: row.avatar_url ? String(row.avatar_url) : null,
    is_blocked: Boolean(row.is_blocked),
  };
}

export async function getSessionUser(req: NextRequest): Promise<UserDTO | null> {
  const cookieToken = req.cookies.get(AUTH_COOKIE)?.value;
  const authHeader = req.headers.get("authorization");
  const bearer = authHeader?.startsWith("Bearer ") ? authHeader.slice(7) : undefined;
  const token = cookieToken || bearer;
  if (!token) return null;

  const decoded = verifyToken(token);
  if (!decoded) return null;

  const sb = getSupabaseAdmin();
  if (!sb) return null;

  const { data: row, error } = await sb
    .from("users")
    .select("id, phone, email, name, role, can_act_as_worker, preferred_language, avatar_url, is_blocked")
    .eq("id", decoded.userId)
    .maybeSingle();

  if (error || !row || row.is_blocked) return null;
  return rowToUserDto(row as Record<string, unknown>);
}
