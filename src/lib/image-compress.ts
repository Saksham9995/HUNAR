/**
 * Compresses an uploaded image File to a lightweight JPEG Data URL (max 1280px, ~150KB)
 * so uploads work reliably on slow 4G and never hit server payload limits.
 * Non-image files (e.g. PDF) are read directly as base64.
 */
export function fileToCompressedDataUrl(file: File, maxDim = 1280, quality = 0.8): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Failed to read file"));
    reader.onload = () => {
      const raw = String(reader.result || "");
      if (!file.type.startsWith("image/")) {
        resolve(raw);
        return;
      }
      const img = new Image();
      img.onerror = () => resolve(raw);
      img.onload = () => {
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(raw);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = raw;
    };
    reader.readAsDataURL(file);
  });
}

export async function safeParseJsonResponse(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return {
      error:
        res.status === 413
          ? "Uploaded files are too large. Please choose smaller photos."
          : `Server returned status ${res.status}. Please try again.`,
    };
  }
}
