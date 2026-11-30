import React from "react";

export default function LegalPage() {
  return (
    <div className="max-w-3xl mx-auto px-4 py-8">
      <div className="bg-white rounded-3xl border border-slate-200 p-6 sm:p-8 space-y-5 text-sm text-slate-700">
        <h1 className="text-2xl font-extrabold text-slate-900">Privacy Policy & Terms (Indian DPDP Compliance)</h1>
        <p className="text-xs text-slate-500">Placeholder Legal Notice for Local Prototype — Customize with legal counsel before production launch.</p>

        <section className="space-y-1.5">
          <h2 className="font-bold text-slate-900">1. Explicit Consent for Location & KYC Documents</h2>
          <p>
            Hunar collects GPS coordinates solely to match customers with nearby ON-DUTY technicians and display live arrival tracking. Worker KYC documents (Aadhaar front/back, selfie, police verification) are encrypted at rest and visible only to authorized verification administrators.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="font-bold text-slate-900">2. Transparent Pricing & Extra Charge Approval</h2>
          <p>
            Customers pay a fixed visit/inspection fee shown upfront. Workers cannot charge extra amounts without customer approval inside the Hunar app.
          </p>
        </section>

        <section className="space-y-1.5">
          <h2 className="font-bold text-slate-900">3. Safety, SOS & Masked Calling</h2>
          <p>
            Phone numbers are masked between customers and workers. All bookings include a 4-digit Start-Job OTP, trip sharing, and an SOS alert button.
          </p>
        </section>
      </div>
    </div>
  );
}
