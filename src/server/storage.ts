import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { getSupabaseAdmin, isSupabaseConfigured } from "../lib/supabase/server";

const MAX_BYTES = 10 * 1024 * 1024; // 10 MB per-file limit
const ALLOWED_MIME_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "application/pdf": ".pdf",
  "audio/webm": ".webm",
  "audio/ogg": ".ogg",
  "audio/mp4": ".m4a",
  "audio/mpeg": ".mp3",
};

/**
 * Validates a base64 Data URL upload, writes to local `public/uploads/<folder>/...`,
 * and mirrors to Supabase Storage when configured.
 */
export function saveBase64Upload(
  dataUrl: string,
  folder: "bookings" | "documents" | "avatars" | "voice"
): { url: string; encryptedRef: string } {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("Invalid file upload format. Expected base64 data URL.");
  }
  const mime = match[1].toLowerCase();
  const ext = ALLOWED_MIME_EXT[mime];
  if (!ext) {
    throw new Error(`Unsupported file type: ${mime}. Allowed: JPEG, PNG, WebP, PDF, Audio.`);
  }

  const buffer = Buffer.from(match[2], "base64");
  if (buffer.byteLength > MAX_BYTES) {
    throw new Error("File too large. Maximum allowed size is 5 MB.");
  }

  const filename = `${Date.now()}-${crypto.randomBytes(6).toString("hex")}${ext}`;
  const dir = path.resolve(process.cwd(), "public", "uploads", folder);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, filename), buffer);

  const encryptedRef = crypto.createHash("sha256").update(filename).digest("hex");

  // Fire-and-forget upload to Supabase Storage bucket when configured
  if (isSupabaseConfigured()) {
    const sb = getSupabaseAdmin()!;
    sb.storage
      .from(folder)
      .upload(filename, buffer, { contentType: mime, upsert: false })
      .then(({ error }) => {
        if (error) console.error(`[Supabase Storage] ${folder}/${filename}:`, error.message);
      });
  }

  return {
    url: `/uploads/${folder}/${filename}`,
    encryptedRef,
  };
}
