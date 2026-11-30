"use client";

import React, { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Briefcase,
  KeyRound,
  LogIn,
  Mail,
  Phone,
  Shield,
  Sparkles,
  User,
  UserPlus,
} from "lucide-react";
import { useApp } from "@/lib/app-context";

function AuthPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const initialRole = searchParams.get("role") === "worker" ? "worker" : "customer";
  const initialMode = searchParams.get("mode") === "create" ? "create" : "signin";

  const { refreshMe, pushToast } = useApp();
  const [role, setRole] = useState<"customer" | "worker">(initialRole);
  const [workerAction, setWorkerAction] = useState<"signin" | "create">(initialMode);
  const [channel, setChannel] = useState<"email" | "phone">("phone");
  const [phone, setPhone] = useState(initialRole === "worker" ? "9988776655" : "9876543210");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [referralCode, setReferralCode] = useState("");
  const [otp, setOtp] = useState("123456");
  const [otpSent, setOtpSent] = useState(false);
  const [consent, setConsent] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const r = searchParams.get("role");
    const m = searchParams.get("mode");
    if (r === "worker" || r === "customer") {
      setRole(r);
      setPhone(r === "worker" && m !== "create" ? "9988776655" : "9876543210");
    }
    if (m === "create" || m === "signin") {
      setWorkerAction(m);
      if (m === "create") setPhone("");
    }
  }, [searchParams]);

  const handleRequestOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const endpoint = channel === "email" ? "/api/auth/email-otp/request" : "/api/auth/otp/request";
      const payload = channel === "email" ? { email } : { phone };
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to send OTP");
      setOtpSent(true);
      if (channel === "phone") {
        setOtp("123456");
        pushToast({
          title: "OTP Sent",
          body: `Demo OTP is ${data.devOtpHint || "123456"}`,
          tone: "success",
        });
      } else {
        setOtp("");
        pushToast({
          title: "Real Email OTP Sent!",
          body: `Check ${email} inbox (and spam) for your 6-digit code.`,
          tone: "success",
        });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleVerifyOtp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consent) {
      setError("Please consent to location & KYC data processing to continue.");
      return;
    }
    setError("");
    setLoading(true);
    try {
      const endpoint = channel === "email" ? "/api/auth/email-otp/verify" : "/api/auth/otp/verify";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ phone, otp, name, email, role, consent, referralCode }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "OTP verification failed");
      await refreshMe();
      pushToast({ title: `Welcome, ${data.user.name}!`, tone: "success" });

      if (data.user.role === "worker") {
        if (workerAction === "create" && !data.hasWorkerId) {
          router.push("/worker/onboarding");
        } else if (data.hasWorkerId) {
          // Partner ID already created -> log directly into Rapido/Blinkit-style Worker dashboard
          router.push("/worker");
        } else {
          router.push("/worker/onboarding");
        }
      } else {
        // Customer -> land on Customer Home showing booked technician jobs + services
        router.push("/");
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  const handleDemoLogin = async (persona: "customer" | "worker" | "admin") => {
    setLoading(true);
    try {
      const res = await fetch("/api/auth/demo-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ persona }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      await refreshMe();
      pushToast({ title: `Signed in as ${data.user.name}`, tone: "success" });
      router.push(persona === "admin" ? "/admin" : persona === "worker" ? "/worker" : "/");
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="max-w-md mx-auto px-4 py-8">
      <div className="bg-white rounded-3xl border border-slate-200 shadow-sm p-6 space-y-5">
        <div className="text-center">
          <h1 className="text-2xl font-extrabold text-gray-900">
            {role === "worker" ? "Hunar Partner / Captain Login" : "Customer Login"}
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            {role === "worker"
              ? "Sign in with your Partner ID or create a new Worker ID to start earning."
              : "Sign in to view your booked technicians, track live & book services."}
          </p>
        </div>

        {/* Role Selector: Customer Login vs Worker Login */}
        <div className="grid grid-cols-2 gap-2 bg-slate-100 p-1 rounded-2xl">
          <button
            type="button"
            onClick={() => {
              setRole("customer");
              setOtpSent(false);
              setError("");
            }}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              role === "customer" ? "bg-gray-900 text-white shadow-sm" : "text-slate-600"
            }`}
          >
            <User className="w-4 h-4" /> Customer Login
          </button>
          <button
            type="button"
            onClick={() => {
              setRole("worker");
              setOtpSent(false);
              setError("");
            }}
            className={`py-2.5 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition ${
              role === "worker" ? "bg-amber-400 text-gray-900 shadow-sm" : "text-slate-600"
            }`}
          >
            <Briefcase className="w-4 h-4" /> Worker Login
          </button>
        </div>

        {/* Worker ID Option: Direct Sign In vs Create New Worker ID */}
        {role === "worker" && (
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                setWorkerAction("signin");
                setPhone("9988776655");
                setOtpSent(false);
              }}
              className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                workerAction === "signin"
                  ? "border-gray-900 bg-gray-100 text-gray-900"
                  : "border-slate-200 text-slate-600"
              }`}
            >
              <LogIn className="w-3.5 h-3.5" /> Existing Partner ID
            </button>
            <button
              type="button"
              onClick={() => {
                setWorkerAction("create");
                setPhone("");
                setOtpSent(false);
              }}
              className={`p-2.5 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
                workerAction === "create"
                  ? "border-gray-900 bg-amber-50 text-gray-900"
                  : "border-slate-200 text-slate-600"
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" /> Create Worker ID
            </button>
          </div>
        )}

        {/* OTP Channel Switcher */}
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => {
              setChannel("phone");
              setOtpSent(false);
              setError("");
            }}
            className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
              channel === "phone"
                ? "bg-amber-400 text-gray-900 border-amber-400"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Phone className="w-3.5 h-3.5" /> Phone OTP (Demo)
          </button>
          <button
            type="button"
            onClick={() => {
              setChannel("email");
              setOtpSent(false);
              setError("");
            }}
            className={`py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 ${
              channel === "email"
                ? "bg-amber-400 text-gray-900 border-amber-400"
                : "border-slate-200 text-slate-600 hover:bg-slate-50"
            }`}
          >
            <Mail className="w-3.5 h-3.5" /> Email OTP (Free Real)
          </button>
        </div>

        {error && (
          <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs p-3 font-medium">
            {error}
          </div>
        )}

        {!otpSent ? (
          <form onSubmit={handleRequestOtp} className="space-y-4">
            {channel === "email" ? (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Email Address (Real OTP)</label>
                  <div className="relative mt-1">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-gray-900 focus:outline-none"
                      placeholder="you@gmail.com"
                    />
                  </div>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Mobile Number (optional)</label>
                  <input
                    type="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                    placeholder="9876543210"
                  />
                </div>
              </>
            ) : (
              <>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Mobile Number (+91)</label>
                  <div className="relative mt-1">
                    <Phone className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="tel"
                      required
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-sm focus:ring-2 focus:ring-gray-900 focus:outline-none"
                      placeholder={role === "worker" ? "Enter partner mobile number" : "9876543210"}
                    />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Works on any mobile number with demo OTP <strong className="font-mono">123456</strong>
                  </p>
                </div>
                <div>
                  <label className="text-xs font-semibold text-slate-700">Email (optional)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="mt-1 w-full px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm"
                    placeholder="you@example.com"
                  />
                </div>
              </>
            )}

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-xs font-semibold text-slate-700">
                  {role === "worker" && workerAction === "create" ? "Partner Name *" : "Full Name (new users)"}
                </label>
                <input
                  type="text"
                  required={role === "worker" && workerAction === "create"}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
                  placeholder={role === "worker" ? "Ramesh Kumar" : "Aarav Mehta"}
                />
              </div>
              <div>
                <label className="text-xs font-semibold text-slate-700">Referral Code</label>
                <input
                  type="text"
                  value={referralCode}
                  onChange={(e) => setReferralCode(e.target.value)}
                  className="mt-1 w-full px-3 py-2 rounded-xl border border-slate-300 text-xs uppercase"
                  placeholder="HUNAR100"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3.5 rounded-2xl bg-gray-900 hover:bg-gray-800 text-white font-bold text-sm shadow"
            >
              {loading
                ? "Sending OTP..."
                : role === "worker" && workerAction === "create"
                ? "Continue to Create Worker ID →"
                : channel === "email"
                ? "Send Real Email OTP"
                : "Send Phone OTP"}
            </button>
          </form>
        ) : (
          <form onSubmit={handleVerifyOtp} className="space-y-4">
            <div className="rounded-xl bg-gray-100 border border-gray-200 p-3 text-xs text-gray-900">
              {channel === "email" ? (
                <span>
                  We sent a 6-digit OTP to <strong>{email}</strong>. Check your inbox (and spam folder).
                </span>
              ) : (
                <span>
                  Demo OTP for <strong>{phone}</strong>: <strong className="font-mono text-sm">123456</strong> (works on any number)
                </span>
              )}
            </div>

            <div>
              <label className="text-xs font-semibold text-slate-700">Enter 6-Digit OTP</label>
              <div className="relative mt-1">
                <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={otp}
                  onChange={(e) => setOtp(e.target.value)}
                  className="w-full pl-10 pr-4 py-3 rounded-xl border border-slate-300 text-center font-mono text-lg tracking-widest"
                />
              </div>
            </div>

            <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
                className="mt-0.5 rounded text-gray-900"
              />
              <span>
                I consent to Hunar processing my phone & location data under Indian DPDP norms (
                <Link href="/legal" className="underline text-gray-900">
                  Privacy Policy
                </Link>
                ).
              </span>
            </label>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setOtpSent(false)}
                className="px-4 py-3 rounded-2xl border border-slate-300 text-xs font-semibold text-slate-700"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={loading}
                className="flex-1 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold text-sm shadow"
              >
                {loading ? "Verifying..." : "Verify & Enter App →"}
              </button>
            </div>
          </form>
        )}

        {/* Instant 1-Click Demo Logins */}
        <div className="pt-4 border-t border-slate-200 space-y-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
            Quick 1-Click Demo Logins
          </div>
          <div className="grid grid-cols-1 gap-2">
            <button
              type="button"
              onClick={() => handleDemoLogin("customer")}
              className="w-full py-2.5 px-3 rounded-xl bg-gray-100 hover:bg-gray-200 text-gray-900 text-xs font-semibold text-left flex items-center justify-between"
            >
              <span>Customer: Aarav Mehta (+91 9876543210)</span>
              <span>Login →</span>
            </button>
            <button
              type="button"
              onClick={() => handleDemoLogin("worker")}
              className="w-full py-2.5 px-3 rounded-xl bg-amber-50 hover:bg-amber-100 text-gray-900 text-xs font-semibold text-left flex items-center justify-between"
            >
              <span>Captain / Worker: Ramesh Kumar (+91 9988776655)</span>
              <span>ON Duty →</span>
            </button>
            <button
              type="button"
              onClick={() => handleDemoLogin("admin")}
              className="w-full py-2.5 px-3 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-semibold text-left flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-1">
                <Shield className="w-3.5 h-3.5" /> Admin Panel (admin@hunar.in)
              </span>
              <span>Login →</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function AuthPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading login...</div>}>
      <AuthPageInner />
    </Suspense>
  );
}
