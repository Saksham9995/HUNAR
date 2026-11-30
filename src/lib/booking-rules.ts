import type { BookingStatus } from "./types";

/**
 * Valid booking state transitions enforced across the API and tested in unit tests.
 */
export const ALLOWED_TRANSITIONS: Record<BookingStatus, BookingStatus[]> = {
  requested: ["matching", "accepted", "cancelled", "no_worker_found"],
  matching: ["accepted", "cancelled", "no_worker_found"],
  accepted: ["on_the_way", "cancelled"],
  on_the_way: ["arrived", "cancelled"],
  arrived: ["work_started", "cancelled"],
  work_started: ["completed"],
  completed: [],
  cancelled: [],
  no_worker_found: ["matching", "cancelled"],
};

export function canTransitionBookingStatus(from: BookingStatus, to: BookingStatus): boolean {
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertBookingTransition(from: BookingStatus, to: BookingStatus): void {
  if (!canTransitionBookingStatus(from, to)) {
    throw new Error(`Invalid booking status transition: ${from} -> ${to}`);
  }
}

export const ACTIVE_WORKER_BOOKING_STATUSES: BookingStatus[] = [
  "accepted",
  "on_the_way",
  "arrived",
  "work_started",
];

export const BOOKING_TIMELINE_ORDER: BookingStatus[] = [
  "accepted",
  "on_the_way",
  "arrived",
  "work_started",
  "completed",
];
