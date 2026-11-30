"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Briefcase,
  CheckCircle2,
  ClipboardList,
  Clock,
  Lock,
  MapPin,
  PhoneCall,
  Search,
  ShieldCheck,
  Star,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { useI18n } from "@/lib/i18n";
import { useApp } from "@/lib/app-context";
import { CategoryIcon } from "@/components/CategoryIcon";
import type { CategoryDTO, WorkerSummaryDTO } from "@/lib/types";

interface HomeBookingItem {
  id: string;
  booking_code: string;
  category_name: string;
  sub_service_name: string;
  status: string;
  worker_name?: string | null;
  start_otp: string;
  total_amount: number;
  address_snapshot: string;
}

const PRESET_AREAS = [
  { name: "DLF Phase 3, Gurugram", lat: 28.4946, lng: 77.0888 },
  { name: "Cyber City, Gurugram", lat: 28.495, lng: 77.0895 },
  { name: "Sector 29, Gurugram", lat: 28.4682, lng: 77.0631 },
  { name: "Sushant Lok 1, Gurugram", lat: 28.4638, lng: 77.0785 },
  { name: "Indiranagar / Koramangala (Demo Shift)", lat: 28.4721, lng: 77.0439 },
];

export default function HomePage() {
  const { t, locale } = useI18n();
  const { user } = useApp();
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [nearbyWorkers, setNearbyWorkers] = useState<WorkerSummaryDTO[]>([]);
  const [myBookings, setMyBookings] = useState<HomeBookingItem[]>([]);
  const [search, setSearch] = useState("");
  const [selectedArea, setSelectedArea] = useState(PRESET_AREAS[0]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!user) {
      setMyBookings([]);
      return;
    }
    fetch("/api/bookings", { credentials: "include" })
      .then((r) => (r.ok ? r.json() : { bookings: [] }))
      .then((d) => setMyBookings(d.bookings || []))
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          setSelectedArea({
            name: "Current GPS Location",
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
          });
        },
        () => {
          // Keep default Gurugram demo area if GPS denied
        },
        { timeout: 3000 }
      );
    }
  }, []);

  useEffect(() => {
    async function load() {
      setLoading(true);
      try {
        const [catRes, wrkRes] = await Promise.all([
          fetch(`/api/categories?q=${encodeURIComponent(search)}`),
          fetch(`/api/workers/nearby?lat=${selectedArea.lat}&lng=${selectedArea.lng}`),
        ]);
        const catData = await catRes.json();
        const wrkData = await wrkRes.json();
        setCategories(catData.categories || []);
        setNearbyWorkers(wrkData.workers || []);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [search, selectedArea]);

  return (
    <div className="bg-white">
      {/* Hero Section */}
      <section className="bg-gray-900 text-white border-b-4 border-amber-400">
        <div className="max-w-6xl mx-auto px-4 py-10 sm:py-14">
          {/* Location Selector Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
            <div className="inline-flex items-center gap-2 bg-white/10 backdrop-blur rounded-full px-3.5 py-1.5 text-xs sm:text-sm">
              <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
              <select
                value={selectedArea.name}
                onChange={(e) => {
                  const found = PRESET_AREAS.find((a) => a.name === e.target.value);
                  if (found) setSelectedArea(found);
                }}
                className="bg-transparent text-white font-medium focus:outline-none cursor-pointer"
                aria-label="Select neighbourhood"
              >
                {selectedArea.name === "Current GPS Location" && (
                  <option value="Current GPS Location" className="text-gray-900">
                    Current GPS Location
                  </option>
                )}
                {PRESET_AREAS.map((a) => (
                  <option key={a.name} value={a.name} className="text-gray-900">
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
            <span className="inline-flex items-center gap-1.5 bg-amber-400/15 border border-amber-400/40 text-amber-300 rounded-full px-3 py-1 text-xs font-medium">
              <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
              {t("landing.heroBadge")}
            </span>
          </div>

          <div className="max-w-3xl">
            <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
              {t("landing.heroTitle")}
            </h1>
            <p className="mt-4 text-gray-300 text-base sm:text-lg max-w-2xl leading-relaxed">
              {t("landing.heroSubtitle")}
            </p>

            {/* Search Input */}
            <div className="mt-6 flex flex-col sm:flex-row gap-3">
              <div className="relative flex-1">
                <Search className="w-5 h-5 text-gray-400 absolute left-4 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={t("landing.searchPlaceholder")}
                  className="w-full pl-11 pr-4 py-3.5 rounded-2xl bg-white text-gray-900 placeholder-gray-400 shadow-lg focus:outline-none focus:ring-2 focus:ring-amber-400 text-sm sm:text-base"
                />
              </div>
              <Link
                href="/book"
                className="inline-flex items-center justify-center gap-2 bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold px-6 py-3.5 rounded-2xl shadow-lg transition text-sm sm:text-base shrink-0"
              >
                {t("landing.bookNowCta")}
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>

            {!user && (
              <div className="mt-7 grid grid-cols-1 sm:grid-cols-2 gap-3 max-w-2xl">
                <div className="rounded-2xl bg-white/10 backdrop-blur border border-white/15 p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-white text-sm">
                      <User className="w-4 h-4 text-amber-400" /> Customer Login
                    </div>
                    <p className="text-xs text-gray-300 mt-1">
                      Enter your info, book nearby technicians & track booked jobs live.
                    </p>
                  </div>
                  <Link
                    href="/auth?role=customer"
                    className="w-full text-center rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold py-2.5 text-xs"
                  >
                    Customer Login / Sign Up →
                  </Link>
                </div>

                <div className="rounded-2xl bg-white/10 backdrop-blur border border-amber-400/35 p-4 flex flex-col justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2 font-bold text-amber-300 text-sm">
                      <Briefcase className="w-4 h-4 text-amber-400" /> Worker / Captain Login
                    </div>
                    <p className="text-xs text-gray-300 mt-1">
                      Go ON/OFF Duty like Rapido & Blinkit, track daily incentives & earnings.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <Link
                      href="/auth?role=worker&mode=signin"
                      className="text-center rounded-xl bg-white text-gray-900 font-bold py-2.5 text-xs hover:bg-gray-100"
                    >
                      Partner Sign In
                    </Link>
                    <Link
                      href="/auth?role=worker&mode=create"
                      className="text-center rounded-xl border border-amber-400 text-amber-300 font-bold py-2.5 text-xs hover:bg-amber-400/10 inline-flex items-center justify-center gap-1"
                    >
                      <UserPlus className="w-3.5 h-3.5" /> Create ID
                    </Link>
                  </div>
                </div>
              </div>
            )}

            {user?.role === "worker" && (
              <div className="mt-6 rounded-2xl bg-green-600 text-white p-4 max-w-xl flex items-center justify-between gap-3 shadow-lg">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wider opacity-90">Captain Mode Active</div>
                  <div className="font-extrabold text-sm">Open ON/OFF Duty, Incentives & Live Orders</div>
                </div>
                <Link
                  href="/worker"
                  className="rounded-xl bg-white text-gray-900 font-extrabold px-4 py-2.5 text-xs shrink-0"
                >
                  Open Captain App →
                </Link>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Customer's Booked Technician Jobs (shown right on Customer Home when logged in) */}
      {user && user.role === "customer" && (
        <section className="max-w-6xl mx-auto px-4 pt-6">
          <div className="rounded-3xl bg-white border border-slate-200 shadow-sm p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-base sm:text-lg font-extrabold text-gray-900 flex items-center gap-2">
                <ClipboardList className="w-5 h-5 text-amber-500" />
                Your Booked Technicians & Jobs ({myBookings.length})
              </h2>
              <Link href="/bookings" className="text-xs font-bold text-gray-900 underline">
                View All Bookings →
              </Link>
            </div>
            {myBookings.length === 0 ? (
              <p className="text-xs text-slate-500">
                No technician booked yet. Pick any service category below to book a verified neighbour in minutes!
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {myBookings.slice(0, 4).map((b) => (
                  <div
                    key={b.id}
                    className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono text-[11px] font-bold bg-gray-900 text-white px-2 py-0.5 rounded">
                          {b.booking_code}
                        </span>
                        <span className="text-[11px] font-bold uppercase px-2 py-0.5 rounded-full bg-amber-100 text-amber-900">
                          {b.status.replaceAll("_", " ")}
                        </span>
                      </div>
                      <div className="font-bold text-sm text-gray-900">
                        {b.category_name} — {b.sub_service_name}
                      </div>
                      <div className="text-xs text-slate-600">
                        {b.worker_name ? `Technician: ${b.worker_name}` : "Matching nearby technician..."}
                        {["accepted", "on_the_way", "arrived"].includes(b.status) ? ` • OTP: ${b.start_otp}` : ""}
                      </div>
                    </div>
                    <Link
                      href={`/bookings/${b.id}`}
                      className="rounded-xl bg-gray-900 text-white text-xs font-bold px-3.5 py-2 shrink-0"
                    >
                      {b.status === "completed" ? "Receipt" : "Track →"}
                    </Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Categories Grid */}
      <section className="max-w-6xl mx-auto px-4 py-8 sm:py-10">
        <div className="flex items-center justify-between mb-5">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900">{t("landing.categoriesTitle")}</h2>
          <Link href="/book" className="text-sm font-semibold text-gray-900 hover:underline">
            View all →
          </Link>
        </div>

        {loading ? (
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-3">
            {Array.from({ length: 9 }).map((_, i) => (
              <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
            ))}
          </div>
        ) : categories.length === 0 ? (
          <div className="rounded-2xl bg-white border border-slate-200 p-8 text-center text-slate-500">
            No matching services found for &ldquo;{search}&rdquo;.
          </div>
        ) : (
          <div className="grid grid-cols-3 sm:grid-cols-5 lg:grid-cols-9 gap-3">
            {categories.map((cat) => (
              <Link
                key={cat.id}
                href={`/book?category=${cat.id}`}
                className="group bg-white rounded-2xl p-3.5 border border-slate-200 shadow-sm hover:shadow-md hover:border-gray-900 transition flex flex-col items-center text-center gap-2"
              >
                <div className="w-12 h-12 rounded-2xl bg-gray-100 text-gray-900 group-hover:bg-gray-800 group-hover:text-white transition flex items-center justify-center">
                  <CategoryIcon name={cat.icon} className="w-6 h-6" />
                </div>
                <span className="text-xs font-semibold text-slate-800 leading-tight">
                  {locale === "hi" ? cat.name_hi : cat.name_en}
                </span>
                {cat.sub_services?.[0] && (
                  <span className="text-[10px] font-medium text-gray-900 bg-gray-100 px-2 py-0.5 rounded-full">
                    From ₹{cat.sub_services[0].visit_charge}
                  </span>
                )}
              </Link>
            ))}
          </div>
        )}
      </section>

      {/* Verified Professionals Banner */}
      <section className="max-w-6xl mx-auto px-4 pb-8">
        <div className="rounded-3xl bg-gradient-to-r from-amber-50 via-white to-gray-50 border border-amber-300 p-5 sm:p-7 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-sm">
          <div className="flex items-start gap-4">
            <div className="w-12 h-12 rounded-2xl bg-amber-400 text-gray-900 flex items-center justify-center shrink-0">
              <BadgeCheck className="w-7 h-7" />
            </div>
            <div>
              <h3 className="text-lg sm:text-xl font-bold text-slate-900">{t("landing.trustBanner")}</h3>
              <p className="text-sm text-slate-600 mt-1">{t("landing.trustSub")}</p>
            </div>
          </div>
          <Link
            href="/book"
            className="rounded-xl bg-gray-900 hover:bg-gray-900 text-white font-semibold px-5 py-3 text-sm shrink-0 shadow"
          >
            Book Verified Help
          </Link>
        </div>
      </section>

      {/* Popular Near You (Live On-Duty Workers) */}
      <section className="max-w-6xl mx-auto px-4 pb-10">
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-xl sm:text-2xl font-bold text-slate-900">{t("landing.popularNearYou")}</h2>
            <p className="text-xs sm:text-sm text-slate-500">
              Live verified neighbours around {selectedArea.name}
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {nearbyWorkers.slice(0, 6).map((w) => (
            <div
              key={w.user_id}
              className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm hover:shadow-md transition flex flex-col justify-between gap-3"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-gray-900 text-white font-bold text-lg flex items-center justify-center shrink-0">
                    {w.name.charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5">
                      <h3 className="font-bold text-slate-900">{w.name}</h3>
                      <BadgeCheck className="w-4 h-4 text-green-600" aria-label="Verified" />
                    </div>
                    <p className="text-xs text-slate-500">
                      {w.skills?.join(" • ")} • {w.area_name}
                    </p>
                  </div>
                </div>
                <span
                  className={`text-[11px] font-bold px-2 py-0.5 rounded-full ${
                    w.is_on_duty ? "bg-green-100 text-green-700" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {w.is_on_duty ? "ON DUTY" : "OFFLINE"}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
                <span className="inline-flex items-center gap-1 font-semibold text-amber-700 bg-amber-50 px-2 py-0.5 rounded-lg">
                  <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                  {w.rating_avg}
                </span>
                <span>{w.jobs_completed} jobs</span>
                <span>• {w.distance_km} km away</span>
                <span className="inline-flex items-center gap-1 text-gray-900 font-medium">
                  <Clock className="w-3 h-3" /> ~{w.eta_minutes} min
                </span>
                {w.is_police_verified && (
                  <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded-lg font-medium">
                    Police Verified
                  </span>
                )}
              </div>

              <Link
                href={`/book?workerId=${w.user_id}`}
                className="w-full text-center rounded-xl bg-slate-900 hover:bg-gray-800 text-white text-xs font-semibold py-2.5 transition"
              >
                Request {w.name.split(" ")[0]}
              </Link>
            </div>
          ))}
        </div>
      </section>

      {/* How It Works */}
      <section className="bg-white border-y border-slate-200 py-10">
        <div className="max-w-6xl mx-auto px-4">
          <h2 className="text-xl sm:text-2xl font-bold text-slate-900 text-center mb-8">
            {t("landing.howItWorks")}
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              { icon: Search, title: t("landing.step1Title"), desc: t("landing.step1Desc") },
              { icon: Users, title: t("landing.step2Title"), desc: t("landing.step2Desc") },
              { icon: Lock, title: t("landing.step3Title"), desc: t("landing.step3Desc") },
            ].map((item, idx) => (
              <div key={idx} className="rounded-2xl bg-slate-50 border border-slate-200 p-6">
                <div className="w-11 h-11 rounded-2xl bg-gray-900 text-white flex items-center justify-center mb-4">
                  <item.icon className="w-5 h-5" />
                </div>
                <h3 className="font-bold text-slate-900">{item.title}</h3>
                <p className="text-sm text-slate-600 mt-1.5 leading-relaxed">{item.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Become a Hunar Partner CTA */}
      <section className="max-w-6xl mx-auto px-4 py-10">
        <div className="rounded-3xl bg-slate-900 text-white p-6 sm:p-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div>
            <span className="inline-block text-xs font-bold uppercase tracking-wider text-amber-400 mb-2">
              Only 15% Platform Commission • Instant UPI Payouts
            </span>
            <h2 className="text-2xl sm:text-3xl font-extrabold">
              Are you a skilled plumber, electrician, cook or technician?
            </h2>
            <p className="text-slate-300 mt-2 text-sm sm:text-base max-w-2xl">
              Go ON DUTY like a captain whenever you want, see upfront job price & distance, and get weekly bonus incentives.
            </p>
          </div>
          <Link
            href="/worker/onboarding"
            className="rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-bold px-6 py-4 text-sm sm:text-base shrink-0 shadow-lg"
          >
            {t("landing.becomePartnerCta")} →
          </Link>
        </div>
      </section>

      {/* Testimonials & FAQ */}
      <section className="max-w-6xl mx-auto px-4 pb-12 grid grid-cols-1 lg:grid-cols-2 gap-8">
        <div>
          <h2 className="text-xl font-bold text-slate-900 mb-4">{t("landing.testimonialsTitle")}</h2>
          <div className="space-y-3">
            {[
              {
                name: "Aarav Mehta • Shifted from Pune to DLF Phase 3",
                text: "Moved into my flat on Sunday with a leaking sink. Had zero contacts here—Hunar sent Ramesh in 12 minutes for ₹99 visit fee.",
              },
              {
                name: "Sneha Iyer • Sushant Lok 1",
                text: "The 4-digit OTP and upfront extra-charge approval gave me total peace of mind living alone in a new city.",
              },
            ].map((item, i) => (
              <div key={i} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="flex items-center gap-1 text-amber-500 mb-1.5">
                  {Array.from({ length: 5 }).map((_, s) => (
                    <Star key={s} className="w-3.5 h-3.5 fill-amber-500" />
                  ))}
                </div>
                <p className="text-sm text-slate-700">&ldquo;{item.text}&rdquo;</p>
                <p className="text-xs font-semibold text-gray-900 mt-2">{item.name}</p>
              </div>
            ))}
          </div>
        </div>

        <div>
          <h2 className="text-xl font-bold text-slate-900 mb-4">{t("landing.faqTitle")}</h2>
          <div className="space-y-3">
            {[
              {
                q: "Are there any hidden charges?",
                a: "Never. You see the fixed visit charge upfront. Any extra repair/parts quote must be approved by you in the app before work continues.",
              },
              {
                q: "How are technicians verified?",
                a: "Every Hunar partner submits Aadhaar front/back, a live selfie, and optional Police Verification reviewed manually by our admin team.",
              },
              {
                q: "What if the problem comes back?",
                a: "Every completed booking includes a 30-day Hunar Service Warranty with one-tap warranty claim.",
              },
            ].map((faq, i) => (
              <div key={i} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
                <div className="font-semibold text-sm text-slate-900 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-gray-900 shrink-0" />
                  {faq.q}
                </div>
                <p className="text-xs sm:text-sm text-slate-600 mt-1 pl-6">{faq.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="bg-white border-t border-slate-200 py-8">
        <div className="max-w-6xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
          <div>
            <span className="font-bold text-slate-800">Hunar</span> — Your Neighbour, On Demand. Built for Indian metros.
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <Link href="/support" className="hover:text-gray-900 inline-flex items-center gap-1">
              <PhoneCall className="w-3.5 h-3.5" /> Support
            </Link>
            <Link href="/legal" className="hover:text-gray-900">
              Privacy Policy & Terms (DPDP)
            </Link>
            <Link href="/admin/login" className="hover:text-gray-900">
              Admin Login
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
