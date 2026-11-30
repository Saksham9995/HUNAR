"use client";

import React, { useEffect, useRef, useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import {
  Camera,
  CheckCircle2,
  Clock,
  LocateFixed,
  Mic,
  ShieldCheck,
  Sparkles,
  Tag,
  Zap,
} from "lucide-react";
import { useApp } from "@/lib/app-context";
import { useI18n } from "@/lib/i18n";
import { CategoryIcon } from "@/components/CategoryIcon";
import { MapView } from "@/components/MapView";
import { fileToCompressedDataUrl, safeParseJsonResponse } from "@/lib/image-compress";
import type { CategoryDTO, SubServiceDTO } from "@/lib/types";

function BookPageInner() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const preCatId = searchParams.get("category");
  const preWorkerId = searchParams.get("workerId");

  const { user, socket, demoMode, pushToast } = useApp();
  const { t, locale } = useI18n();

  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [selectedCat, setSelectedCat] = useState<CategoryDTO | null>(null);
  const [selectedSub, setSelectedSub] = useState<SubServiceDTO | null>(null);
  const [description, setDescription] = useState("");
  const [photos, setPhotos] = useState<string[]>([]);
  const [voiceNoteDataUrl, setVoiceNoteDataUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);

  const [address, setAddress] = useState("Tower B, DLF Phase 3, Gurugram, Haryana");
  const [landmark, setLandmark] = useState("Near DLF Phase 3 Metro");
  const [floorFlat, setFloorFlat] = useState("Flat 301, 3rd Floor");
  const [coords, setCoords] = useState<[number, number]>([28.4946, 77.0888]);
  const [bookingType, setBookingType] = useState<"now" | "scheduled">("now");
  const [scheduledDate, setScheduledDate] = useState(() => {
    const d = new Date(Date.now() + 86400000);
    return d.toISOString().slice(0, 10);
  });
  const [scheduledSlot, setScheduledSlot] = useState("10:00 AM - 12:00 PM");
  const [paymentMethod, setPaymentMethod] = useState<"upi" | "card" | "cash">("upi");
  const [couponCode, setCouponCode] = useState("");
  const [couponDiscount, setCouponDiscount] = useState(0);

  const [submitting, setSubmitting] = useState(false);
  const [matchingBookingId, setMatchingBookingId] = useState<string | null>(null);

  // Auto-redirect customer from matching radar to live tracking as soon as an active worker accepts
  useEffect(() => {
    if (!socket || !matchingBookingId) return;
    socket.emit("booking:join", matchingBookingId);
    const onMatched = () => {
      pushToast({ title: "Technician accepted your request!", tone: "success" });
      router.push(`/bookings/${matchingBookingId}`);
    };
    const onStatus = (p: { status?: string }) => {
      if (p?.status === "no_worker_found") {
        router.push(`/bookings/${matchingBookingId}`);
      }
    };
    socket.on("booking:matched", onMatched);
    socket.on("booking:status", onStatus);
    return () => {
      socket.off("booking:matched", onMatched);
      socket.off("booking:status", onStatus);
    };
  }, [socket, matchingBookingId, router, pushToast]);

  useEffect(() => {
    fetch("/api/categories")
      .then((r) => r.json())
      .then((d) => {
        const cats: CategoryDTO[] = d.categories || [];
        setCategories(cats);
        if (cats.length > 0) {
          const initial = (preCatId && cats.find((c) => c.id === preCatId)) || cats[0];
          setSelectedCat(initial);
          setSelectedSub(initial.sub_services?.[0] || null);
        }
      });
  }, [preCatId]);

  useEffect(() => {
    if (!user) return;
    fetch("/api/addresses", { credentials: "include" })
      .then((r) => r.json())
      .then((d) => {
        const first = d.addresses?.[0];
        if (first) {
          setAddress(first.full_address);
          setLandmark(first.landmark || "");
          setFloorFlat(first.floor_flat || "");
          setCoords([first.lat, first.lng]);
        }
      })
      .catch(() => {});
  }, [user]);

  const handlePhotoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []).slice(0, 3 - photos.length);
    for (const f of files) {
      const compressed = await fileToCompressedDataUrl(f);
      setPhotos((prev) => [...prev, compressed].slice(0, 3));
    }
  };

  const toggleVoiceRecording = async () => {
    if (recording && mediaRecorderRef.current) {
      mediaRecorderRef.current.stop();
      setRecording(false);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (ev) => chunks.push(ev.data);
      rec.onstop = () => {
        const blob = new Blob(chunks, { type: "audio/webm" });
        const reader = new FileReader();
        reader.onload = () => setVoiceNoteDataUrl(String(reader.result));
        reader.readAsDataURL(blob);
        stream.getTracks().forEach((tr) => tr.stop());
      };
      mediaRecorderRef.current = rec;
      rec.start();
      setRecording(true);
    } catch {
      pushToast({ title: "Microphone permission unavailable", tone: "error" });
    }
  };

  const handleApplyCoupon = async () => {
    if (!couponCode || !selectedSub) return;
    const res = await fetch(
      `/api/coupons/validate?code=${encodeURIComponent(couponCode)}&subtotal=${selectedSub.visit_charge}`
    );
    const data = await res.json();
    if (!res.ok) {
      setCouponDiscount(0);
      pushToast({ title: data.error || "Invalid coupon", tone: "error" });
      return;
    }
    setCouponDiscount(data.discount);
    pushToast({ title: `Applied ${data.code}! Saved ₹${data.discount}`, tone: "success" });
  };

  const handleDetectGps = () => {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords([pos.coords.latitude, pos.coords.longitude]);
        pushToast({ title: "Location pinned via GPS", tone: "success" });
      },
      () => pushToast({ title: "Enable location access or tap the map", tone: "error" })
    );
  };

  const handleSubmitBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast({ title: "Please sign in first to book", tone: "info" });
      router.push("/auth");
      return;
    }
    if (!selectedCat || !selectedSub) return;

    setSubmitting(true);
    try {
      const res = await fetch("/api/bookings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          categoryId: selectedCat.id,
          subServiceId: selectedSub.id,
          addressSnapshot: address,
          landmark,
          floorFlat,
          lat: coords[0],
          lng: coords[1],
          problemDescription: description || `${selectedSub.name_en} needed`,
          photos,
          voiceNoteDataUrl,
          bookingType,
          scheduledAt: bookingType === "scheduled" ? `${scheduledDate} ${scheduledSlot}` : null,
          paymentMethod,
          couponCode: couponDiscount > 0 ? couponCode : null,
          preferredWorkerId: preWorkerId || null,
        }),
      });
      const data = await safeParseJsonResponse(res);
      if (!res.ok) throw new Error(String(data.error || "Failed to create booking"));

      const bid = String((data.booking as Record<string, unknown>).id);
      if (preWorkerId || bookingType === "scheduled") {
        router.push(`/bookings/${bid}`);
      } else {
        setMatchingBookingId(bid);
      }
    } catch (err) {
      pushToast({ title: (err as Error).message, tone: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoAccept = async () => {
    if (!matchingBookingId) return;
    const res = await fetch(`/api/bookings/${matchingBookingId}/demo-accept`, {
      method: "POST",
      credentials: "include",
    });
    const data = await res.json();
    if (res.ok) {
      pushToast({ title: `${data.workerName} accepted your job!`, tone: "success" });
      router.push(`/bookings/${matchingBookingId}`);
    } else {
      pushToast({ title: data.error || "Demo accept failed", tone: "error" });
    }
  };

  // Live Matching Radar Screen
  if (matchingBookingId) {
    return (
      <div className="max-w-lg mx-auto px-4 py-12 text-center">
        <div className="bg-white rounded-3xl border border-slate-200 shadow-lg p-8 space-y-6">
          <div className="relative w-28 h-28 mx-auto flex items-center justify-center">
            <span className="absolute inset-0 rounded-full bg-amber-400/30 animate-ping" />
            <span className="absolute inset-3 rounded-full bg-gray-1000/20 animate-pulse" />
            <div className="w-16 h-16 rounded-full bg-gray-900 text-white flex items-center justify-center shadow-lg relative z-10">
              <Zap className="w-8 h-8" />
            </div>
          </div>

          <div>
            <h1 className="text-xl font-extrabold text-slate-900">{t("booking.findingTitle")}</h1>
            <p className="text-sm text-slate-600 mt-1">{t("booking.findingSub")}</p>
          </div>

          <div className="space-y-3 pt-2">
            {demoMode && (
              <button
                type="button"
                onClick={handleDemoAccept}
                className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-bold text-sm shadow-lg flex items-center justify-center gap-2"
              >
                <Sparkles className="w-4 h-4" />
                {t("booking.demoSimBtn")}
              </button>
            )}
            <Link
              href={`/bookings/${matchingBookingId}`}
              className="block w-full py-3 rounded-2xl border border-slate-300 text-slate-700 font-semibold text-sm hover:bg-slate-50"
            >
              Open Live Tracking Screen →
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-6">
      <h1 className="text-2xl font-extrabold text-slate-900 mb-5">Book a Verified Hunar</h1>

      <form onSubmit={handleSubmitBooking} className="space-y-6">
        {/* 1. Category Selection */}
        <section className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide mb-3">
            1. {t("booking.chooseCategory")}
          </h2>
          <div className="grid grid-cols-3 sm:grid-cols-5 gap-2.5">
            {categories.map((c) => {
              const active = selectedCat?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => {
                    setSelectedCat(c);
                    setSelectedSub(c.sub_services?.[0] || null);
                  }}
                  className={`p-3 rounded-2xl border text-center flex flex-col items-center gap-1.5 transition ${
                    active
                      ? "border-gray-900 bg-gray-100 text-gray-900 ring-2 ring-gray-900/15"
                      : "border-slate-200 hover:bg-slate-50 text-slate-700"
                  }`}
                >
                  <CategoryIcon name={c.icon} className="w-5 h-5" />
                  <span className="text-xs font-semibold leading-tight">
                    {locale === "hi" ? c.name_hi : c.name_en}
                  </span>
                </button>
              );
            })}
          </div>

          {selectedCat?.sub_services && (
            <div className="mt-4 pt-4 border-t border-slate-100">
              <label className="text-xs font-bold text-slate-600 uppercase">
                {t("booking.chooseSubService")}
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 mt-2">
                {selectedCat.sub_services.map((sub) => {
                  const active = selectedSub?.id === sub.id;
                  return (
                    <button
                      key={sub.id}
                      type="button"
                      onClick={() => setSelectedSub(sub)}
                      className={`p-3.5 rounded-2xl border text-left transition flex items-center justify-between ${
                        active ? "border-gray-900 bg-gray-100" : "border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <div>
                        <div className="font-semibold text-sm text-slate-900">
                          {locale === "hi" ? sub.name_hi : sub.name_en}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          Est. work ₹{sub.min_estimate} – ₹{sub.max_estimate}
                        </div>
                      </div>
                      <span className="text-xs font-bold text-gray-900 bg-white border border-gray-200 px-2.5 py-1 rounded-xl shrink-0">
                        Visit ₹{sub.visit_charge}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>

        {/* 2. Describe Problem + Photos + Voice Note */}
        <section className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
            2. {t("booking.describeProblem")}
          </h2>
          <textarea
            rows={3}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="e.g., Kitchen sink tap is dripping continuously, needs washer or cartridge fix."
            className="w-full rounded-2xl border border-slate-300 p-3.5 text-sm focus:ring-2 focus:ring-gray-900 focus:outline-none"
          />

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-700 cursor-pointer">
              <Camera className="w-4 h-4 text-gray-900" />
              {t("booking.addPhotos")} ({photos.length}/3)
              <input type="file" accept="image/*" multiple onChange={handlePhotoUpload} className="hidden" />
            </label>

            <button
              type="button"
              onClick={toggleVoiceRecording}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border text-xs font-semibold ${
                recording
                  ? "bg-red-600 text-white border-red-600 animate-pulse"
                  : "border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-700"
              }`}
            >
              <Mic className="w-4 h-4" />
              {recording ? "Stop Recording" : voiceNoteDataUrl ? "Voice Note Recorded ✓" : t("booking.voiceNote")}
            </button>
          </div>

          {photos.length > 0 && (
            <div className="flex gap-2.5">
              {photos.map((p, idx) => (
                <div key={idx} className="relative w-20 h-20 rounded-xl overflow-hidden border border-slate-200">
                  <img src={p} alt="Problem" className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setPhotos((prev) => prev.filter((_, i) => i !== idx))}
                    className="absolute top-1 right-1 bg-black/70 text-white text-[10px] rounded-full w-5 h-5"
                  >
                    ✕
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* 3. Address & Interactive Map Pin */}
        <section className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
              3. {t("booking.confirmAddress")}
            </h2>
            <button
              type="button"
              onClick={handleDetectGps}
              className="inline-flex items-center gap-1 text-xs font-semibold text-gray-900 hover:underline"
            >
              <LocateFixed className="w-3.5 h-3.5" /> Detect GPS
            </button>
          </div>

          <MapView
            center={coords}
            selectable
            onSelectLocation={(lat, lng) => setCoords([lat, lng])}
            markers={[{ id: "pin", lat: coords[0], lng: coords[1], label: "Service Location", tone: "customer" }]}
            heightClass="h-56"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="sm:col-span-2">
              <label className="text-xs font-semibold text-slate-600">Full Address</label>
              <input
                type="text"
                required
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Flat / Floor</label>
              <input
                type="text"
                value={floorFlat}
                onChange={(e) => setFloorFlat(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
            <div>
              <label className="text-xs font-semibold text-slate-600">Nearby Landmark</label>
              <input
                type="text"
                value={landmark}
                onChange={(e) => setLandmark(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm"
              />
            </div>
          </div>
        </section>

        {/* 4. Schedule & Payment */}
        <section className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-800 uppercase tracking-wide">
            4. {t("booking.scheduleTitle")}
          </h2>
          <div className="grid grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setBookingType("now")}
              className={`p-3.5 rounded-2xl border text-left ${
                bookingType === "now" ? "border-gray-900 bg-gray-100" : "border-slate-200"
              }`}
            >
              <div className="font-bold text-sm flex items-center gap-1.5">
                <Zap className="w-4 h-4 text-amber-500" /> {t("booking.bookNow")}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Matches nearest verified worker immediately</div>
            </button>
            <button
              type="button"
              onClick={() => setBookingType("scheduled")}
              className={`p-3.5 rounded-2xl border text-left ${
                bookingType === "scheduled" ? "border-gray-900 bg-gray-100" : "border-slate-200"
              }`}
            >
              <div className="font-bold text-sm flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-gray-900" /> {t("booking.scheduleLater")}
              </div>
              <div className="text-xs text-slate-500 mt-0.5">Pick preferred date & 2-hour slot</div>
            </button>
          </div>

          {bookingType === "scheduled" && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <input
                type="date"
                value={scheduledDate}
                onChange={(e) => setScheduledDate(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              />
              <select
                value={scheduledSlot}
                onChange={(e) => setScheduledSlot(e.target.value)}
                className="rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
              >
                <option>08:00 AM - 10:00 AM</option>
                <option>10:00 AM - 12:00 PM</option>
                <option>12:00 PM - 02:00 PM</option>
                <option>04:00 PM - 06:00 PM</option>
                <option>06:00 PM - 08:00 PM</option>
              </select>
            </div>
          )}

          {/* Coupon & Upfront Price */}
          {selectedSub && (
            <div className="rounded-2xl bg-slate-50 border border-slate-200 p-4 space-y-3">
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">{t("booking.visitCharge")}</span>
                <span className="font-bold text-slate-900">₹{selectedSub.visit_charge}</span>
              </div>
              <div className="flex items-center justify-between text-sm">
                <span className="text-slate-600">{t("booking.estimatedRange")}</span>
                <span className="font-semibold text-slate-800">
                  ₹{selectedSub.min_estimate} – ₹{selectedSub.max_estimate}
                </span>
              </div>
              {couponDiscount > 0 && (
                <div className="flex items-center justify-between text-sm text-green-600 font-semibold">
                  <span>Coupon ({couponCode.toUpperCase()})</span>
                  <span>-₹{couponDiscount}</span>
                </div>
              )}
              <div className="flex gap-2 pt-1">
                <div className="relative flex-1">
                  <Tag className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value)}
                    placeholder="Coupon (WELCOME50 / HUNAR100)"
                    className="w-full pl-8 pr-3 py-2 rounded-xl border border-slate-300 text-xs bg-white uppercase"
                  />
                </div>
                <button
                  type="button"
                  onClick={handleApplyCoupon}
                  className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-semibold"
                >
                  Apply
                </button>
              </div>
              <p className="text-[11px] text-slate-500 flex items-center gap-1.5">
                <ShieldCheck className="w-4 h-4 text-gray-900 shrink-0" />
                {t("booking.noHiddenCharges")}
              </p>
            </div>
          )}

          {/* Payment Preference */}
          <div className="grid grid-cols-3 gap-2">
            {(["upi", "card", "cash"] as const).map((m) => (
              <button
                key={m}
                type="button"
                onClick={() => setPaymentMethod(m)}
                className={`py-2.5 rounded-xl border text-xs font-bold uppercase ${
                  paymentMethod === m ? "border-gray-900 bg-gray-100 text-gray-900" : "border-slate-200 text-slate-600"
                }`}
              >
                {m === "cash" ? "Cash After Work" : m}
              </button>
            ))}
          </div>
        </section>

        <button
          type="submit"
          disabled={submitting}
          className="w-full py-4 rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold text-base shadow-xl flex items-center justify-center gap-2 disabled:opacity-60"
        >
          <CheckCircle2 className="w-5 h-5" />
          {submitting ? "Creating Booking..." : t("booking.payAndFind")}
        </button>
      </form>
    </div>
  );
}

export default function BookPage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-500">Loading booking wizard...</div>}>
      <BookPageInner />
    </Suspense>
  );
}
