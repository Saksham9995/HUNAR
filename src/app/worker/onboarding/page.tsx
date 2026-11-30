"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Upload, Volume2 } from "lucide-react";
import { useApp } from "@/lib/app-context";
import { MapView } from "@/components/MapView";
import { speakGuidance } from "@/lib/audio-prompts";
import { fileToCompressedDataUrl, safeParseJsonResponse } from "@/lib/image-compress";
import type { CategoryDTO } from "@/lib/types";

export default function WorkerOnboardingPage() {
  const router = useRouter();
  const { user, refreshMe, pushToast } = useApp();
  const [categories, setCategories] = useState<CategoryDTO[]>([]);
  const [step, setStep] = useState(1);

  const [name, setName] = useState("");
  const [age, setAge] = useState("28");
  const [city, setCity] = useState("Gurugram");
  const [areaName, setAreaName] = useState("DLF Phase 3");
  const [languages, setLanguages] = useState<string[]>(["Hindi", "English"]);
  const [experience, setExperience] = useState("4");
  const [selectedCats, setSelectedCats] = useState<string[]>([]);
  const [radiusKm, setRadiusKm] = useState(5);
  const [coords, setCoords] = useState<[number, number]>([28.4946, 77.0888]);
  const [upiId, setUpiId] = useState("");
  const [bankMasked, setBankMasked] = useState("");
  const [docs, setDocs] = useState<Record<string, string>>({});
  const [acceptedTerms, setAcceptedTerms] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    fetch("/api/categories")
      .then((r) => r.json())
      .then((d) => setCategories(d.categories || []));
  }, []);

  useEffect(() => {
    if (user?.name) setName(user.name);
  }, [user]);

  const handleFileChange = async (docType: string, e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await fileToCompressedDataUrl(file);
      setDocs((prev) => ({ ...prev, [docType]: compressed }));
    } catch {
      pushToast({ title: "Could not read selected file", tone: "error" });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      pushToast({ title: "Please sign in with your phone first", tone: "info" });
      router.push("/auth");
      return;
    }
    if (selectedCats.length === 0) {
      pushToast({ title: "Select at least 1 service skill", tone: "error" });
      return;
    }
    if (!acceptedTerms) {
      pushToast({ title: "Please accept partner terms", tone: "error" });
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/worker/onboarding", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          name,
          age: Number(age),
          city,
          area_name: areaName,
          languages_spoken: languages,
          experience_years: Number(experience),
          category_ids: selectedCats,
          service_radius_km: radiusKm,
          base_lat: coords[0],
          base_lng: coords[1],
          upi_id: upiId,
          bank_account_masked: bankMasked,
          documents: docs,
        }),
      });
      const d = await safeParseJsonResponse(res);
      if (!res.ok) throw new Error(String(d.error || "Onboarding failed"));
      await refreshMe();
      pushToast({ title: "Submitted for verification!", body: "Admin will review your documents shortly.", tone: "success" });
      router.push("/worker");
    } catch (err) {
      pushToast({ title: (err as Error).message, tone: "error" });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto px-4 py-6">
      <div className="bg-white rounded-3xl border border-slate-200 p-6 shadow-sm space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-xl font-extrabold text-slate-900">Hunar Partner Onboarding</h1>
            <p className="text-xs text-slate-500">Step {step} of 3 • आसान पंजीकरण</p>
          </div>
          <button
            type="button"
            onClick={() =>
              speakGuidance("अपना नाम, काम की श्रेणी, आधार कार्ड और UPI आईडी भरें।", "hi-IN")
            }
            className="inline-flex items-center gap-1 rounded-full bg-gray-100 text-gray-900 px-3 py-1.5 text-xs font-bold"
          >
            <Volume2 className="w-4 h-4" /> सुनें (Hindi)
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5">
          {step === 1 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">Full Name / पूरा नाम</label>
                  <input
                    type="text"
                    required
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Age / उम्र</label>
                  <input
                    type="number"
                    value={age}
                    onChange={(e) => setAge(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">City / शहर</label>
                  <input
                    type="text"
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Neighbourhood / इलाका</label>
                  <input
                    type="text"
                    value={areaName}
                    onChange={(e) => setAreaName(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3.5 py-3 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">Select Your Skills / अपना काम चुनें</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-2">
                  {categories.map((c) => {
                    const active = selectedCats.includes(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() =>
                          setSelectedCats((prev) =>
                            active ? prev.filter((x) => x !== c.id) : [...prev, c.id]
                          )
                        }
                        className={`p-3 rounded-2xl border text-left text-xs font-bold ${
                          active ? "bg-gray-900 text-white border-gray-900" : "border-slate-200 text-slate-700"
                        }`}
                      >
                        {c.name_en} / {c.name_hi}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">Experience (Years)</label>
                  <input
                    type="number"
                    value={experience}
                    onChange={(e) => setExperience(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Languages</label>
                  <input
                    type="text"
                    value={languages.join(", ")}
                    onChange={(e) => setLanguages(e.target.value.split(",").map((s) => s.trim()))}
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              <button
                type="button"
                onClick={() => setStep(2)}
                className="w-full py-3.5 rounded-2xl bg-gray-900 text-white font-bold text-sm"
              >
                Next: KYC Documents →
              </button>
            </div>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <p className="text-xs text-slate-600">
                Upload clear photos for Verified Badge. Police verification is optional but boosts customer trust.
              </p>

              {[
                { key: "aadhaar_front", label: "Aadhaar Front / आधार आगे *" },
                { key: "aadhaar_back", label: "Aadhaar Back / आधार पीछे *" },
                { key: "live_selfie", label: "Live Selfie / अपनी सेल्फी *" },
                { key: "skill_cert", label: "Skill Certificate (Optional)" },
                { key: "police_verification", label: "Police Verification (Optional Badge)" },
              ].map((doc) => (
                <label
                  key={doc.key}
                  className="flex items-center justify-between p-4 rounded-2xl border border-slate-200 bg-slate-50 cursor-pointer hover:bg-slate-100"
                >
                  <span className="text-xs font-bold text-slate-800">{doc.label}</span>
                  <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-900">
                    {docs[doc.key] ? (
                      <>
                        <CheckCircle2 className="w-4 h-4 text-green-600" /> Uploaded
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4" /> Choose Photo
                      </>
                    )}
                  </span>
                  <input
                    type="file"
                    accept="image/*,application/pdf"
                    onChange={(e) => handleFileChange(doc.key, e)}
                    className="hidden"
                  />
                </label>
              ))}

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep(1)}
                  className="px-5 py-3.5 rounded-2xl border border-slate-300 text-xs font-bold"
                >
                  ← Back
                </button>
                <button
                  type="button"
                  onClick={() => setStep(3)}
                  className="flex-1 py-3.5 rounded-2xl bg-gray-900 text-white font-bold text-sm"
                >
                  Next: Payout & Service Area →
                </button>
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-700">UPI ID for Payouts</label>
                  <input
                    type="text"
                    value={upiId}
                    onChange={(e) => setUpiId(e.target.value)}
                    placeholder="ramesh@okaxis"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700">Bank Account (Last 4 digits)</label>
                  <input
                    type="text"
                    value={bankMasked}
                    onChange={(e) => setBankMasked(e.target.value)}
                    placeholder="XXXX-XXXX-4521"
                    className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2.5 text-sm"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700">
                  Service Area Radius: <span className="text-gray-900">{radiusKm} km</span>
                </label>
                <input
                  type="range"
                  min={2}
                  max={15}
                  value={radiusKm}
                  onChange={(e) => setRadiusKm(Number(e.target.value))}
                  className="w-full mt-1 accent-gray-900"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-700 mb-1 block">Base Location Pin</label>
                <MapView
                  center={coords}
                  selectable
                  onSelectLocation={(lat, lng) => setCoords([lat, lng])}
                  markers={[{ id: "base", lat: coords[0], lng: coords[1], label: "Base Location", tone: "worker" }]}
                  heightClass="h-48"
                />
              </div>

              <label className="flex items-start gap-2 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I accept Hunar Partner terms (15% transparent platform fee, honest pricing, and safety OTP compliance).
                </span>
              </label>

              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setStep(2)}
                  className="px-5 py-3.5 rounded-2xl border border-slate-300 text-xs font-bold"
                >
                  ← Back
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="flex-1 py-3.5 rounded-2xl bg-amber-400 hover:bg-amber-300 text-gray-900 font-extrabold text-sm shadow-lg"
                >
                  {submitting ? "Submitting..." : "Submit for Verification"}
                </button>
              </div>
            </div>
          )}
        </form>
      </div>
    </div>
  );
}
