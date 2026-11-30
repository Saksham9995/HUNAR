"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, Award, BadgeCheck, ShieldCheck, Star } from "lucide-react";
import { useApp } from "@/lib/app-context";

export default function WorkerProfilePage() {
  const { user } = useApp();
  const [data, setData] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    if (!user) return;
    fetch("/api/worker/dashboard", { credentials: "include" })
      .then((r) => r.json())
      .then(setData);
  }, [user]);

  if (!data) {
    return <div className="max-w-3xl mx-auto p-6 text-sm text-slate-500">Loading profile...</div>;
  }

  const profile = data.profile as Record<string, unknown>;
  const reviews = (data.reviews || []) as Array<Record<string, unknown>>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <Link href="/worker" className="inline-flex items-center gap-1 text-xs font-bold text-gray-900">
        <ArrowLeft className="w-4 h-4" /> Back to Duty Dashboard
      </Link>

      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
        <div className="flex items-center gap-4">
          <div className="w-16 h-16 rounded-2xl bg-gray-900 text-white text-2xl font-extrabold flex items-center justify-center">
            {user?.name?.charAt(0)}
          </div>
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">{user?.name}</h1>
            <p className="text-xs text-slate-500">{String(profile.area_name)}, {String(profile.city)} • {Number(profile.service_radius_km)} km radius</p>
            <div className="flex flex-wrap gap-2 mt-2">
              {profile.verification_status === "approved" && (
                <span className="inline-flex items-center gap-1 text-xs font-bold bg-gray-100 text-gray-900 px-2.5 py-1 rounded-full">
                  <BadgeCheck className="w-3.5 h-3.5" /> Verified
                </span>
              )}
              {Boolean(profile.is_top_rated) && (
                <span className="inline-flex items-center gap-1 text-xs font-bold bg-amber-50 text-amber-800 px-2.5 py-1 rounded-full">
                  <Award className="w-3.5 h-3.5" /> Top Rated
                </span>
              )}
              {Boolean(profile.is_police_verified) && (
                <span className="inline-flex items-center gap-1 text-xs font-bold bg-blue-50 text-blue-800 px-2.5 py-1 rounded-full">
                  <ShieldCheck className="w-3.5 h-3.5" /> Police Verified
                </span>
              )}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-4 gap-2 pt-2 text-center">
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="text-lg font-extrabold">{Number(profile.rating_avg)}★</div>
            <div className="text-[11px] text-slate-500">Rating</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="text-lg font-extrabold">{Number(profile.jobs_completed)}</div>
            <div className="text-[11px] text-slate-500">Jobs Done</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="text-lg font-extrabold">{Number(profile.acceptance_rate)}%</div>
            <div className="text-[11px] text-slate-500">Acceptance</div>
          </div>
          <div className="rounded-2xl bg-slate-50 p-3">
            <div className="text-lg font-extrabold">{Number(profile.cancellation_rate)}%</div>
            <div className="text-[11px] text-slate-500">Cancel Rate</div>
          </div>
        </div>
      </div>

      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900">Recent Customer Reviews</h2>
        {reviews.length === 0 ? (
          <p className="text-xs text-slate-500">No reviews yet.</p>
        ) : (
          reviews.map((r) => (
            <div key={String(r.id)} className="border-b border-slate-100 pb-3 text-xs space-y-1">
              <div className="flex items-center justify-between font-bold">
                <span>{String(r.customer_name)}</span>
                <span className="inline-flex items-center gap-1 text-amber-600">
                  <Star className="w-3.5 h-3.5 fill-amber-500" /> {Number(r.rating)}
                </span>
              </div>
              <p className="text-slate-600">{String(r.comment || "")}</p>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
