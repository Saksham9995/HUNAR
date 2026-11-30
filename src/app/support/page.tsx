"use client";

import React, { useEffect, useState } from "react";
import { HelpCircle, MessageSquareWarning, PhoneCall, ShieldCheck } from "lucide-react";
import { useApp } from "@/lib/app-context";

export default function SupportPage() {
  const { user, pushToast } = useApp();
  const [bookings, setBookings] = useState<Array<{ id: string; booking_code: string; category_name: string }>>([]);
  const [complaints, setComplaints] = useState<Array<{ id: string; booking_code: string; subject: string; status: string }>>([]);
  const [bookingId, setBookingId] = useState("");
  const [subject, setSubject] = useState("");
  const [description, setDescription] = useState("");

  useEffect(() => {
    if (!user) return;
    Promise.all([
      fetch("/api/bookings", { credentials: "include" }).then((r) => r.json()),
      fetch("/api/complaints", { credentials: "include" }).then((r) => r.json()),
    ]).then(([bData, cData]) => {
      const list = bData.bookings || [];
      setBookings(list);
      if (list[0]) setBookingId(list[0].id);
      setComplaints(cData.complaints || []);
    });
  }, [user]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch("/api/complaints", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ bookingId, subject, description }),
    });
    if (res.ok) {
      pushToast({ title: "Complaint registered", body: "Support team will resolve within 2 hours.", tone: "success" });
      setSubject("");
      setDescription("");
      const cRes = await fetch("/api/complaints", { credentials: "include" });
      const cData = await cRes.json();
      setComplaints(cData.complaints || []);
    } else {
      pushToast({ title: "Please sign in and select a booking", tone: "error" });
    }
  };

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-6">
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-extrabold text-slate-900">Hunar Help & Support</h1>
          <p className="text-sm text-slate-600 mt-1">24x7 neighbourhood safety desk & dispute resolution.</p>
        </div>
        <div className="rounded-2xl bg-gray-100 border border-gray-200 px-4 py-3 text-xs text-gray-900 font-semibold flex items-center gap-2">
          <PhoneCall className="w-4 h-4 text-gray-900" /> Helpline: 1800-HUNAR-HELP
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {/* Raise Complaint */}
        <form onSubmit={handleSubmit} className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-4">
          <h2 className="font-bold text-slate-900 flex items-center gap-2">
            <MessageSquareWarning className="w-5 h-5 text-amber-500" /> Raise a Booking Complaint
          </h2>
          <div>
            <label className="text-xs font-semibold text-slate-600">Select Booking</label>
            <select
              value={bookingId}
              onChange={(e) => setBookingId(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            >
              {bookings.length === 0 ? (
                <option value="">No bookings found (Sign in first)</option>
              ) : (
                bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.booking_code} — {b.category_name}
                  </option>
                ))
              )}
            </select>
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600">Subject</label>
            <input
              type="text"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="e.g., Overcharged / Late arrival / Quality issue"
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
            />
          </div>
          <div>
            <label className="text-xs font-semibold text-slate-600">Details</label>
            <textarea
              rows={3}
              required
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 p-3 text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={!bookingId}
            className="w-full py-3 rounded-2xl bg-gray-900 text-white font-bold text-sm disabled:opacity-50"
          >
            Submit Ticket
          </button>
        </form>

        {/* Active Tickets + FAQ */}
        <div className="space-y-4">
          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-3">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-gray-900" /> Your Support Tickets
            </h2>
            {complaints.length === 0 ? (
              <p className="text-xs text-slate-500">No active tickets.</p>
            ) : (
              complaints.map((c) => (
                <div key={c.id} className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs">
                  <div className="flex justify-between font-bold">
                    <span>{c.booking_code}: {c.subject}</span>
                    <span className="uppercase text-amber-700">{c.status}</span>
                  </div>
                </div>
              ))
            )}
          </div>

          <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-2.5">
            <h2 className="font-bold text-slate-900 flex items-center gap-2">
              <HelpCircle className="w-5 h-5 text-gray-900" /> Quick FAQ
            </h2>
            <p className="text-xs text-slate-600">
              <strong>Cancellation Policy:</strong> Free before worker accepts; ₹49 once worker is on the way; full visit fee after arrival.
            </p>
            <p className="text-xs text-slate-600">
              <strong>Warranty:</strong> 30-day rework guarantee on all completed repairs.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
