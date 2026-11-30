"use client";

import React, { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Download, ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { MapView, type MapMarkerItem } from "@/components/MapView";

type AdminTab = "overview" | "verification" | "bookings" | "pricing" | "disputes" | "coupons";

function downloadCsv(filename: string, rows: Array<Record<string, unknown>>) {
  if (!rows.length) return;
  const headers = Object.keys(rows[0]);
  const csv = [
    headers.join(","),
    ...rows.map((r) => headers.map((h) => JSON.stringify(r[h] ?? "")).join(",")),
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
}

export default function AdminDashboardPage() {
  const { user, loadingUser, socket, pushToast } = useApp();
  const [tab, setTab] = useState<AdminTab>("overview");
  const [overview, setOverview] = useState<Record<string, unknown> | null>(null);
  const [workersQueue, setWorkersQueue] = useState<Array<Record<string, unknown>>>([]);
  const [bookings, setBookings] = useState<Array<Record<string, unknown>>>([]);
  const [usersList, setUsersList] = useState<Array<Record<string, unknown>>>([]);
  const [categories, setCategories] = useState<Array<Record<string, unknown>>>([]);
  const [subServices, setSubServices] = useState<Array<Record<string, unknown>>>([]);
  const [complaints, setComplaints] = useState<Array<Record<string, unknown>>>([]);
  const [payouts, setPayouts] = useState<Array<Record<string, unknown>>>([]);
  const [coupons, setCoupons] = useState<Array<Record<string, unknown>>>([]);
  const [auditLogs, setAuditLogs] = useState<Array<Record<string, unknown>>>([]);
  const [searchFilter, setSearchFilter] = useState("");
  const [newCouponCode, setNewCouponCode] = useState("");
  const [newCouponVal, setNewCouponVal] = useState("75");

  const loadAll = useCallback(async () => {
    const [ov, wq, bk, us, ct, cp, py, cn, al] = await Promise.all([
      fetch("/api/admin/overview", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/workers/queue", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/bookings", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/users", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/categories", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/complaints", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/payouts", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/coupons", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/admin/audit-logs", { credentials: "include" }).then((r) => r.json()),
    ]);
    setOverview(ov);
    setWorkersQueue(wq.workers || []);
    setBookings(bk.bookings || []);
    setUsersList(us.users || []);
    setCategories(ct.categories || []);
    setSubServices(ct.subServices || []);
    setComplaints(cp.complaints || []);
    setPayouts(py.payouts || []);
    setCoupons(cn.coupons || []);
    setAuditLogs(al.logs || []);
  }, []);

  useEffect(() => {
    if (!loadingUser && user?.role === "admin") {
      loadAll();
    }
  }, [user, loadingUser, loadAll]);

  // Live Admin Console updates whenever bookings, payments, KYC, duty, or SOS events happen
  useEffect(() => {
    if (!socket || user?.role !== "admin") return;
    const onAdminEvent = (ev: { title?: string }) => {
      if (ev?.title) pushToast({ title: `Live Event: ${ev.title}`, tone: "info" });
      loadAll();
    };
    const onSos = (ev: { bookingCode?: string; userName?: string }) => {
      pushToast({
        title: `🚨 SOS ALERT: ${ev.bookingCode || "Booking"}`,
        body: `Triggered by ${ev.userName || "User"}`,
        tone: "error",
      });
      loadAll();
    };
    const onDutyOrLoc = () => {
      loadAll();
    };
    socket.on("admin:event", onAdminEvent);
    socket.on("admin:sos_alert", onSos);
    socket.on("admin:worker_duty", onDutyOrLoc);
    return () => {
      socket.off("admin:event", onAdminEvent);
      socket.off("admin:sos_alert", onSos);
      socket.off("admin:worker_duty", onDutyOrLoc);
    };
  }, [socket, user?.role, loadAll, pushToast]);

  // Serverless polling fallback (Vercel) when Socket.IO is unavailable
  useEffect(() => {
    if (user?.role !== "admin" || socket?.connected) return;
    const id = setInterval(() => {
      loadAll();
    }, 8000);
    return () => clearInterval(id);
  }, [user?.role, socket, loadAll]);

  if (!loadingUser && user?.role !== "admin") {
    return (
      <div className="max-w-md mx-auto px-4 py-12 text-center">
        <div className="bg-white rounded-3xl border border-slate-200 p-8 space-y-4">
          <ShieldCheck className="w-10 h-10 text-slate-700 mx-auto" />
          <h1 className="text-xl font-bold text-slate-900">Admin Access Required</h1>
          <p className="text-xs text-slate-500">Sign in with your Hunar admin credentials.</p>
          <Link href="/admin/login" className="inline-block rounded-xl bg-slate-900 text-white font-bold px-6 py-3 text-sm">
            Go to Admin Login
          </Link>
        </div>
      </div>
    );
  }

  if (!overview) {
    return <div className="max-w-6xl mx-auto p-6 text-sm text-slate-500">Loading admin analytics...</div>;
  }

  const kpis = overview.kpis as Record<string, number>;
  const activeWorkersMap = (overview.activeWorkersMap || []) as Array<Record<string, unknown>>;
  const analytics = overview.analytics as {
    byCategory: Array<{ category: string; bookings: number; revenue: number }>;
    byArea: Array<{ area: string; workers: number; jobs: number }>;
  };

  const mapMarkers: MapMarkerItem[] = activeWorkersMap.map((w) => ({
    id: String(w.id),
    lat: Number(w.current_lat),
    lng: Number(w.current_lng),
    label: `${w.name} (${w.skills || "Worker"}) - ${w.is_on_duty ? "ON DUTY" : "OFF"}`,
    tone: Number(w.is_on_duty) === 1 ? "worker" : "worker-off",
  }));

  const verifyWorker = async (workerId: string, status: "approved" | "rejected", isPoliceVerified: boolean) => {
    const note = status === "rejected" ? prompt("Reason for rejection:") || "Incomplete KYC" : "Verified by Admin";
    const res = await fetch(`/api/admin/workers/${workerId}/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ status, note, isPoliceVerified }),
    });
    if (res.ok) {
      pushToast({ title: `Worker ${status}`, tone: status === "approved" ? "success" : "info" });
      loadAll();
    }
  };

  const filteredBookings = bookings.filter(
    (b) =>
      !searchFilter ||
      String(b.booking_code).toLowerCase().includes(searchFilter.toLowerCase()) ||
      String(b.customer_name).toLowerCase().includes(searchFilter.toLowerCase()) ||
      String(b.category_name).toLowerCase().includes(searchFilter.toLowerCase())
  );

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Hunar Operations Console</h1>
          <p className="text-xs text-slate-500">Live marketplace health, KYC approvals, pricing & payouts</p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              { id: "overview", label: "Overview & Map" },
              { id: "verification", label: `KYC Queue (${kpis.pendingVerifications})` },
              { id: "bookings", label: "Bookings & Users" },
              { id: "pricing", label: "Categories & Pricing" },
              { id: "disputes", label: "Disputes & Payouts" },
              { id: "coupons", label: "Coupons & Audit" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold ${
                tab === t.id ? "bg-slate-900 text-white" : "bg-white border border-slate-200 text-slate-700"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {[
          { label: "Live Bookings", val: kpis.liveBookings },
          { label: "Workers ON DUTY", val: kpis.activeWorkersOnDuty },
          { label: "Pending KYC", val: kpis.pendingVerifications },
          { label: "Recent Revenue", val: `₹${kpis.todayRevenue}` },
          { label: "Cancel Rate", val: `${kpis.cancellationRate}%` },
          { label: "Avg Match Time", val: `${kpis.avgMatchingSeconds}s` },
        ].map((k) => (
          <div key={k.label} className="bg-white rounded-2xl border border-slate-200 p-4 shadow-sm">
            <div className="text-[11px] text-slate-500 font-medium">{k.label}</div>
            <div className="text-xl font-extrabold text-slate-900 mt-1">{k.val}</div>
          </div>
        ))}
      </div>

      {tab === "overview" && (
        <div className="space-y-6">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900 text-sm">Live Neighbourhood Workforce Map (Teal = ON DUTY, Grey = OFF)</h2>
            <MapView center={[28.48, 77.08]} zoom={12} markers={mapMarkers} heightClass="h-80" />
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h3 className="font-bold text-sm text-slate-900">Bookings & Revenue by Category</h3>
              <div className="space-y-2 text-xs">
                {analytics.byCategory.map((c) => (
                  <div key={c.category} className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="font-semibold text-slate-700">{c.category}</span>
                    <span className="text-slate-600">{c.bookings} bookings • ₹{c.revenue}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
              <h3 className="font-bold text-sm text-slate-900">Supply & Demand by Gurugram Sector</h3>
              <div className="space-y-2 text-xs">
                {analytics.byArea.map((a) => (
                  <div key={a.area} className="flex items-center justify-between border-b border-slate-100 pb-1.5">
                    <span className="font-semibold text-slate-700">{a.area}</span>
                    <span className="text-slate-600">{a.workers} partners • {a.jobs} jobs completed</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {tab === "verification" && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="font-bold text-slate-900">Worker KYC Verification Queue</h2>
          <div className="space-y-3">
            {workersQueue.map((w) => {
              const docs = (w.documents || []) as Array<{ id: string; doc_type: string; file_url: string }>;
              return (
                <div key={String(w.id)} className="rounded-2xl border border-slate-200 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-slate-900">{String(w.name)}</span>
                      <span
                        className={`text-[10px] font-bold uppercase px-2 py-0.5 rounded-full ${
                          w.verification_status === "approved"
                            ? "bg-green-100 text-green-700"
                            : w.verification_status === "pending"
                            ? "bg-amber-100 text-amber-800"
                            : "bg-red-100 text-red-800"
                        }`}
                      >
                        {String(w.verification_status)}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500">
                      {String(w.phone)} • {String(w.skills || "General")} • {String(w.area_name)}
                    </div>
                    <div className="flex flex-wrap gap-2 pt-1">
                      {docs.map((d) => (
                        <a
                          key={d.id}
                          href={d.file_url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-[11px] bg-slate-100 hover:bg-slate-200 px-2 py-1 rounded-md font-medium"
                        >
                          📄 {d.doc_type}
                        </a>
                      ))}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => verifyWorker(String(w.id), "approved", true)}
                      className="rounded-xl bg-gray-900 text-white text-xs font-bold px-3.5 py-2"
                    >
                      Approve + Police Badge
                    </button>
                    <button
                      type="button"
                      onClick={() => verifyWorker(String(w.id), "approved", false)}
                      className="rounded-xl bg-green-600 text-white text-xs font-bold px-3.5 py-2"
                    >
                      Approve
                    </button>
                    <button
                      type="button"
                      onClick={() => verifyWorker(String(w.id), "rejected", false)}
                      className="rounded-xl border border-red-200 text-red-700 text-xs font-bold px-3.5 py-2"
                    >
                      Reject
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {tab === "bookings" && (
        <div className="space-y-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-bold text-slate-900">Bookings ({filteredBookings.length})</h2>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={searchFilter}
                  onChange={(e) => setSearchFilter(e.target.value)}
                  placeholder="Search code, customer, category..."
                  className="rounded-xl border border-slate-300 px-3 py-1.5 text-xs"
                />
                <button
                  type="button"
                  onClick={() => downloadCsv("hunar-bookings.csv", filteredBookings)}
                  className="inline-flex items-center gap-1 rounded-xl bg-slate-900 text-white text-xs font-bold px-3 py-1.5"
                >
                  <Download className="w-3.5 h-3.5" /> Export CSV
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 text-slate-600">
                  <tr>
                    <th className="p-2.5">Code</th>
                    <th className="p-2.5">Service</th>
                    <th className="p-2.5">Customer</th>
                    <th className="p-2.5">Worker</th>
                    <th className="p-2.5">Status</th>
                    <th className="p-2.5">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBookings.map((b) => (
                    <tr key={String(b.id)}>
                      <td className="p-2.5 font-mono font-bold">{String(b.booking_code)}</td>
                      <td className="p-2.5">{String(b.category_name)}</td>
                      <td className="p-2.5">{String(b.customer_name)}</td>
                      <td className="p-2.5">{String(b.worker_name || "-")}</td>
                      <td className="p-2.5 uppercase font-semibold">{String(b.status)}</td>
                      <td className="p-2.5 font-bold">₹{Number(b.total_amount)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold text-slate-900">Users ({usersList.length})</h2>
              <button
                type="button"
                onClick={() => downloadCsv("hunar-users.csv", usersList)}
                className="inline-flex items-center gap-1 rounded-xl border border-slate-300 text-xs font-bold px-3 py-1.5"
              >
                <Download className="w-3.5 h-3.5" /> CSV
              </button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 text-xs">
              {usersList.slice(0, 12).map((u) => (
                <div key={String(u.id)} className="rounded-xl border border-slate-200 p-3 flex items-center justify-between">
                  <div>
                    <div className="font-bold">{String(u.name)}</div>
                    <div className="text-slate-500">{String(u.phone)} • {String(u.role)}</div>
                  </div>
                  {u.role !== "admin" && (
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/admin/users/${u.id}/block`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ blocked: Number(u.is_blocked) === 0 }),
                        });
                        loadAll();
                      }}
                      className="text-[11px] font-bold text-red-700 underline"
                    >
                      {Number(u.is_blocked) === 1 ? "Unblock" : "Block"}
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === "pricing" && (
        <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
          <h2 className="font-bold text-slate-900">Category Commission & Surge Pricing Manager</h2>
          <div className="space-y-3">
            {categories.map((c) => (
              <div key={String(c.id)} className="rounded-2xl border border-slate-200 p-4 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-bold text-slate-900">{String(c.name_en)} ({String(c.name_hi)})</div>
                  <div className="flex items-center gap-2 text-xs">
                    <span>Commission %:</span>
                    <input
                      type="number"
                      defaultValue={Number(c.commission_pct)}
                      onBlur={async (e) => {
                        await fetch(`/api/admin/categories/${c.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ commission_pct: Number(e.target.value) }),
                        });
                        pushToast({ title: `Updated commission for ${c.name_en}`, tone: "success" });
                      }}
                      className="w-16 rounded-lg border px-2 py-1"
                    />
                    <span>Surge x:</span>
                    <input
                      type="number"
                      step="0.1"
                      defaultValue={Number(c.surge_multiplier)}
                      onBlur={async (e) => {
                        await fetch(`/api/admin/categories/${c.id}`, {
                          method: "PATCH",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ surge_multiplier: Number(e.target.value) }),
                        });
                        pushToast({ title: `Updated surge for ${c.name_en}`, tone: "success" });
                      }}
                      className="w-16 rounded-lg border px-2 py-1"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                  {subServices
                    .filter((s) => s.category_id === c.id)
                    .map((s) => (
                      <div key={String(s.id)} className="bg-slate-50 rounded-xl p-2.5 flex items-center justify-between">
                        <span>{String(s.name_en)}</span>
                        <span className="font-mono font-semibold">
                          Visit ₹{Number(s.visit_charge)} ({Number(s.min_estimate)}–{Number(s.max_estimate)})
                        </span>
                      </div>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "disputes" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900">Disputes & Complaints</h2>
            {complaints.map((cp) => (
              <div key={String(cp.id)} className="rounded-2xl border border-slate-200 p-3.5 text-xs space-y-2">
                <div className="flex justify-between font-bold">
                  <span>{String(cp.booking_code)}: {String(cp.subject)}</span>
                  <span className="uppercase text-amber-700">{String(cp.status)}</span>
                </div>
                <p className="text-slate-600">{String(cp.description)}</p>
                {cp.status === "open" && (
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/admin/complaints/${cp.id}/resolve`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ status: "resolved", resolutionNote: "Resolved by Admin" }),
                        });
                        loadAll();
                      }}
                      className="rounded-lg bg-gray-900 text-white px-3 py-1.5 font-bold"
                    >
                      Mark Resolved
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await fetch(`/api/admin/complaints/${cp.id}/resolve`, {
                          method: "POST",
                          headers: { "Content-Type": "application/json" },
                          credentials: "include",
                          body: JSON.stringify({ status: "refunded", resolutionNote: "₹99 refunded", refundAmount: 99 }),
                        });
                        loadAll();
                      }}
                      className="rounded-lg bg-amber-400 text-gray-900 px-3 py-1.5 font-bold"
                    >
                      Refund ₹99
                    </button>
                  </div>
                )}
              </div>
            ))}
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900">Worker Payout Requests</h2>
            {payouts.map((p) => (
              <div key={String(p.id)} className="rounded-2xl border border-slate-200 p-3.5 text-xs flex items-center justify-between">
                <div>
                  <div className="font-bold">{String(p.worker_name)} — ₹{Number(p.amount)}</div>
                  <div className="text-slate-500">{String(p.upi_or_bank)} • {String(p.status)}</div>
                </div>
                {p.status === "pending" && (
                  <button
                    type="button"
                    onClick={async () => {
                      await fetch(`/api/admin/payouts/${p.id}/pay`, {
                        method: "POST",
                        headers: { "Content-Type": "application/json" },
                        credentials: "include",
                        body: JSON.stringify({ referenceNo: `UTR${Math.floor(100000 + Math.random() * 899999)}` }),
                      });
                      pushToast({ title: "Payout marked paid!", tone: "success" });
                      loadAll();
                    }}
                    className="rounded-lg bg-green-600 text-white px-3 py-1.5 font-bold"
                  >
                    Mark Paid
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "coupons" && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
            <h2 className="font-bold text-slate-900">Promo Coupons</h2>
            <div className="flex gap-2">
              <input
                type="text"
                value={newCouponCode}
                onChange={(e) => setNewCouponCode(e.target.value)}
                placeholder="NEWCODE"
                className="flex-1 rounded-xl border px-3 py-2 text-xs uppercase"
              />
              <input
                type="number"
                value={newCouponVal}
                onChange={(e) => setNewCouponVal(e.target.value)}
                className="w-20 rounded-xl border px-3 py-2 text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  if (!newCouponCode) return;
                  await fetch("/api/admin/coupons", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    credentials: "include",
                    body: JSON.stringify({ code: newCouponCode, discount_type: "flat", discount_value: Number(newCouponVal) }),
                  });
                  setNewCouponCode("");
                  loadAll();
                }}
                className="rounded-xl bg-gray-900 text-white text-xs font-bold px-4 py-2"
              >
                Add
              </button>
            </div>
            <div className="space-y-2 text-xs">
              {coupons.map((c) => (
                <div key={String(c.id)} className="rounded-xl bg-slate-50 border p-2.5 flex justify-between font-semibold">
                  <span>{String(c.code)}</span>
                  <span>{c.discount_type === "percent" ? `${c.discount_value}% off` : `₹${c.discount_value} off`}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900">Admin Audit Logs</h2>
            <div className="max-h-72 overflow-y-auto space-y-2 text-xs">
              {auditLogs.length === 0 ? (
                <p className="text-slate-500">Actions taken by admins appear here.</p>
              ) : (
                auditLogs.map((l) => (
                  <div key={String(l.id)} className="border-b border-slate-100 pb-2">
                    <span className="font-bold text-slate-800">{String(l.action)}</span> on {String(l.target_type)} ({String(l.target_id).slice(0, 8)})
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
