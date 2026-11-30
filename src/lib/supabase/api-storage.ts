import crypto from "node:crypto";
import { getSupabaseAdmin } from "./server";

export type UploadFolder = "bookings" | "documents" | "avatars" | "voice";

const ALLOWED_MIME = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
  "audio/webm",
  "audio/ogg",
  "audio/mpeg",
]);

function extFromMime(mime: string): string {
  switch (mime) {
    case "image/png":
      return ".png";
    case "image/webp":
      return ".webp";
    case "application/pdf":
      return ".pdf";
    case "audio/webm":
      return ".webm";
    case "audio/ogg":
      return ".ogg";
    case "audio/mpeg":
      return ".mp3";
    default:
      return ".jpg";
  }
}

/**
 * Validates base64 data URL (max 5MB) and uploads directly to Supabase Storage.
 * Public buckets return a direct CDN URL; private documents bucket returns `/api/files?...` proxy URL.
 */
export async function uploadBase64ToSupabase(
  dataUrl: string,
  folder: UploadFolder
): Promise<{ url: string; path: string; mime: string }> {
  const match = dataUrl.match(/^data:([^;]+);base64,(.+)$/);
  if (!match) {
    throw new Error("Invalid file data URL format.");
  }

  const mime = match[1].toLowerCase();
  if (!ALLOWED_MIME.has(mime)) {
    throw new Error(`Unsupported file type: ${mime}`);
  }

  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error("File size exceeds 5 MB limit.");
  }

  const filename = `${Date.now()}-${crypto.randomUUID().slice(0, 8)}${extFromMime(mime)}`;
  const sb = getSupabaseAdmin();
  if (!sb) {
    throw new Error("Supabase Storage is not configured.");
  }

  const { error } = await sb.storage.from(folder).upload(filename, buffer, {
    contentType: mime,
    upsert: true,
  });

  if (error) {
    throw new Error(`Storage upload failed: ${error.message}`);
  }

  if (folder === "documents") {
    return {
      url: `/api/files?bucket=documents&path=${encodeURIComponent(filename)}`,
      path: filename,
      mime,
    };
  }

  const { data } = sb.storage.from(folder).getPublicUrl(filename);
  return {
    url: data.publicUrl,
    path: filename,
    mime,
  };
}
