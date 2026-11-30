"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { Calendar, Heart, RefreshCw, ShieldCheck, Star } from "lucide-react";
import { useApp } from "@/lib/app-context";

interface BookingRow {
  id: string;
  booking_code: string;
  category_id: string;
  category_name: string;
  sub_service_name: string;
  status: string;
  booking_type: string;
  scheduled_at?: string;
  address_snapshot: string;
  total_amount: number;
  worker_name?: string;
  created_at: string;
}

interface FavoriteWorker {
  worker_id: string;
  name: string;
  rating_avg: number;
  jobs_completed: number;
  area_name: string;
  is_police_verified: number;
  is_on_duty: number;
  skills: string;
  primary_category_id: string;
}

export default function MyBookingsPage() {
  const { user, loadingUser } = useApp();
  const [tab, setTab] = useState<"ongoing" | "upcoming" | "history" | "favorites">("ongoing");
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [favorites, setFavorites] = useState<FavoriteWorker[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (loadingUser) return;
    if (!user) {
      setLoading(false);
      return;
    }
    Promise.all([
      fetch("/api/bookings", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/favorites", { credentials: "include" }).then((r) => r.json()),
    ])
      .then(([bData, fData]) => {
        setBookings(bData.bookings || []);
        setFavorites(fData.favorites || []);
      })
      .finally(() => setLoading(false));
  }, [user, loadingUser]);

  if (!loadingUser && !user) {
    return (
      <div className="max-w-md mx-auto px-4 py-12 text-center">
        <div className="bg-white rounded-3xl border border-slate-200 p-8">
          <h1 className="text-xl font-bold text-slate-900">Sign in to view your bookings</h1>
          <Link
            href="/auth"
            className="mt-4 inline-block rounded-xl bg-gray-900 text-white font-semibold px-6 py-3 text-sm"
          >
            Login with Phone OTP
          </Link>
        </div>
      </div>
    );
  }

  const ongoing = bookings.filter((b) =>
    ["requested", "matching", "accepted", "on_the_way", "arrived", "work_started", "no_worker_found"].includes(b.status)
  );
  const upcoming = bookings.filter((b) => b.booking_type === "scheduled" && b.status === "accepted");
  const history = bookings.filter((b) => ["completed", "cancelled"].includes(b.status));
  const list = tab === "ongoing" ? ongoing : tab === "upcoming" ? upcoming : history;

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-extrabold text-slate-900">My Bookings</h1>
        <Link href="/book" className="rounded-xl bg-gray-900 text-white text-xs font-bold px-4 py-2.5">
          + New Booking
        </Link>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 overflow-x-auto pb-1">
        {(
          [
            { id: "ongoing", label: `Ongoing (${ongoing.length})` },
            { id: "upcoming", label: `Upcoming (${upcoming.length})` },
            { id: "history", label: `History (${history.length})` },
            { id: "favorites", label: `Favorites (${favorites.length})` },
          ] as const
        ).map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            className={`px-4 py-2 rounded-xl text-xs font-bold whitespace-nowrap transition ${
              tab === t.id ? "bg-slate-900 text-white" : "bg-white border border-slate-200 text-slate-600"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
          ))}
        </div>
      ) : tab === "favorites" ? (
        favorites.length === 0 ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center text-sm text-slate-500">
            No favorite workers yet. Tap the heart icon on a completed booking to save a trusted Hunar!
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {favorites.map((fw) => (
              <div key={fw.worker_id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-1.5 font-bold text-slate-900">
                    <Heart className="w-4 h-4 fill-red-500 text-red-500" />
                    {fw.name}
                  </div>
                  <div className="text-xs text-slate-500 mt-0.5">
                    {fw.skills} • {fw.area_name}
                  </div>
                  <div className="text-xs text-amber-700 font-semibold mt-1 inline-flex items-center gap-1">
                    <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" /> {fw.rating_avg} ({fw.jobs_completed} jobs)
                  </div>
                </div>
                <Link
                  href={`/book?category=${fw.primary_category_id}&workerId=${fw.worker_id}`}
                  className="rounded-xl bg-gray-900 text-white text-xs font-bold px-3.5 py-2 shrink-0"
                >
                  Request Again
                </Link>
              </div>
            ))}
          </div>
        )
      ) : list.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-8 text-center text-sm text-slate-500">
          No bookings in this tab yet.
        </div>
      ) : (
        <div className="space-y-3">
          {list.map((b) => (
            <div key={b.id} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-mono font-bold text-gray-900 bg-gray-100 px-2 py-0.5 rounded-md">
                    {b.booking_code}
                  </span>
                  <span className="text-xs font-bold uppercase px-2 py-0.5 rounded-full bg-slate-100 text-slate-700">
                    {b.status.replaceAll("_", " ")}
                  </span>
                  {b.scheduled_at && (
                    <span className="inline-flex items-center gap-1 text-xs text-amber-700 font-medium">
                      <Calendar className="w-3 h-3" /> {b.scheduled_at}
                    </span>
                  )}
                </div>
                <div className="font-bold text-slate-900">
                  {b.category_name} — {b.sub_service_name}
                </div>
                <div className="text-xs text-slate-500">
                  {b.worker_name ? `Technician: ${b.worker_name} • ` : ""}
                  {b.address_snapshot}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <span className="font-extrabold text-slate-900 mr-2">₹{b.total_amount}</span>
                <Link
                  href={`/bookings/${b.id}`}
                  className="rounded-xl bg-slate-900 hover:bg-gray-800 text-white text-xs font-semibold px-4 py-2.5"
                >
                  {b.status === "completed" ? "Invoice / Review" : "Track Live"}
                </Link>
                {b.status === "completed" && (
                  <Link
                    href={`/book?category=${b.category_id}`}
                    className="rounded-xl border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-semibold px-3 py-2.5 inline-flex items-center gap-1"
                  >
                    <RefreshCw className="w-3.5 h-3.5" /> Rebook
                  </Link>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="rounded-2xl bg-gray-100 border border-gray-200 p-4 flex items-center gap-3 text-xs text-gray-900">
        <ShieldCheck className="w-5 h-5 text-gray-900 shrink-0" />
        <span>Every completed Hunar service includes a 30-day workmanship warranty.</span>
      </div>
    </div>
  );
}
