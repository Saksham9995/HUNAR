export interface CandidateWorker {
  user_id: string;
  name: string;
  is_on_duty: boolean;
  verification_status: string;
  is_busy: boolean;
  skill_category_ids: string[];
  current_lat: number;
  current_lng: number;
  service_radius_km: number;
  rating_avg: number;
  acceptance_rate: number;
  last_idle_since_ms: number; // earlier timestamp = idle longer = higher fairness boost
}

export interface RankedCandidate extends CandidateWorker {
  distance_km: number;
  eta_minutes: number;
  score: number;
}

const EARTH_RADIUS_KM = 6371;

function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Great-circle Haversine distance in kilometers.
 * Used in SQLite mode; PostGIS ST_DWithin / ST_Distance is used in Supabase Postgres.
 */
export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(EARTH_RADIUS_KM * c * 100) / 100;
}

/**
 * Filters eligible workers and ranks them by:
 * 1. Distance (primary - lower distance = better score)
 * 2. Rating (1-5)
 * 3. Acceptance rate (0-100)
 * 4. Fairness boost (idle longer gets a small priority boost)
 *
 * Returns top N candidates (default 5) sorted best-first (lowest composite penalty / highest score).
 */
export function rankCandidateWorkers(
  workers: CandidateWorker[],
  customerLat: number,
  customerLng: number,
  categoryId: string,
  nowMs: number = Date.now(),
  maxCandidates: number = 5,
  searchRadiusOverrideKm?: number
): RankedCandidate[] {
  const eligible: RankedCandidate[] = [];

  for (const w of workers) {
    if (!w.is_on_duty) continue;
    if (w.verification_status !== "approved") continue;
    if (w.is_busy) continue;
    if (!w.skill_category_ids.includes(categoryId)) continue;

    const distance_km = haversineKm(customerLat, customerLng, w.current_lat, w.current_lng);
    const effectiveRadius = searchRadiusOverrideKm ?? w.service_radius_km;
    if (distance_km > effectiveRadius) continue;

    // Estimated travel time assuming ~22 km/h urban Indian metro speed + 3 min prep
    const eta_minutes = Math.max(4, Math.round((distance_km / 22) * 60 + 3));

    // Composite score (higher is better):
    // - Distance dominates: -12 pts per km
    // - Rating adds up to +15 pts
    // - Acceptance rate adds up to +10 pts
    // - Fairness idle boost: up to +6 pts (1 pt per 30 mins idle, capped at 3 hours)
    const idleHours = Math.max(0, (nowMs - w.last_idle_since_ms) / (1000 * 60 * 60));
    const fairnessBoost = Math.min(6, idleHours * 2);
    const score =
      100 -
      distance_km * 12 +
      (w.rating_avg / 5) * 15 +
      (w.acceptance_rate / 100) * 10 +
      fairnessBoost;

    eligible.push({
      ...w,
      distance_km,
      eta_minutes,
      score: Math.round(score * 100) / 100,
    });
  }

  eligible.sort((a, b) => b.score - a.score);
  return eligible.slice(0, maxCandidates);
}
