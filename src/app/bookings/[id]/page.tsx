"use client";

import React, { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import Link from "next/link";
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  CreditCard,
  FileDown,
  Heart,
  MessageSquare,
  PhoneCall,
  Send,
  Share2,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
} from "lucide-react";
import { useApp } from "@/lib/app-context";
import { MapView, type MapMarkerItem } from "@/components/MapView";
import { RazorpayModal } from "@/components/RazorpayModal";
import { downloadBookingInvoicePdf } from "@/lib/invoice-pdf";
import { BOOKING_TIMELINE_ORDER } from "@/lib/booking-rules";

interface QuoteItem {
  id: string;
  work_charge: number;
  materials_charge: number;
  materials_note: string;
  reason: string;
  status: string;
}

interface ChatMsg {
  id: string;
  sender_id: string;
  sender_name: string;
  message: string;
  created_at: string;
}

export default function BookingDetailPage() {
  const params = useParams<{ id: string }>();
  const bookingId = params.id;
  const router = useRouter();
  const { user, socket, demoMode, pushToast } = useApp();

  const [booking, setBooking] = useState<Record<string, unknown> | null>(null);
  const [photos, setPhotos] = useState<Array<{ id: string; photo_url: string }>>([]);
  const [quotes, setQuotes] = useState<QuoteItem[]>([]);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [review, setReview] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(true);

  const [workerCoords, setWorkerCoords] = useState<[number, number] | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [payModalOpen, setPayModalOpen] = useState(false);

  // Review state
  const [rating, setRating] = useState(5);
  const [reviewTags, setReviewTags] = useState<string[]>(["Punctual", "Clean work"]);
  const [reviewComment, setReviewComment] = useState("");

  const fetchBooking = useCallback(async () => {
    try {
      const res = await fetch(`/api/bookings/${bookingId}`, { credentials: "include" });
      if (!res.ok) return;
      const data = await res.json();
      setBooking(data.booking);
      setPhotos(data.photos || []);
      setQuotes(data.quotes || []);
      setMessages(data.messages || []);
      setReview(data.review || null);
      if (data.booking?.worker_lat && data.booking?.worker_lng) {
        setWorkerCoords([Number(data.booking.worker_lat), Number(data.booking.worker_lng)]);
      }
    } finally {
      setLoading(false);
    }
  }, [bookingId]);

  useEffect(() => {
    fetchBooking();
  }, [fetchBooking]);

  useEffect(() => {
    if (!socket || !bookingId) return;
    socket.emit("booking:join", bookingId);

    const onStatus = () => fetchBooking();
    const onMatched = () => {
      pushToast({ title: "Hunar matched!", tone: "success" });
      fetchBooking();
    };
    const onLoc = (p: { lat: number; lng: number }) => {
      setWorkerCoords([p.lat, p.lng]);
    };
    const onMsg = (msg: ChatMsg) => {
      setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
    };

    socket.on("booking:status", onStatus);
    socket.on("booking:matched", onMatched);
    socket.on("booking:worker_location", onLoc);
    socket.on("booking:quote_new", onStatus);
    socket.on("booking:quote_responded", onStatus);
    socket.on("booking:paid", onStatus);
    socket.on("booking:message", onMsg);

    return () => {
      socket.emit("booking:leave", bookingId);
      socket.off("booking:status", onStatus);
      socket.off("booking:matched", onMatched);
      socket.off("booking:worker_location", onLoc);
      socket.off("booking:quote_new", onStatus);
      socket.off("booking:quote_responded", onStatus);
      socket.off("booking:paid", onStatus);
      socket.off("booking:message", onMsg);
    };
  }, [socket, bookingId, fetchBooking, pushToast]);

  // Serverless polling fallback (Vercel) when Socket.IO is unavailable
  useEffect(() => {
    if (!bookingId || socket?.connected) return;
    const st = booking ? String(booking.status) : "";
    const ps = booking ? String(booking.payment_status) : "";
    if (st === "cancelled" || (st === "completed" && ps === "paid")) return;
    const id = setInterval(() => {
      fetchBooking();
    }, 3000);
    return () => clearInterval(id);
  }, [bookingId, socket, booking, fetchBooking]);

  if (loading) {
    return <div className="max-w-4xl mx-auto p-6 space-y-4"><div className="h-64 bg-slate-200 rounded-3xl animate-pulse" /></div>;
  }

  if (!booking) {
    return (
      <div className="max-w-md mx-auto p-8 text-center">
        <p className="text-slate-600">Booking not found or please sign in.</p>
        <Link href="/bookings" className="mt-4 inline-block text-gray-900 font-semibold underline">
          Back to My Bookings
        </Link>
      </div>
    );
  }

  const status = String(booking.status);
  const custLat = Number(booking.lat);
  const custLng = Number(booking.lng);
  const markers: MapMarkerItem[] = [
    { id: "cust", lat: custLat, lng: custLng, label: "Your Home", tone: "customer" },
  ];
  if (workerCoords && booking.worker_id) {
    markers.push({
      id: "wrk",
      lat: workerCoords[0],
      lng: workerCoords[1],
      label: `${booking.worker_name || "Hunar"} (Live)`,
      tone: "worker",
    });
  }

  const handleDemoAccept = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/demo-accept`, { method: "POST", credentials: "include" });
    const d = await res.json();
    if (res.ok) {
      pushToast({ title: `${d.workerName} accepted! Watching live tracking...`, tone: "success" });
      fetchBooking();
    } else {
      pushToast({ title: d.error || "Error", tone: "error" });
    }
  };

  const handleDemoAdvance = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/demo-advance`, { method: "POST", credentials: "include" });
    const d = await res.json();
    if (res.ok) {
      pushToast({ title: `Status updated to ${d.status.replaceAll("_", " ")}`, tone: "success" });
      fetchBooking();
    } else {
      pushToast({ title: d.error || "Cannot advance", tone: "error" });
    }
  };

  const handleQuoteRespond = async (quoteId: string, approved: boolean) => {
    const res = await fetch(`/api/bookings/${bookingId}/quotes/${quoteId}/respond`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ approved }),
    });
    if (res.ok) {
      pushToast({ title: approved ? "Extra quote approved" : "Quote rejected", tone: approved ? "success" : "info" });
      fetchBooking();
    }
  };

  const handlePaymentSuccess = async (payload: {
    method: "upi" | "card" | "cash";
    tipAmount: number;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
  }) => {
    const res = await fetch(`/api/bookings/${bookingId}/pay`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify(payload),
    });
    const d = await res.json();
    if (!res.ok) {
      throw new Error(d.error || "Payment verification failed");
    }
    setPayModalOpen(false);
    pushToast({ title: "Payment recorded! Worker wallet credited & invoice ready.", tone: "success" });
    fetchBooking();
  };

  const handleCancelBooking = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/cancel`, { method: "POST", credentials: "include" });
    const d = await res.json();
    if (res.ok) {
      pushToast({ title: d.cancellation_fee > 0 ? `Cancelled (₹${d.cancellation_fee} fee)` : "Booking cancelled free", tone: "info" });
      fetchBooking();
    } else {
      pushToast({ title: d.error || "Cannot cancel", tone: "error" });
    }
  };

  const handleShareBooking = async () => {
    const text = `Hunar Live Safety Share: ${booking.category_name} (${booking.booking_code}) with ${booking.worker_name || "assigned Hunar"}. Track: ${window.location.href}`;
    if (navigator.share) {
      await navigator.share({ title: "Hunar Booking Share", text, url: window.location.href }).catch(() => {});
    } else {
      await navigator.clipboard.writeText(text);
      pushToast({ title: "Booking safety details copied!", tone: "success" });
    }
  };

  const handleSos = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/sos`, { method: "POST", credentials: "include" });
    const d = await res.json();
    pushToast({ title: "SOS Alert Sent!", body: `${d.message} Emergency: ${d.emergencyHelpline}`, tone: "error" });
  };

  const handleMaskedCall = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/masked-call`, { method: "POST", credentials: "include" });
    const d = await res.json();
    pushToast({ title: `Connecting masked call: ${d.maskedNumber}`, body: d.note, tone: "info" });
  };

  const handleToggleFavorite = async () => {
    if (!booking.worker_id) return;
    const res = await fetch("/api/favorites/toggle", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ workerId: booking.worker_id }),
    });
    const d = await res.json();
    if (res.ok) {
      pushToast({ title: d.favorite ? "Saved to Favorites" : "Removed from Favorites", tone: "success" });
      fetchBooking();
    }
  };

  const handleSendChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chatInput.trim()) return;
    await fetch(`/api/bookings/${bookingId}/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ message: chatInput }),
    });
    setChatInput("");
  };

  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await fetch(`/api/bookings/${bookingId}/review`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ rating, tags: reviewTags, comment: reviewComment }),
    });
    if (res.ok) {
      pushToast({ title: "Thank you for reviewing your Hunar!", tone: "success" });
      fetchBooking();
    }
  };

  const handleWarrantyClaim = async () => {
    const res = await fetch(`/api/bookings/${bookingId}/warranty-claim`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ reason: "Issue recurred within 30-day warranty period" }),
    });
    if (res.ok) {
      pushToast({ title: "30-Day Warranty Claim Raised!", body: "Support will assign a free follow-up.", tone: "success" });
      fetchBooking();
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 py-6 space-y-5">
      {/* Header Status Banner */}
      <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-xs font-bold bg-gray-100 text-gray-900 px-2.5 py-1 rounded-lg">
              {String(booking.booking_code)}
            </span>
            <span className="text-xs font-bold uppercase px-2.5 py-1 rounded-full bg-amber-100 text-amber-900">
              {status.replaceAll("_", " ")}
            </span>
          </div>
          <h1 className="text-xl font-extrabold text-slate-900 mt-1.5">
            {String(booking.category_name)} — {String(booking.sub_service_name)}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">{String(booking.address_snapshot)}</p>
        </div>

        {/* 4-Digit Start Job OTP */}
        {["accepted", "on_the_way", "arrived"].includes(status) && (
          <div className="rounded-2xl bg-gray-900 text-white px-5 py-3 text-center shrink-0">
            <div className="text-[10px] uppercase tracking-wider text-amber-300 font-semibold">Start-Job OTP</div>
            <div className="text-2xl font-mono font-extrabold tracking-widest">{String(booking.start_otp)}</div>
            <div className="text-[10px] text-amber-300">Give to worker on arrival</div>
          </div>
        )}
      </div>

      {/* Demo Mode Helper Controls */}
      {demoMode && !["completed", "cancelled"].includes(status) && (
        <div className="rounded-2xl bg-amber-50 border border-amber-300 p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-gray-900">
            <strong className="inline-flex items-center gap-1">
              <Sparkles className="w-4 h-4 text-amber-500" /> Demo Mode Simulator:
            </strong>{" "}
            Test matching, tracking, OTP & completion solo right here.
          </div>
          <div className="flex gap-2">
            {["requested", "matching", "no_worker_found"].includes(status) ? (
              <button
                type="button"
                onClick={handleDemoAccept}
                className="rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-900 text-xs font-bold px-4 py-2"
              >
                Simulate Worker Accept & Move
              </button>
            ) : (
              <button
                type="button"
                onClick={handleDemoAdvance}
                className="rounded-xl bg-amber-400 hover:bg-amber-300 text-gray-900 text-xs font-bold px-4 py-2"
              >
                Advance Next Milestone →
              </button>
            )}
          </div>
        </div>
      )}

      {/* No Worker Found Recovery */}
      {status === "no_worker_found" && (
        <div className="bg-amber-50 border border-amber-300 rounded-2xl p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div>
            <h2 className="font-bold text-amber-950">No technician accepted within radius yet</h2>
            <p className="text-xs text-amber-800 mt-0.5">
              Widen search to 12 km or schedule for a later time slot.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={async () => {
                await fetch(`/api/bookings/${bookingId}/retry-match`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  credentials: "include",
                  body: JSON.stringify({ radiusKm: 12 }),
                });
                fetchBooking();
              }}
              className="rounded-xl bg-gray-900 text-white text-xs font-bold px-4 py-2.5"
            >
              Widen Search (12 km)
            </button>
            <button
              type="button"
              onClick={() => router.push("/book")}
              className="rounded-xl border border-amber-400 text-amber-900 text-xs font-bold px-4 py-2.5"
            >
              Schedule Later
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Left 2 cols: Live Map, Timeline, Quotes, Chat */}
        <div className="lg:col-span-2 space-y-5">
          <MapView
            center={workerCoords || [custLat, custLng]}
            markers={markers}
            heightClass="h-72"
          />

          {/* Status Timeline */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
            <h2 className="text-sm font-bold text-slate-800 mb-4">Live Progress</h2>
            <div className="grid grid-cols-5 gap-1 text-center">
              {BOOKING_TIMELINE_ORDER.map((step, i) => {
                const curIdx = BOOKING_TIMELINE_ORDER.indexOf(status as (typeof BOOKING_TIMELINE_ORDER)[number]);
                const done = curIdx >= i;
                return (
                  <div key={step} className="flex flex-col items-center gap-1.5">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold ${
                        done ? "bg-gray-900 text-white" : "bg-slate-100 text-slate-400"
                      }`}
                    >
                      {done ? "✓" : i + 1}
                    </div>
                    <span className={`text-[11px] font-semibold capitalize ${done ? "text-gray-900" : "text-slate-400"}`}>
                      {step.replaceAll("_", " ")}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Customer Approval for Extra Charge Quotes */}
          {quotes.length > 0 && (
            <div className="bg-white rounded-3xl border border-amber-300 p-5 shadow-sm space-y-3">
              <h2 className="text-sm font-bold text-gray-900 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500" />
                Extra Work / Materials Quote (Requires Your Approval)
              </h2>
              {quotes.map((q) => (
                <div key={q.id} className="rounded-2xl bg-amber-50/70 border border-amber-300 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="font-bold text-sm text-slate-900">{q.reason}</div>
                    <div className="text-xs text-slate-600 mt-0.5">
                      Labour: ₹{q.work_charge} • Materials: ₹{q.materials_charge}{" "}
                      {q.materials_note ? `(${q.materials_note})` : ""}
                    </div>
                  </div>
                  {q.status === "pending" && user?.id === booking.customer_id ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={() => handleQuoteRespond(q.id, true)}
                        className="rounded-xl bg-gray-900 text-white text-xs font-bold px-3.5 py-2"
                      >
                        Approve ₹{q.work_charge + q.materials_charge}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleQuoteRespond(q.id, false)}
                        className="rounded-xl border border-slate-300 bg-white text-slate-700 text-xs font-bold px-3 py-2"
                      >
                        Decline
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs font-bold uppercase px-2.5 py-1 rounded-full bg-white border text-slate-700">
                      {q.status}
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}

          {/* Problem Photos */}
          {photos.length > 0 && (
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm">
              <h2 className="text-sm font-bold text-slate-800 mb-3">Uploaded Problem Photos</h2>
              <div className="flex gap-3">
                {photos.map((p) => (
                  <img key={p.id} src={p.photo_url} alt="Issue" className="w-24 h-24 rounded-xl object-cover border" />
                ))}
              </div>
            </div>
          )}

          {/* Live Chat */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="text-sm font-bold text-slate-800 flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-gray-900" /> Live Booking Chat
            </h2>
            <div className="max-h-48 overflow-y-auto space-y-2 bg-slate-50 rounded-2xl p-3 border border-slate-100">
              {messages.length === 0 ? (
                <p className="text-xs text-slate-400 text-center py-4">Send arrival notes or gate pass info here.</p>
              ) : (
                messages.map((m) => (
                  <div
                    key={m.id}
                    className={`max-w-[80%] rounded-xl px-3 py-2 text-xs ${
                      m.sender_id === user?.id ? "ml-auto bg-gray-900 text-white" : "bg-white border border-slate-200"
                    }`}
                  >
                    <div className="font-bold opacity-80 text-[10px]">{m.sender_name}</div>
                    <div>{m.message}</div>
                  </div>
                ))
              )}
            </div>
            <form onSubmit={handleSendChat} className="flex gap-2">
              <input
                type="text"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                placeholder="Type a message..."
                className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-xs"
              />
              <button type="submit" className="rounded-xl bg-gray-900 text-white px-4 py-2 text-xs font-bold inline-flex items-center gap-1">
                <Send className="w-3.5 h-3.5" /> Send
              </button>
            </form>
          </div>
        </div>

        {/* Right Col: Worker Card, Safety, Bill, Invoice, Review */}
        <div className="space-y-5">
          {/* Matched Worker Card */}
          {Boolean(booking.worker_id) && (
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 rounded-2xl bg-gray-900 text-white font-bold text-lg flex items-center justify-center">
                    {String(booking.worker_name || "P").charAt(0)}
                  </div>
                  <div>
                    <div className="flex items-center gap-1.5 font-bold text-slate-900">
                      {String(booking.worker_name)}
                      <BadgeCheck className="w-4 h-4 text-green-600" />
                    </div>
                    <div className="text-xs text-slate-500">
                      {String(booking.worker_area || "Nearby")} • {Number(booking.worker_jobs_completed || 0)} jobs
                    </div>
                    <div className="flex items-center gap-2 mt-1 text-xs">
                      <span className="inline-flex items-center gap-1 font-semibold text-amber-700">
                        <Star className="w-3.5 h-3.5 fill-amber-500 text-amber-500" />
                        {Number(booking.worker_rating || 5)}
                      </span>
                      {Number(booking.worker_police_verified) === 1 && (
                        <span className="bg-blue-50 text-blue-700 px-2 py-0.5 rounded-md font-semibold">
                          Police Verified
                        </span>
                      )}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleToggleFavorite}
                  className="p-2 rounded-full hover:bg-slate-100"
                  title="Save to Favorites"
                >
                  <Heart
                    className={`w-5 h-5 ${booking.is_favorite ? "fill-red-500 text-red-500" : "text-slate-400"}`}
                  />
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleMaskedCall}
                  className="rounded-xl border border-slate-200 py-2 text-xs font-semibold flex flex-col items-center gap-1 hover:bg-slate-50"
                >
                  <PhoneCall className="w-4 h-4 text-gray-900" /> Call
                </button>
                <button
                  type="button"
                  onClick={handleShareBooking}
                  className="rounded-xl border border-slate-200 py-2 text-xs font-semibold flex flex-col items-center gap-1 hover:bg-slate-50"
                >
                  <Share2 className="w-4 h-4 text-gray-900" /> Share Trip
                </button>
                <button
                  type="button"
                  onClick={handleSos}
                  className="rounded-xl bg-red-50 border border-red-200 text-red-700 py-2 text-xs font-bold flex flex-col items-center gap-1 hover:bg-red-100"
                >
                  <ShieldAlert className="w-4 h-4" /> SOS
                </button>
              </div>
            </div>
          )}

          {/* Bill & Payment Summary */}
          <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h2 className="text-sm font-bold text-slate-800">Payment Summary</h2>
            <div className="space-y-1.5 text-xs text-slate-600">
              <div className="flex justify-between">
                <span>Visit Charge</span>
                <span>₹{Number(booking.visit_charge)}</span>
              </div>
              <div className="flex justify-between">
                <span>Approved Work</span>
                <span>₹{Number(booking.approved_work_charge)}</span>
              </div>
              <div className="flex justify-between">
                <span>Materials</span>
                <span>₹{Number(booking.materials_charge)}</span>
              </div>
              {Number(booking.discount_amount) > 0 && (
                <div className="flex justify-between text-green-600">
                  <span>Discount</span>
                  <span>-₹{Number(booking.discount_amount)}</span>
                </div>
              )}
              <div className="flex justify-between">
                <span>GST (5%)</span>
                <span>₹{Number(booking.gst_amount)}</span>
              </div>
              {Number(booking.tip_amount) > 0 && (
                <div className="flex justify-between">
                  <span>Tip</span>
                  <span>₹{Number(booking.tip_amount)}</span>
                </div>
              )}
              <div className="border-t pt-2 flex justify-between text-sm font-extrabold text-slate-900">
                <span>Total</span>
                <span>₹{Number(booking.total_amount)}</span>
              </div>
            </div>

            {booking.payment_status === "paid" ? (
              <div className="space-y-2 pt-1">
                <div className="rounded-xl bg-green-50 border border-green-200 text-green-700 text-xs font-bold p-2.5 flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4" /> Paid via {String(booking.payment_method).toUpperCase()}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadBookingInvoicePdf({
                      booking_code: String(booking.booking_code),
                      created_at: String(booking.created_at),
                      customer_name: String(booking.customer_name),
                      address_snapshot: String(booking.address_snapshot),
                      category_name: String(booking.category_name),
                      sub_service_name: String(booking.sub_service_name),
                      worker_name: booking.worker_name ? String(booking.worker_name) : null,
                      visit_charge: Number(booking.visit_charge),
                      approved_work_charge: Number(booking.approved_work_charge),
                      materials_charge: Number(booking.materials_charge),
                      discount_amount: Number(booking.discount_amount),
                      gst_amount: Number(booking.gst_amount),
                      tip_amount: Number(booking.tip_amount),
                      total_amount: Number(booking.total_amount),
                      payment_method: String(booking.payment_method),
                      payment_status: String(booking.payment_status),
                      warranty_expires_at: booking.warranty_expires_at ? String(booking.warranty_expires_at) : null,
                    })
                  }
                  className="w-full py-2.5 rounded-xl bg-slate-900 text-white text-xs font-bold flex items-center justify-center gap-1.5"
                >
                  <FileDown className="w-4 h-4" /> Download PDF Invoice
                </button>
              </div>
            ) : status !== "cancelled" ? (
              <button
                type="button"
                onClick={() => setPayModalOpen(true)}
                className="w-full py-3 rounded-2xl bg-gray-900 hover:bg-gray-900 text-white text-xs font-bold flex items-center justify-center gap-2 shadow"
              >
                <CreditCard className="w-4 h-4" /> Pay ₹{Number(booking.total_amount)} (Razorpay / Cash)
              </button>
            ) : null}

            {["requested", "matching", "accepted", "on_the_way", "arrived"].includes(status) && (
              <button
                type="button"
                onClick={handleCancelBooking}
                className="w-full py-2 rounded-xl border border-red-200 text-red-700 text-xs font-semibold hover:bg-red-50"
              >
                Cancel Booking
              </button>
            )}
          </div>

          {/* Post-Completion Rating & 30-Day Warranty */}
          {status === "completed" && (
            <div className="bg-white rounded-3xl border border-slate-200 p-5 shadow-sm space-y-4">
              {!review ? (
                <form onSubmit={handleSubmitReview} className="space-y-3">
                  <h3 className="text-sm font-bold text-slate-900">Rate Your Hunar</h3>
                  <div className="flex gap-1.5">
                    {[1, 2, 3, 4, 5].map((s) => (
                      <button key={s} type="button" onClick={() => setRating(s)}>
                        <Star className={`w-7 h-7 ${s <= rating ? "fill-amber-400 text-amber-400" : "text-slate-300"}`} />
                      </button>
                    ))}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["Punctual", "Polite", "Clean work", "Fair price"].map((tag) => {
                      const active = reviewTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() =>
                            setReviewTags((prev) =>
                              active ? prev.filter((x) => x !== tag) : [...prev, tag]
                            )
                          }
                          className={`px-2.5 py-1 rounded-full text-xs font-semibold border ${
                            active ? "bg-gray-900 text-white border-gray-900" : "border-slate-200 text-slate-600"
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                  <textarea
                    rows={2}
                    value={reviewComment}
                    onChange={(e) => setReviewComment(e.target.value)}
                    placeholder="Share a quick review for neighbours..."
                    className="w-full rounded-xl border border-slate-300 p-2.5 text-xs"
                  />
                  <button type="submit" className="w-full py-2.5 rounded-xl bg-gray-900 text-white text-xs font-bold">
                    Submit Review
                  </button>
                </form>
              ) : (
                <div className="text-xs text-slate-700">
                  <div className="font-bold text-green-600">You rated {Number(review.rating)}★</div>
                  <p className="mt-1">{String(review.comment || "Thanks for your feedback!")}</p>
                </div>
              )}

              <div className="pt-3 border-t border-slate-100 space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                  <ShieldCheck className="w-4 h-4" /> 30-Day Hunar Warranty
                </div>
                {Number(booking.warranty_claimed) === 1 ? (
                  <div className="text-xs text-amber-700 font-semibold">Warranty claim raised — team will follow up.</div>
                ) : (
                  <button
                    type="button"
                    onClick={handleWarrantyClaim}
                    className="w-full py-2 rounded-xl border border-gray-300 text-gray-900 text-xs font-bold hover:bg-gray-100"
                  >
                    Claim 30-Day Warranty
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <RazorpayModal
        isOpen={payModalOpen}
        bookingId={bookingId}
        amount={Number(booking.total_amount)}
        bookingCode={String(booking.booking_code)}
        onClose={() => setPayModalOpen(false)}
        onSuccess={handlePaymentSuccess}
      />
    </div>
  );
}
