import crypto from "node:crypto";
import type { Server as SocketIOServer } from "socket.io";
import { getDb } from "./db";

let ioRef: SocketIOServer | null = null;

export function attachSocketServer(io: SocketIOServer): void {
  ioRef = io;
}

export interface NotifyPayload {
  userId: string;
  title: string;
  body: string;
  type?: "info" | "job" | "payment" | "alert" | "warranty";
  link?: string;
}

/**
 * Persists an in-app notification, pushes it live over Socket.IO,
 * and triggers clearly marked Web Push / SMS / WhatsApp placeholder hooks.
 */
export function sendNotification(payload: NotifyPayload): void {
  const db = getDb();
  const id = crypto.randomUUID();
  db.prepare(
    `INSERT INTO notifications (id, user_id, title, body, type, link)
     VALUES (?, ?, ?, ?, ?, ?)`
  ).run(id, payload.userId, payload.title, payload.body, payload.type || "info", payload.link || null);

  if (ioRef) {
    ioRef.to(`user:${payload.userId}`).emit("notification:new", {
      id,
      title: payload.title,
      body: payload.body,
      type: payload.type || "info",
      link: payload.link || null,
      created_at: new Date().toISOString(),
    });
  }

  // PLACEHOLDER HOOKS FOR PRODUCTION INTEGRATIONS
  triggerWebPushPlaceholder(payload);
  triggerSmsPlaceholder(payload);
  triggerWhatsAppPlaceholder(payload);
}

function triggerWebPushPlaceholder(payload: NotifyPayload): void {
  if (!process.env.VAPID_PRIVATE_KEY) return;
  // Production: fetch push_subscriptions for payload.userId and call web-push.sendNotification(...)
  console.log(`[WEB_PUSH_HOOK] user=${payload.userId} title="${payload.title}"`);
}

function triggerSmsPlaceholder(payload: NotifyPayload): void {
  if (!process.env.MSG91_API_KEY && !process.env.TWILIO_ACCOUNT_SID) return;
  // Production: call MSG91 / Twilio SMS API for critical OTP & booking updates
  console.log(`[SMS_HOOK] user=${payload.userId} body="${payload.body}"`);
}

function triggerWhatsAppPlaceholder(payload: NotifyPayload): void {
  if (!process.env.WHATSAPP_CLOUD_API_TOKEN) return;
  // Production: call Meta WhatsApp Cloud API template message for booking receipt & ETA
  console.log(`[WHATSAPP_HOOK] user=${payload.userId} body="${payload.body}"`);
}

export function triggerMaskedCallPlaceholder(bookingId: string, callerId: string, calleeId: string) {
  // Production: Integrate Exotel / Knowlarity / Twilio Proxy virtual number bridge
  console.log(`[MASKED_CALL_HOOK] booking=${bookingId} caller=${callerId} callee=${calleeId}`);
  return {
    maskedNumber: "+91-80-4568-XXXX",
    note: "Demo masked bridge active (Exotel/Twilio proxy placeholder for production).",
  };
}
