"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowUpRight, Wallet } from "lucide-react";
import { useApp } from "@/lib/app-context";

export default function WorkerEarningsPage() {
  const { user, socket, pushToast } = useApp();
  const [data, setData] = useState<Record<string, unknown> | null>(null);

  const load = async () => {
    const res = await fetch("/api/worker/dashboard", { credentials: "include" });
    if (res.ok) setData(await res.json());
  };

  useEffect(() => {
    if (user) load();
  }, [user]);

  useEffect(() => {
    if (!socket || !user) return;
    const onWallet = () => load();
    socket.on("worker:wallet_updated", onWallet);
    return () => {
      socket.off("worker:wallet_updated", onWallet);
    };
  }, [socket, user]);

  const handleRequestPayout = async () => {
    const res = await fetch("/api/worker/payout/request", { method: "POST", credentials: "include" });
    const d = await res.json();
    if (!res.ok) {
      pushToast({ title: d.error || "Unable to withdraw", tone: "error" });
      return;
    }
    pushToast({ title: `Payout requested for ₹${d.amount}`, tone: "success" });
    load();
  };

  if (!data) {
    return <div className="max-w-3xl mx-auto p-6 text-sm text-slate-500">Loading earnings...</div>;
  }

  const wallet = (data.wallet || {}) as Record<string, number>;
  const stats = data.stats as {
    today: { today_earn: number; today_jobs: number };
    week: { week_earn: number; week_jobs: number };
    month: { month_earn: number; month_jobs: number };
  };
  const payouts = (data.payouts || []) as Array<Record<string, unknown>>;

  return (
    <div className="max-w-3xl mx-auto px-4 py-6 space-y-5">
      <Link href="/worker" className="inline-flex items-center gap-1 text-xs font-bold text-gray-900">
        <ArrowLeft className="w-4 h-4" /> Back to Duty Dashboard
      </Link>

      <h1 className="text-2xl font-extrabold text-slate-900">Earnings & Wallet</h1>

      <div className="grid grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs text-slate-500">Today</div>
          <div className="text-xl font-extrabold mt-1">₹{stats.today.today_earn}</div>
          <div className="text-[11px] text-slate-500">{stats.today.today_jobs} jobs</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs text-slate-500">This Week</div>
          <div className="text-xl font-extrabold mt-1">₹{stats.week.week_earn}</div>
          <div className="text-[11px] text-slate-500">{stats.week.week_jobs} jobs</div>
        </div>
        <div className="bg-white rounded-2xl border p-4">
          <div className="text-xs text-slate-500">This Month</div>
          <div className="text-xl font-extrabold mt-1">₹{stats.month.month_earn}</div>
          <div className="text-[11px] text-slate-500">{stats.month.month_jobs} jobs</div>
        </div>
      </div>

      {/* Wallet Settlement Card */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="font-bold text-slate-900 flex items-center gap-2">
            <Wallet className="w-5 h-5 text-gray-900" /> Cash vs Commission Settlement
          </h2>
          <button
            type="button"
            onClick={handleRequestPayout}
            className="rounded-xl bg-gray-900 text-white text-xs font-bold px-4 py-2.5 inline-flex items-center gap-1"
          >
            Withdraw ₹{wallet.pending_payout || 0} <ArrowUpRight className="w-3.5 h-3.5" />
          </button>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-slate-500">Lifetime Earned</div>
            <div className="font-extrabold text-base mt-0.5">₹{wallet.total_earned || 0}</div>
          </div>
          <div className="rounded-xl bg-slate-50 p-3">
            <div className="text-slate-500">Cash Collected</div>
            <div className="font-extrabold text-base mt-0.5">₹{wallet.cash_collected || 0}</div>
          </div>
          <div className="rounded-xl bg-amber-50 p-3">
            <div className="text-amber-700">Commission Owed</div>
            <div className="font-extrabold text-base text-amber-900 mt-0.5">₹{wallet.commission_owed || 0}</div>
          </div>
          <div className="rounded-xl bg-green-50 p-3">
            <div className="text-green-600">Paid Out</div>
            <div className="font-extrabold text-base text-green-700 mt-0.5">₹{wallet.paid_out_total || 0}</div>
          </div>
        </div>
      </div>

      {/* Payout History */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
        <h2 className="font-bold text-slate-900">Payout History</h2>
        {payouts.length === 0 ? (
          <p className="text-xs text-slate-500">No payouts requested yet.</p>
        ) : (
          payouts.map((p) => (
            <div key={String(p.id)} className="flex items-center justify-between border-b border-slate-100 pb-2 text-xs">
              <div>
                <div className="font-bold text-slate-900">₹{Number(p.amount)} → {String(p.upi_or_bank)}</div>
                <div className="text-slate-500">{p.reference_no ? `UTR: ${p.reference_no}` : "Awaiting settlement"}</div>
              </div>
              <span
                className={`px-2.5 py-1 rounded-full font-bold uppercase ${
                  p.status === "paid" ? "bg-green-100 text-green-700" : "bg-amber-100 text-amber-800"
                }`}
              >
                {String(p.status)}
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
