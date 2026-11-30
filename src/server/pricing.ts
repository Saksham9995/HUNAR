import type { BookingStatus, PriceBreakdown } from "../lib/types";

export interface CalculateBillInput {
  visitCharge: number;
  approvedWorkCharge: number;
  materialsCharge?: number;
  discountAmount?: number;
  tipAmount?: number;
  cancellationFee?: number;
  commissionPct?: number; // default 15%
  gstRate?: number; // default 5% on service subtotal
}

/**
 * Calculates an itemized transparent bill for a Hunar job.
 * Final bill = visit charge + approved work charge + materials - discount + GST + tip.
 * Platform commission (default 15%) applies to labour/visit charges (not materials or tip).
 */
export function calculatePriceBreakdown(input: CalculateBillInput): PriceBreakdown {
  const visit_charge = Math.max(0, Math.round(input.visitCharge));
  const approved_work_charge = Math.max(0, Math.round(input.approvedWorkCharge));
  const materials_charge = Math.max(0, Math.round(input.materialsCharge ?? 0));
  const tip_amount = Math.max(0, Math.round(input.tipAmount ?? 0));
  const cancellation_fee = Math.max(0, Math.round(input.cancellationFee ?? 0));
  const commission_pct = input.commissionPct ?? 15;
  const gstRate = input.gstRate ?? 0.05;

  const subtotal = visit_charge + approved_work_charge + materials_charge;
  const discount_amount = Math.min(subtotal, Math.max(0, Math.round(input.discountAmount ?? 0)));
  const taxable = Math.max(0, subtotal - discount_amount);
  const gst_amount = Math.round(taxable * gstRate);
  const total_amount = taxable + gst_amount + tip_amount;

  const commissionBase = visit_charge + approved_work_charge;
  const commission_amount = Math.round((commissionBase * commission_pct) / 100);
  const worker_net_earning = Math.max(
    0,
    visit_charge + approved_work_charge + materials_charge - commission_amount + tip_amount
  );

  return {
    visit_charge,
    approved_work_charge,
    materials_charge,
    subtotal,
    discount_amount,
    gst_amount,
    tip_amount,
    cancellation_fee,
    total_amount,
    commission_pct,
    commission_amount,
    worker_net_earning,
  };
}

/**
 * Cancellation policy:
 * - Free before worker accepts (requested, matching, no_worker_found)
 * - ₹49 (or 50% of visit charge, min ₹29) once worker accepted or is on the way (compensated to worker)
 * - Full visit charge if worker has already arrived
 */
export function calculateCancellationFee(
  status: BookingStatus,
  visitCharge: number
): { fee: number; workerCompensation: number; reason: string } {
  if (status === "requested" || status === "matching" || status === "no_worker_found") {
    return { fee: 0, workerCompensation: 0, reason: "Free cancellation before worker accepts" };
  }
  if (status === "accepted" || status === "on_the_way") {
    const fee = Math.max(29, Math.min(49, Math.round(visitCharge * 0.5)));
    return {
      fee,
      workerCompensation: fee,
      reason: "Worker was already dispatched; fee compensates their travel",
    };
  }
  if (status === "arrived") {
    return {
      fee: visitCharge,
      workerCompensation: visitCharge,
      reason: "Worker arrived at location; visit charge applies",
    };
  }
  throw new Error(`Cannot cancel booking in status: ${status}`);
}

/**
 * Apply coupon calculation (flat or percent with max cap).
 */
export function computeCouponDiscount(
  subtotal: number,
  coupon: {
    discount_type: "flat" | "percent";
    discount_value: number;
    max_discount: number;
    min_order: number;
    is_active: boolean;
  }
): number {
  if (!coupon.is_active || subtotal < coupon.min_order) return 0;
  if (coupon.discount_type === "flat") {
    return Math.min(subtotal, coupon.discount_value, coupon.max_discount);
  }
  const pct = Math.round((subtotal * coupon.discount_value) / 100);
  return Math.min(subtotal, pct, coupon.max_discount);
}
