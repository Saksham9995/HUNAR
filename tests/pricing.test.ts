import { describe, it } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import {
  calculateCancellationFee,
  calculatePriceBreakdown,
  computeCouponDiscount,
} from "../src/server/pricing";
import { verifyRazorpaySignature } from "../src/server/razorpay";

describe("Pricing & Money Engine", () => {
  it("calculates itemized final bill, 5% GST, and 15% commission accurately", () => {
    const bill = calculatePriceBreakdown({
      visitCharge: 99,
      approvedWorkCharge: 201,
      materialsCharge: 100,
      discountAmount: 50,
      tipAmount: 30,
      commissionPct: 15,
    });

    // subtotal = 99 + 201 + 100 = 400
    assert.equal(bill.subtotal, 400);
    assert.equal(bill.discount_amount, 50);
    // taxable = 350 -> 5% GST = 18
    assert.equal(bill.gst_amount, 18);
    // total = 350 + 18 + 30 tip = 398
    assert.equal(bill.total_amount, 398);
    // commission 15% on (99 + 201 = 300) = 45
    assert.equal(bill.commission_amount, 45);
    // worker net = 300 + 100 - 45 + 30 = 385
    assert.equal(bill.worker_net_earning, 385);
  });

  it("enforces tiered cancellation fees", () => {
    assert.equal(calculateCancellationFee("matching", 99).fee, 0);
    assert.equal(calculateCancellationFee("accepted", 99).fee, 49);
    assert.equal(calculateCancellationFee("on_the_way", 99).workerCompensation, 49);
    assert.equal(calculateCancellationFee("arrived", 99).fee, 99);
    assert.throws(() => calculateCancellationFee("work_started", 99));
  });

  it("applies flat and percentage coupons with minimum order and cap", () => {
    assert.equal(
      computeCouponDiscount(300, {
        discount_type: "percent",
        discount_value: 20,
        max_discount: 150,
        min_order: 199,
        is_active: true,
      }),
      60
    );
    assert.equal(
      computeCouponDiscount(120, {
        discount_type: "flat",
        discount_value: 50,
        max_discount: 50,
        min_order: 149,
        is_active: true,
      }),
      0
    );
  });

  it("verifies valid Razorpay HMAC-SHA256 signatures and rejects tampered ones", () => {
    process.env.RAZORPAY_KEY_SECRET = "test_secret_123";
    const sig = crypto
      .createHmac("sha256", "test_secret_123")
      .update("order_test_1|pay_test_1")
      .digest("hex");
    assert.equal(
      verifyRazorpaySignature({ orderId: "order_test_1", paymentId: "pay_test_1", signature: sig }),
      true
    );
    assert.equal(
      verifyRazorpaySignature({ orderId: "order_test_1", paymentId: "pay_test_1", signature: "bad_sig".padEnd(64, "0") }),
      false
    );
    delete process.env.RAZORPAY_KEY_SECRET;
  });
});
