export type UserRole = "customer" | "worker" | "admin";
export type VerificationStatus = "draft" | "pending" | "approved" | "rejected";
export type BookingStatus =
  | "requested"
  | "matching"
  | "accepted"
  | "on_the_way"
  | "arrived"
  | "work_started"
  | "completed"
  | "cancelled"
  | "no_worker_found";

export type PaymentMethod = "upi" | "card" | "cash";
export type PaymentStatus = "pending" | "authorized" | "paid" | "refunded" | "failed";
export type QuoteStatus = "pending" | "approved" | "rejected";

export interface UserDTO {
  id: string;
  phone: string;
  email?: string | null;
  name: string;
  role: UserRole;
  can_act_as_worker: boolean;
  preferred_language: string;
  avatar_url?: string | null;
  is_blocked: boolean;
}

export interface CategoryDTO {
  id: string;
  slug: string;
  name_en: string;
  name_hi: string;
  icon: string;
  description_en: string;
  description_hi: string;
  commission_pct: number;
  surge_multiplier: number;
  is_active: boolean;
  sub_services?: SubServiceDTO[];
}

export interface SubServiceDTO {
  id: string;
  category_id: string;
  slug: string;
  name_en: string;
  name_hi: string;
  visit_charge: number;
  min_estimate: number;
  max_estimate: number;
  city: string;
  is_active: boolean;
}

export interface WorkerSummaryDTO {
  user_id: string;
  name: string;
  phone_masked: string;
  avatar_url?: string | null;
  age?: number;
  city: string;
  area_name: string;
  languages_spoken: string[];
  experience_years: number;
  verification_status: VerificationStatus;
  is_police_verified: boolean;
  is_top_rated: boolean;
  is_on_duty: boolean;
  current_lat: number;
  current_lng: number;
  service_radius_km: number;
  rating_avg: number;
  jobs_completed: number;
  acceptance_rate: number;
  cancellation_rate: number;
  distance_km?: number;
  eta_minutes?: number;
  skills?: string[];
}

export interface PriceBreakdown {
  visit_charge: number;
  approved_work_charge: number;
  materials_charge: number;
  subtotal: number;
  discount_amount: number;
  gst_amount: number;
  tip_amount: number;
  cancellation_fee: number;
  total_amount: number;
  commission_pct: number;
  commission_amount: number;
  worker_net_earning: number;
}
