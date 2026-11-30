"use client";

import React, { useState } from "react";
import { Banknote, CheckCircle2, CreditCard, ShieldCheck, Smartphone, X } from "lucide-react";

interface RazorpayCheckoutResponse {
  razorpay_order_id: string;
  razorpay_payment_id: string;
  razorpay_signature: string;
}

interface RazorpayInstance {
  open: () => void;
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => RazorpayInstance;
  }
}

function loadRazorpayCheckoutScript(): Promise<boolean> {
  return new Promise((resolve) => {
    if (typeof window !== "undefined" && window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
}

interface RazorpayModalProps {
  isOpen: boolean;
  bookingId: string;
  amount: number;
  bookingCode: string;
  onClose: () => void;
  onSuccess: (payload: {
    method: "upi" | "card" | "cash";
    tipAmount: number;
    razorpayOrderId?: string;
    razorpayPaymentId?: string;
    razorpaySignature?: string;
  }) => Promise<void>;
}

export function RazorpayModal({
  isOpen,
  bookingId,
  amount,
  bookingCode,
  onClose,
  onSuccess,
}: RazorpayModalProps) {
  const [method, setMethod] = useState<"upi" | "card" | "cash">("upi");
  const [tip, setTip] = useState(0);
  const [upiId, setUpiId] = useState("aarav@okicici");
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");

  if (!isOpen) return null;

  const finalAmount = amount + tip;

  const handlePay = async () => {
    setError("");
    setProcessing(true);
    try {
      if (method === "cash") {
        await onSuccess({ method: "cash", tipAmount: tip });
        return;
      }

      // Create verified Razorpay Order on server
      const orderRes = await fetch(`/api/bookings/${bookingId}/razorpay/order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ tipAmount: tip }),
      });
      const order = await orderRes.json();
      if (!orderRes.ok) {
        throw new Error(order.error || "Unable to initiate payment order");
      }

      if (order.mode === "razorpay" && order.keyId) {
        const loaded = await loadRazorpayCheckoutScript();
        if (!loaded || !window.Razorpay) {
          throw new Error("Could not load Razorpay Checkout. Check internet connection.");
        }

        await new Promise<void>((resolve, reject) => {
          const rzp = new window.Razorpay!({
            key: order.keyId,
            amount: order.amountPaise,
            currency: order.currency || "INR",
            name: "Hunar Home Services",
            description: `Service Payment • ${order.bookingCode}`,
            order_id: order.orderId,
            prefill: {
              name: order.customerName || "",
              contact: order.customerPhone || "",
              email: order.customerEmail || "",
            },
            theme: { color: "#111827" },
            handler: async (resp: RazorpayCheckoutResponse) => {
              try {
                await onSuccess({
                  method,
                  tipAmount: tip,
                  razorpayOrderId: resp.razorpay_order_id,
                  razorpayPaymentId: resp.razorpay_payment_id,
                  razorpaySignature: resp.razorpay_signature,
                });
                resolve();
              } catch (err) {
                reject(err);
              }
            },
            modal: {
              ondismiss: () => resolve(),
            },
          });
          rzp.open();
        });
      } else {
        // Simulator fallback when Razorpay keys are left blank in .env.local
        const simPayId = `pay_rzp_test_${Math.floor(100000 + Math.random() * 899999)}`;
        await onSuccess({
          method,
          tipAmount: tip,
          razorpayOrderId: order.orderId,
          razorpayPaymentId: simPayId,
        });
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setProcessing(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[999] bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="bg-white w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="bg-gray-900 text-white px-5 py-4 flex items-center justify-between">
          <div>
            <div className="text-xs opacity-80">Razorpay Checkout • Booking {bookingCode}</div>
            <div className="text-xl font-bold mt-0.5">₹{finalAmount}</div>
          </div>
          <button type="button" onClick={onClose} className="p-1.5 rounded-full hover:bg-white/10">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {error && (
            <div className="rounded-xl bg-red-50 border border-red-200 text-red-700 text-xs p-3 font-medium">
              {error}
            </div>
          )}

          {/* Tip Option */}
          <div>
            <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
              Add a Tip for your Hunar (100% goes to worker)
            </label>
            <div className="grid grid-cols-4 gap-2 mt-2">
              {[0, 20, 50, 100].map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTip(v)}
                  className={`py-2 rounded-xl text-sm font-semibold border transition ${
                    tip === v
                      ? "bg-amber-50 border-amber-400 text-amber-700"
                      : "border-slate-200 text-slate-700 hover:bg-slate-50"
                  }`}
                >
                  {v === 0 ? "No Tip" : `₹${v}`}
                </button>
              ))}
            </div>
          </div>

          {/* Payment Method Tabs */}
          <div className="space-y-2">
            <label className="text-xs font-semibold text-slate-600 uppercase tracking-wide">
              Select Payment Method
            </label>
            <div className="grid grid-cols-3 gap-2">
              <button
                type="button"
                onClick={() => setMethod("upi")}
                className={`flex flex-col items-center gap-1 p-3 rounded-xl border text-xs font-semibold ${
                  method === "upi" ? "border-gray-900 bg-gray-100 text-gray-900" : "border-slate-200 text-slate-600"
                }`}
              >
                <Smartphone className="w-5 h-5" />
                UPI / GPay
              </button>
              <button
                type="button"
                onClick={() => setMethod("card")}
                className={`flex flex-col items-center gap-1 p-3 rounded-xl border text-xs font-semibold ${
                  method === "card" ? "border-gray-900 bg-gray-100 text-gray-900" : "border-slate-200 text-slate-600"
                }`}
              >
                <CreditCard className="w-5 h-5" />
                Card
              </button>
              <button
                type="button"
                onClick={() => setMethod("cash")}
                className={`flex flex-col items-center gap-1 p-3 rounded-xl border text-xs font-semibold ${
                  method === "cash" ? "border-gray-900 bg-gray-100 text-gray-900" : "border-slate-200 text-slate-600"
                }`}
              >
                <Banknote className="w-5 h-5" />
                Cash
              </button>
            </div>
          </div>

          {method === "upi" && (
            <div className="rounded-2xl bg-slate-50 p-3 border border-slate-200">
              <label className="text-xs font-medium text-slate-600">UPI ID (for Simulator / Prefill)</label>
              <input
                type="text"
                value={upiId}
                onChange={(e) => setUpiId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
                placeholder="name@okicici"
              />
              <p className="text-[11px] text-slate-500 mt-1.5">
                Opens official Razorpay Checkout when API keys are set in .env.local (otherwise runs Test Simulator).
              </p>
            </div>
          )}

          {method === "card" && (
            <div className="rounded-2xl bg-slate-50 p-3 border border-slate-200 text-xs text-slate-600 space-y-1">
              <div className="font-semibold text-slate-800">Razorpay Card / Netbanking</div>
              <div>Uses official Razorpay Checkout when API keys are set in .env.local.</div>
            </div>
          )}

          {method === "cash" && (
            <div className="rounded-2xl bg-amber-50 p-3 border border-amber-200 text-xs text-amber-900">
              Pay ₹{finalAmount} directly in cash or UPI to the technician after work completion.
            </div>
          )}

          <button
            type="button"
            disabled={processing}
            onClick={handlePay}
            className="w-full py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg disabled:opacity-60"
          >
            <CheckCircle2 className="w-4 h-4" />
            {processing
              ? "Processing..."
              : method === "cash"
              ? `Confirm Cash Payment (₹${finalAmount})`
              : `Pay ₹${finalAmount} with Razorpay`}
          </button>

          <div className="flex items-center justify-center gap-1.5 text-[11px] text-slate-500">
            <ShieldCheck className="w-3.5 h-3.5 text-green-600" />
            <span>100% Transparent • 30-Day Hunar Warranty Included</span>
          </div>
        </div>
      </div>
    </div>
  );
}
