"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  Award,
  BadgeCheck,
  CheckCircle2,
  Flame,
  IndianRupee,
  MapPin,
  Navigation,
  Power,
  ShieldCheck,
  Sparkles,
  Star,
  TrendingUp,
  Volume2,
  Wallet,
} from "lucide-react";
import { useApp } from "@/lib/app-context";
import { useI18n } from "@/lib/i18n";
import { playJobAlertChime, speakGuidance } from "@/lib/audio-prompts";
import { buildExternalDirectionsUrl } from "@/lib/map-provider";

interface JobOffer {
  bookingId: string;
  bookingCode: string;
  categoryName: string;
  subServiceName: string;
  addressSnapshot: string;
  landmark?: string;
  distanceKm: number;
  etaMinutes: number;
  visitCharge: number;
  estimatedMin: number;
  estimatedMax: number;
  problemDescription: string;
  photos: string[];
  expiresInSeconds: number;
}

export default function WorkerDashboardPage() {
  const { user, loadingUser, socket, demoMode, pushToast } = useApp();
  const { t, locale } = useI18n();

  const [data, setData] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);
  const [incomingOffer, setIncomingOffer] = useState<JobOffer | null>(null);
  const [countdown, setCountdown] = useState(35);
  const [otpInput, setOtpInput] = useState("");
  const [quoteWork, setQuoteWork] = useState("");
  const [quoteMat, setQuoteMat] = useState("");
  const [quoteReason, setQuoteReason] = useState("");
  const [showQuoteForm, setShowQuoteForm] = useState(false);

  const loadDashboard = useCallback(async () => {
    try {
      const res = await fetch("/api/worker/dashboard", { credentials: "include" });
      if (res.ok) {
        const d = await res.json();
        setData(d);
        if (d.pendingOffer && !incomingOffer) {
          setIncomingOffer(d.pendingOffer);
          setCountdown(d.pendingOffer.expiresInSeconds || 35);
          playJobAlertChime();
        }
      }
    } finally {
      setLoading(false);
    }
  }, [incomingOffer]);

  useEffect(() => {
    if (!loadingUser && user) {
      loadDashboard();
    } else if (!loadingUser) {
      setLoading(false);
    }
  }, [user, loadingUser, loadDashboard]);

  // Listen for live incoming job offers
  useEffect(() => {
    if (!socket || !user) return;
    const onOffer = (offer: JobOffer) => {
      setIncomingOffer(offer);
      setCountdown(offer.expiresInSeconds || 35);
      playJobAlertChime();
      speakGuidance(`नया काम आया है! ${offer.categoryName}, ${offer.distanceKm} किलोमीटर दूर।`, "hi-IN");
    };
    const onAutoOff = () => {
      pushToast({ title: "Duty turned OFF due to inactivity", tone: "info" });
      loadDashboard();
    };
    const onWalletUpdated = (ev: { credited: number; bonusCredited?: number }) => {
      pushToast({
        title: `💰 ₹${ev.credited} Added to Wallet!`,
        body: ev.bonusCredited ? `Includes ₹${ev.bonusCredited} milestone bonus!` : "Customer payment settled.",
        tone: "success",
      });
      loadDashboard();
    };
    socket.on("worker:job_offer", onOffer);
    socket.on("worker:duty_auto_off", onAutoOff);
    socket.on("worker:wallet_updated", onWalletUpdated);
    return () => {
      socket.off("worker:job_offer", onOffer);
      socket.off("worker:duty_auto_off", onAutoOff);
      socket.off("worker:wallet_updated", onWalletUpdated);
    };
  }, [socket, user, loadDashboard, pushToast]);

  // Serverless polling fallback (Vercel) when Socket.IO is unavailable
  useEffect(() => {
    if (!user || socket?.connected) return;
    const id = setInterval(() => {
      loadDashboard();
    }, 3500);
    return () => clearInterval(id);
  }, [user, socket, loadDashboard]);

  // Countdown timer for popup
  useEffect(() => {
    if (!incomingOffer) return;
    if (countdown <= 0) {
      setIncomingOffer(null);
      return;
    }
    const id = setTimeout(() => setCountdown((c) => c - 1), 1000);
    return () => clearTimeout(id);
  }, [incomingOffer, countdown]);

  // Send GPS heartbeat every 12 seconds when ON DUTY or on active job
  const profile = data?.profile as Record<string, unknown> | undefined;
  const activeBooking = data?.activeBooking as Record<string, unknown> | undefined;
  const isOnDuty = Boolean(profile?.is_on_duty);

  useEffect(() => {
    if (!socket || !user || (!isOnDuty && !activeBooking)) return;
    const sendLoc = () => {
      if ("geolocation" in navigator) {
        navigator.geolocation.getCurrentPosition(
          (pos) => {
            socket.emit("worker:location", {
              workerId: user.id,
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              bookingId: activeBooking?.id ? String(activeBooking.id) : undefined,
            });
          },
          () => {
            // Fallback heartbeat using stored base coords
            socket.emit("worker:location", {
              workerId: user.id,
              lat: Number(profile?.current_lat || 28.4946),
              lng: Number(profile?.current_lng || 77.0888),
              bookingId: activeBooking?.id ? String(activeBooking.id) : undefined,
            });
          }
        );
      }
    };
    sendLoc();
    const timer = setInterval(sendLoc, 12_000);
    return () => clearInterval(timer);
  }, [socket, user, isOnDuty, activeBooking, profile?.current_lat, profile?.current_lng]);

  if (!loadingUser && !user) {
    return (
      <div className="max-w-md mx-auto px-4 py-12 text-center">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 space-y-4">
          <h1 className="text-xl font-extrabold text-slate-900">Hunar Partner App</h1>
          <p className="text-sm text-slate-600">Sign in as a technician or onboard in 2 minutes.</p>
          <div className="flex flex-col gap-2">
            <Link href="/auth" className="rounded-2xl bg-amber-400 text-gray-900 font-bold py-3.5 text-sm">
              Partner Login / Quick Demo
            </Link>
            <Link href="/worker/onboarding" className="rounded-2xl border border-slate-300 font-semibold py-3 text-sm">
              New Worker Registration
            </Link>
          </div>
        </div>
      </div>
    );
  }

  if (loading || !data) {
    return <div className="max-w-3xl mx-auto p-6"><div className="h-56 bg-slate-200 rounded-3xl animate-pulse" /></div>;
  }

  const stats = data.stats as {
    today: { today_earn: number; today_jobs: number };
    week: { week_earn: number; week_jobs: number };
  };
  const wallet = data.wallet as { pending_payout: number } | undefined;
  const recentJobs = (data.recentJobs || []) as Array<Record<string, unknown>>;
  const verStatus = String(profile?.verification_status || "draft");
  const partnerIdCode = `HNR-CAP-${String(user?.id || "0000").slice(0, 6).toUpperCase()}`;
  const dailyTarget = 3;
  const dailyProgressPct = Math.min(100, Math.round((stats.today.today_jobs / dailyTarget) * 100));
  const weeklyProgressPct = Math.min(100, Math.round((stats.week.week_jobs / 10) * 100));

  const handleDemoApproveSelf = async () => {
    const res = await fetch("/api/worker/demo-approve", { method: "POST", credentials: "include" });
    if (res.ok) {
      pushToast({ title: "Demo Verification Approved!", body: "You can now tap ON DUTY!", tone: "success" });
      loadDashboard();
    }
  };

  const handleSimulateIncomingJob = async () => {
    const res = await fetch("/api/worker/demo-offer", { method: "POST", credentials: "include" });
    const d = await res.json();
    if (!res.ok) {
      pushToast({ title: d.error || "Unable to simulate offer", tone: "error" });
      return;
    }
    if (d.offer) {
      setIncomingOffer(d.offer);
      setCountdown(d.offer.expiresInSeconds || 35);
      playJobAlertChime();
      speakGuidance(`नया काम आया है! ${d.offer.categoryName}, ${d.offer.distanceKm} किलोमीटर दूर।`, "hi-IN");
    }
  };

  const handleToggleDuty = async () => {
    const next = !isOnDuty;
    const res = await fetch("/api/worker/duty", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ isOnDuty: next }),
    });
    const d = await res.json();
    if (!res.ok) {
      pushToast({ title: d.error || "Cannot toggle duty", tone: "error" });
      return;
    }
    speakGuidance(next ? "आपकी ड्यूटी चालू हो गई है।" : "आपकी ड्यूटी बंद कर दी गई है।", "hi-IN");
    pushToast({ title: next ? "You are ON DUTY!" : "You are OFF DUTY", tone: next ? "success" : "info" });
    loadDashboard();
  };

  const handleOfferResponse = async (accepted: boolean) => {
    if (!incomingOffer) return;
    await fetch("/api/worker/offer/respond", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ bookingId: incomingOffer.bookingId, accepted }),
    });
    setIncomingOffer(null);
    loadDashboard();
  };

  const handleUpdateJobStatus = async (nextStatus: string) => {
    if (!activeBooking) return;
    const res = await fetch(`/api/bookings/${activeBooking.id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ status: nextStatus, otp: otpInput }),
    });
    const d = await res.json();
    if (!res.ok) {
      pushToast({ title: d.error || "Update failed", tone: "error" });
      return;
    }
    pushToast({ title: `Job updated: ${nextStatus.replaceAll("_", " ")}`, tone: "success" });
    setOtpInput("");
    loadDashboard();
  };

  const handleSendQuote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeBooking) return;
    const res = await fetch(`/api/bookings/${activeBooking.id}/quotes`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        workCharge: Number(quoteWork) || 0,
        materialsCharge: Number(quoteMat) || 0,
        reason: quoteReason || "Additional repair work",
      }),
    });
    if (res.ok) {
      pushToast({ title: "Quote sent to customer for approval", tone: "success" });
      setShowQuoteForm(false);
      setQuoteWork("");
      setQuoteMat("");
      setQuoteReason("");
    }
  };

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      {/* Top Worker Sub-Nav */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex gap-2">
          <Link href="/worker" className="px-3.5 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold">
            Dashboard
          </Link>
          <Link href="/worker/earnings" className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold">
            {t("worker.earnings")}
          </Link>
          <Link href="/worker/profile" className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold">
            {t("worker.profile")}
          </Link>
        </div>
        <button
          type="button"
          onClick={() =>
            speakGuidance(
              locale === "hi"
                ? "ड्यूटी चालू करने के लिए बड़ा हरा बटन दबाएं।"
                : "Tap the big duty button to start receiving nearby jobs.",
              locale === "hi" ? "hi-IN" : "en-IN"
            )
          }
          className="p-2 rounded-full bg-gray-100 text-gray-900 border border-gray-200"
          title="Voice Help"
        >
          <Volume2 className="w-4 h-4" />
        </button>
      </div>

      {/* Captain ID Card Header (Rapido / Blinkit Partner Style) */}
      <div className="rounded-3xl bg-gray-900 text-white p-5 flex flex-wrap items-center justify-between gap-3 shadow-md">
        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-amber-400 text-gray-900 font-extrabold text-xl flex items-center justify-center">
            {user?.name?.charAt(0) || "H"}
          </div>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-extrabold text-base">{user?.name}</span>
              {verStatus === "approved" && (
                <span className="inline-flex items-center gap-1 text-[10px] font-bold bg-green-600 text-white px-2 py-0.5 rounded-full">
                  <BadgeCheck className="w-3 h-3" /> VERIFIED
                </span>
              )}
            </div>
            <div className="text-xs text-gray-300 font-mono mt-0.5">
              ID: {partnerIdCode} • {String(profile?.area_name || "Gurugram")} • ★{Number(profile?.rating_avg || 5)}
            </div>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`px-3 py-1 rounded-full text-xs font-extrabold ${
              isOnDuty ? "bg-green-600 text-white" : "bg-white/15 text-gray-200"
            }`}
          >
            {isOnDuty ? "● ONLINE" : "○ OFFLINE"}
          </span>
        </div>
      </div>

      {/* Verification Banner if not approved */}
      {verStatus !== "approved" && (
        <div className="rounded-3xl bg-amber-50 border border-amber-300 p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <div className="font-bold text-amber-950 flex items-center gap-1.5">
              <ShieldCheck className="w-5 h-5 text-amber-700" />
              Verification Status: {verStatus.toUpperCase()}
            </div>
            <p className="text-xs text-amber-800 mt-1">
              {verStatus === "pending"
                ? "Your Aadhaar & selfie are under admin review. Approve in /admin or use Demo Quick-Approve."
                : "Complete your KYC & skill profile to create your Worker ID and go ON DUTY."}
            </p>
          </div>
          <div className="flex flex-wrap gap-2 shrink-0">
            {demoMode && verStatus === "pending" && (
              <button
                type="button"
                onClick={handleDemoApproveSelf}
                className="rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-900 text-xs font-extrabold px-3.5 py-2.5 inline-flex items-center gap-1"
              >
                <Sparkles className="w-3.5 h-3.5" /> Demo Approve Now
              </button>
            )}
            <Link href="/worker/onboarding" className="rounded-xl bg-gray-900 text-white text-xs font-bold px-4 py-2.5">
              {verStatus === "draft" ? "Create Worker ID" : "Edit Profile"}
            </Link>
          </div>
        </div>
      )}

      {/* BIG RAPIDO-STYLE ON DUTY / OFF DUTY TOGGLE */}
      <button
        type="button"
        onClick={handleToggleDuty}
        className={`w-full rounded-3xl p-6 shadow-lg transition-all flex items-center justify-between text-left border-2 ${
          isOnDuty
            ? "bg-gradient-to-r from-green-600 to-green-700 text-white border-green-500"
            : "bg-white text-slate-900 border-slate-300 hover:border-gray-900"
        }`}
      >
        <div>
          <div className="text-xs font-bold uppercase tracking-wider opacity-90 flex items-center gap-2">
            {isOnDuty ? (
              <>
                <span className="w-2.5 h-2.5 rounded-full bg-amber-300 animate-ping inline-block" />
                Searching for nearby jobs around {String(profile?.area_name || "you")}...
              </>
            ) : (
              "○ Offline • Tap to Start Earning"
            )}
          </div>
          <div className="text-2xl sm:text-3xl font-extrabold mt-1">
            {isOnDuty ? t("worker.onDuty") : t("worker.offDuty")}
          </div>
          <div className={`text-xs sm:text-sm mt-1 ${isOnDuty ? "text-green-50" : "text-slate-500"}`}>
            {isOnDuty ? t("worker.dutyHintOn") : t("worker.dutyHintOff")}
          </div>
        </div>
        <div
          className={`w-16 h-16 rounded-2xl flex items-center justify-center shrink-0 ${
            isOnDuty ? "bg-white text-green-600" : "bg-amber-400 text-gray-900"
          }`}
        >
          <Power className="w-8 h-8" />
        </div>
      </button>

      {/* Demo Mode: Trigger an incoming job popup on demand */}
      {isOnDuty && demoMode && !activeBooking && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-gray-900">
            <div className="font-bold flex items-center gap-1.5">
              <Sparkles className="w-4 h-4 text-amber-600" /> No live customer booking right now?
            </div>
            <div className="text-slate-600 mt-0.5">
              Preview the Rapido-style incoming order popup & accept a test job immediately.
            </div>
          </div>
          <button
            type="button"
            onClick={handleSimulateIncomingJob}
            className="rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold text-xs px-4 py-2.5 shrink-0 shadow-sm"
          >
            ⚡ Simulate Incoming Job
          </button>
        </div>
      )}

      {/* Active Job Card */}
      {activeBooking && (
        <div className="bg-white rounded-3xl border-2 border-gray-900 p-5 shadow-md space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold uppercase px-3 py-1 rounded-full bg-amber-100 text-gray-900">
              Active Job • {String(activeBooking.status).replaceAll("_", " ")}
            </span>
            <span className="font-mono text-xs font-bold text-slate-600">{String(activeBooking.booking_code)}</span>
          </div>

          <div>
            <h2 className="text-lg font-extrabold text-slate-900">
              {String(activeBooking.category_name)} — {String(activeBooking.sub_service_name)}
            </h2>
            <p className="text-xs text-slate-600 mt-1 flex items-center gap-1">
              <MapPin className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              {String(activeBooking.address_snapshot)} ({String(activeBooking.customer_name)})
            </p>
            <p className="text-xs text-slate-500 mt-1">Issue: {String(activeBooking.problem_description)}</p>
          </div>

          <div className="flex flex-wrap gap-2">
            <a
              href={buildExternalDirectionsUrl(Number(activeBooking.lat), Number(activeBooking.lng), String(activeBooking.address_snapshot))}
              target="_blank"
              rel="noreferrer"
              className="flex-1 py-3 rounded-2xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1.5"
            >
              <Navigation className="w-4 h-4" /> {t("worker.navigate")}
            </a>

            {activeBooking.status === "accepted" && (
              <button
                type="button"
                onClick={() => handleUpdateJobStatus("on_the_way")}
                className="flex-1 py-3 rounded-2xl bg-gray-900 text-white text-xs font-bold"
              >
                Start Driving (On the way)
              </button>
            )}

            {activeBooking.status === "on_the_way" && (
              <button
                type="button"
                onClick={() => handleUpdateJobStatus("arrived")}
                className="flex-1 py-3 rounded-2xl bg-amber-400 text-gray-900 text-xs font-bold"
              >
                {t("worker.iveArrived")}
              </button>
            )}
          </div>

          {activeBooking.status === "arrived" && (
            <div className="rounded-2xl bg-gray-100 border border-gray-200 p-4 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-gray-900">{t("worker.enterOtp")}</label>
                {demoMode && (
                  <span className="text-[11px] font-mono font-bold text-amber-800 bg-amber-100 px-2 py-0.5 rounded">
                    Demo OTP: {String(activeBooking.start_otp)}
                  </span>
                )}
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  maxLength={4}
                  value={otpInput}
                  onChange={(e) => setOtpInput(e.target.value)}
                  placeholder="4-digit OTP"
                  className="flex-1 rounded-xl border border-gray-300 px-3 py-2.5 text-center font-mono text-lg bg-white"
                />
                <button
                  type="button"
                  onClick={() => handleUpdateJobStatus("work_started")}
                  className="px-5 py-2.5 rounded-xl bg-gray-900 text-white font-bold text-xs"
                >
                  {t("worker.startWork")}
                </button>
              </div>
            </div>
          )}

          {activeBooking.status === "work_started" && (
            <div className="space-y-3">
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuoteForm((v) => !v)}
                  className="flex-1 py-3 rounded-2xl border border-amber-400 text-amber-700 text-xs font-bold"
                >
                  + {t("worker.addQuote")}
                </button>
                <button
                  type="button"
                  onClick={() => handleUpdateJobStatus("completed")}
                  className="flex-1 py-3 rounded-2xl bg-green-600 text-white text-xs font-bold flex items-center justify-center gap-1"
                >
                  <CheckCircle2 className="w-4 h-4" /> {t("worker.completeJob")}
                </button>
              </div>

              {showQuoteForm && (
                <form onSubmit={handleSendQuote} className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      value={quoteWork}
                      onChange={(e) => setQuoteWork(e.target.value)}
                      placeholder="Labour ₹"
                      className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                    />
                    <input
                      type="number"
                      value={quoteMat}
                      onChange={(e) => setQuoteMat(e.target.value)}
                      placeholder="Materials ₹"
                      className="rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                    />
                  </div>
                  <input
                    type="text"
                    required
                    value={quoteReason}
                    onChange={(e) => setQuoteReason(e.target.value)}
                    placeholder="Reason (e.g., Replaced brass mixer valve)"
                    className="w-full rounded-xl border border-slate-300 px-3 py-2 text-xs bg-white"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-xl bg-amber-400 text-gray-900 text-xs font-bold">
                    Send Quote for Customer Approval
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      )}

      {/* Quick Stats (Rapido / Blinkit 4-tile summary) */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <IndianRupee className="w-3.5 h-3.5 text-gray-900" /> Today Earn
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">₹{stats.today.today_earn}</div>
          <div className="text-[11px] text-slate-500">{stats.today.today_jobs} jobs done</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <Award className="w-3.5 h-3.5 text-amber-500" /> This Week
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">₹{stats.week.week_earn}</div>
          <div className="text-[11px] text-slate-500">{stats.week.week_jobs} jobs done</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <Star className="w-3.5 h-3.5 text-amber-500" /> Rating & Accept
          </div>
          <div className="text-xl font-extrabold text-slate-900 mt-1">{Number(profile?.rating_avg || 5)}★</div>
          <div className="text-[11px] text-green-600 font-semibold">{Number(profile?.acceptance_rate || 100)}% accept</div>
        </div>
        <div className="bg-white rounded-2xl border border-slate-200 p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <Wallet className="w-3.5 h-3.5 text-gray-900" /> Payout Due
          </div>
          <div className="text-xl font-extrabold text-gray-900 mt-1">₹{wallet?.pending_payout || 0}</div>
          <Link href="/worker/earnings" className="text-[11px] font-semibold text-gray-900 underline">
            Withdraw →
          </Link>
        </div>
      </div>

      {/* Incentives & Surge Section (Rapido / Blinkit Partner Style) */}
      <div className="space-y-3">
        <div className="rounded-2xl bg-gray-900 text-white p-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Flame className="w-5 h-5 text-amber-400 shrink-0" />
            <div>
              <div className="text-xs font-extrabold text-amber-300">1.2x PEAK SURGE ACTIVE</div>
              <div className="text-xs text-gray-300">High demand in DLF Phase 3 & Cyber City right now</div>
            </div>
          </div>
          <TrendingUp className="w-5 h-5 text-green-500 shrink-0" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase text-amber-900">Daily Target Bonus</span>
              <span className="text-xs font-extrabold bg-amber-400 text-gray-900 px-2 py-0.5 rounded-lg">
                +₹150
              </span>
            </div>
            <div className="text-xs font-semibold text-gray-900">
              Complete {dailyTarget} jobs today ({stats.today.today_jobs}/{dailyTarget})
            </div>
            <div className="w-full h-2 rounded-full bg-amber-200 overflow-hidden">
              <div className="h-full bg-gray-900 transition-all" style={{ width: `${dailyProgressPct}%` }} />
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-r from-amber-400 to-amber-300 text-gray-900 p-4 space-y-2 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-xs font-extrabold uppercase">Weekly Captain Bonus</span>
              <span className="text-xs font-extrabold bg-gray-900 text-amber-300 px-2 py-0.5 rounded-lg">
                +₹500
              </span>
            </div>
            <div className="text-xs font-bold">
              Complete 10 jobs this week ({stats.week.week_jobs}/10)
            </div>
            <div className="w-full h-2 rounded-full bg-white/50 overflow-hidden">
              <div className="h-full bg-gray-900 transition-all" style={{ width: `${weeklyProgressPct}%` }} />
            </div>
          </div>
        </div>
      </div>

      {/* Recent Jobs Feed */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-sm text-gray-900">Recent & Assigned Jobs</h2>
          <Link href="/worker/earnings" className="text-xs font-bold text-gray-900 underline">
            Full Ledger →
          </Link>
        </div>
        {recentJobs.length === 0 ? (
          <p className="text-xs text-slate-500 py-2">
            No jobs yet. Toggle <strong>ON DUTY</strong> above to receive live customer requests!
          </p>
        ) : (
          <div className="space-y-2">
            {recentJobs.slice(0, 5).map((j) => (
              <div
                key={String(j.id)}
                className="rounded-xl border border-slate-100 bg-slate-50 p-3 flex items-center justify-between text-xs"
              >
                <div>
                  <div className="font-bold text-gray-900">
                    {String(j.category_name)} — {String(j.sub_service_name)}
                  </div>
                  <div className="text-slate-500">
                    {String(j.booking_code)} • {String(j.customer_name)}
                  </div>
                </div>
                <div className="text-right">
                  <div className="font-extrabold text-gray-900">₹{Number(j.total_amount)}</div>
                  <div className="text-[10px] font-bold uppercase text-green-700">
                    {String(j.status).replaceAll("_", " ")}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {/* INCOMING JOB OFFER POPUP MODAL (35s countdown) */}
      {incomingOffer && (
        <div className="fixed inset-0 z-[999] bg-slate-900/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-4">
          <div className="bg-white w-full max-w-md rounded-3xl shadow-2xl overflow-hidden border-2 border-amber-400">
            <div className="bg-amber-400 text-gray-900 px-5 py-4 flex items-center justify-between">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider">⚡ {t("worker.incomingJob")}</div>
                <div className="text-xl font-extrabold">{incomingOffer.categoryName}</div>
              </div>
              <div className="w-12 h-12 rounded-full bg-white text-amber-700 font-extrabold text-lg flex items-center justify-center">
                {countdown}s
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 rounded-2xl p-3 border border-slate-200">
                <div>
                  <div className="text-[11px] text-slate-500">Distance</div>
                  <div className="font-extrabold text-slate-900">{incomingOffer.distanceKm} km</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Visit Fee</div>
                  <div className="font-extrabold text-gray-900">₹{incomingOffer.visitCharge}</div>
                </div>
                <div>
                  <div className="text-[11px] text-slate-500">Est. Earn</div>
                  <div className="font-extrabold text-slate-900">
                    ₹{incomingOffer.estimatedMin}–{incomingOffer.estimatedMax}
                  </div>
                </div>
              </div>

              <div className="text-xs space-y-1">
                <div className="font-bold text-slate-900">{incomingOffer.subServiceName}</div>
                <div className="text-slate-600">{incomingOffer.addressSnapshot}</div>
                <div className="text-slate-500 italic">&ldquo;{incomingOffer.problemDescription}&rdquo;</div>
              </div>

              {incomingOffer.photos.length > 0 && (
                <div className="flex gap-2">
                  {incomingOffer.photos.map((p, idx) => (
                    <img key={idx} src={p} alt="Problem" className="w-16 h-16 rounded-xl object-cover border" />
                  ))}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => handleOfferResponse(false)}
                  className="py-4 rounded-2xl border-2 border-slate-300 text-slate-700 font-extrabold text-sm"
                >
                  ✕ {t("worker.reject")}
                </button>
                <button
                  type="button"
                  onClick={() => handleOfferResponse(true)}
                  className="py-4 rounded-2xl bg-green-600 hover:bg-green-500 text-white font-extrabold text-sm shadow-lg"
                >
                  ✓ {t("worker.accept")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
