import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { haversineKm, rankCandidateWorkers, type CandidateWorker } from "../src/server/matching";

describe("Matching Engine", () => {
  const now = Date.now();

  it("computes accurate Haversine distance in Gurugram", () => {
    // DLF Phase 3 (28.4946, 77.0888) to Sector 29 (28.4682, 77.0631) is ~3.8 km
    const dist = haversineKm(28.4946, 77.0888, 28.4682, 77.0631);
    assert.ok(dist > 3.2 && dist < 4.5, `Expected ~3.8km, got ${dist}`);
  });

  it("filters out OFF DUTY, unverified, busy, wrong-skill, and out-of-radius workers", () => {
    const workers: CandidateWorker[] = [
      {
        user_id: "w-ok",
        name: "Ramesh",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["plumber"],
        current_lat: 28.495,
        current_lng: 77.089,
        service_radius_km: 5,
        rating_avg: 4.8,
        acceptance_rate: 95,
        last_idle_since_ms: now - 3600_000,
      },
      {
        user_id: "w-offduty",
        name: "OffDuty",
        is_on_duty: false,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["plumber"],
        current_lat: 28.495,
        current_lng: 77.089,
        service_radius_km: 5,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now,
      },
      {
        user_id: "w-pending",
        name: "PendingKYC",
        is_on_duty: true,
        verification_status: "pending",
        is_busy: false,
        skill_category_ids: ["plumber"],
        current_lat: 28.495,
        current_lng: 77.089,
        service_radius_km: 5,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now,
      },
      {
        user_id: "w-busy",
        name: "BusyGuy",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: true,
        skill_category_ids: ["plumber"],
        current_lat: 28.495,
        current_lng: 77.089,
        service_radius_km: 5,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now,
      },
      {
        user_id: "w-far",
        name: "FarAway",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["plumber"],
        current_lat: 28.60,
        current_lng: 77.20,
        service_radius_km: 5,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now,
      },
      {
        user_id: "w-wrong-skill",
        name: "CookOnly",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["cook"],
        current_lat: 28.495,
        current_lng: 77.089,
        service_radius_km: 5,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now,
      },
    ];

    const ranked = rankCandidateWorkers(workers, 28.4946, 77.0888, "plumber", now);
    assert.equal(ranked.length, 1);
    assert.equal(ranked[0].user_id, "w-ok");
  });

  it("ranks closer workers first and gives fairness boost to longer-idle equidistant workers", () => {
    const workers: CandidateWorker[] = [
      {
        user_id: "w-recent",
        name: "RecentlyIdle",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["electrician"],
        current_lat: 28.4946,
        current_lng: 77.0888,
        service_radius_km: 5,
        rating_avg: 4.8,
        acceptance_rate: 95,
        last_idle_since_ms: now - 5 * 60_000, // 5 min idle
      },
      {
        user_id: "w-idle-long",
        name: "IdleLonger",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["electrician"],
        current_lat: 28.4946,
        current_lng: 77.0888,
        service_radius_km: 5,
        rating_avg: 4.8,
        acceptance_rate: 95,
        last_idle_since_ms: now - 3 * 3600_000, // 3 hours idle
      },
      {
        user_id: "w-farther",
        name: "Farther",
        is_on_duty: true,
        verification_status: "approved",
        is_busy: false,
        skill_category_ids: ["electrician"],
        current_lat: 28.470,
        current_lng: 77.070,
        service_radius_km: 6,
        rating_avg: 5.0,
        acceptance_rate: 100,
        last_idle_since_ms: now - 5 * 3600_000,
      },
    ];

    const ranked = rankCandidateWorkers(workers, 28.4946, 77.0888, "electrician", now);
    assert.equal(ranked[0].user_id, "w-idle-long");
    assert.equal(ranked[1].user_id, "w-recent");
    assert.equal(ranked[2].user_id, "w-farther");
  });
});
