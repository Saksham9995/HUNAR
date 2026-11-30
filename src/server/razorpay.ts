import crypto from "node:crypto";

export function getRazorpayKeyId(): string | undefined {
  const v = process.env.NEXT_PUBLIC_RAZORPAY_KEY_ID || process.env.RAZORPAY_KEY_ID;
  return v && !v.startsWith("paste_") ? v.trim() : undefined;
}

export function getRazorpayKeySecret(): string | undefined {
  const v = process.env.RAZORPAY_KEY_SECRET;
  return v && !v.startsWith("paste_") ? v.trim() : undefined;
}

export function isRazorpayConfigured(): boolean {
  return Boolean(getRazorpayKeyId() && getRazorpayKeySecret());
}

export interface CreateRazorpayOrderResult {
  mode: "razorpay" | "simulator";
  keyId: string | null;
  orderId: string;
  amountPaise: number;
  currency: "INR";
}

/**
 * Creates a Razorpay Order using the official REST API when keys are set in .env.local.
 * Falls back cleanly to a local Test Mode simulator order when keys are blank.
 */
export async function createRazorpayOrder(params: {
  amountInr: number;
  receipt: string;
  notes?: Record<string, string>;
}): Promise<CreateRazorpayOrderResult> {
  const amountPaise = Math.max(100, Math.round(params.amountInr * 100));
  const keyId = getRazorpayKeyId();
  const keySecret = getRazorpayKeySecret();

  if (!keyId || !keySecret) {
    return {
      mode: "simulator",
      keyId: null,
      orderId: `order_hunar_sim_${Date.now()}`,
      amountPaise,
      currency: "INR",
    };
  }

  const authHeader = Buffer.from(`${keyId}:${keySecret}`).toString("base64");
  const resp = await fetch("https://api.razorpay.com/v1/orders", {
    method: "POST",
    headers: {
      Authorization: `Basic ${authHeader}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      amount: amountPaise,
      currency: "INR",
      receipt: params.receipt.slice(0, 40),
      notes: params.notes || {},
    }),
  });

  const data = (await resp.json()) as { id?: string; error?: { description?: string } };
  if (!resp.ok || !data.id) {
    throw new Error(data.error?.description || `Razorpay Order API error (${resp.status})`);
  }

  return {
    mode: "razorpay",
    keyId,
    orderId: data.id,
    amountPaise,
    currency: "INR",
  };
}

/**
 * Verifies Razorpay Checkout payment signature using HMAC-SHA256.
 */
export function verifyRazorpaySignature(params: {
  orderId: string;
  paymentId: string;
  signature: string;
}): boolean {
  const secret = getRazorpayKeySecret();
  if (!secret) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(`${params.orderId}|${params.paymentId}`)
    .digest("hex");

  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(params.signature.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

/**
 * Verifies Razorpay Webhook signature (x-razorpay-signature header).
 */
export function verifyRazorpayWebhookSignature(rawBody: string, signature: string): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return false;
  const expected = crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
  const a = Buffer.from(expected, "utf8");
  const b = Buffer.from(signature.trim(), "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}
