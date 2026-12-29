export interface CompressedImageResult {
  fileName: string;
  base64: string;
  dataUrl: string;
  mimeType: string;
  originalBytes: number;
  compressedBytes: number;
  width: number;
  height: number;
}

export function sanitizeImageFilename(
  originalName: string,
  targetExt: string
): string {
  const base = originalName
    .replace(/\.[^.]+$/, "")
    .toLowerCase()
    .replace(/[^a-z0-9-_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return `${base || `image-${Date.now()}`}${targetExt}`;
}

export async function compressImageInBrowser(
  file: File,
  options?: {
    maxDimension?: number;
    quality?: number;
    preferFormat?: "webp" | "jpeg";
  }
): Promise<CompressedImageResult> {
  const maxDim = options?.maxDimension ?? 1920;
  const quality = options?.quality ?? 0.84;
  const preferFormat = options?.preferFormat ?? "webp";

  // SVG passes through without rasterization
  if (file.type === "image/svg+xml") {
    const text = await file.text();
    const b64 = btoa(unescape(encodeURIComponent(text)));
    return {
      fileName: sanitizeImageFilename(file.name, ".svg"),
      base64: b64,
      dataUrl: `data:image/svg+xml;base64,${b64}`,
      mimeType: "image/svg+xml",
      originalBytes: file.size,
      compressedBytes: text.length,
      width: 0,
      height: 0,
    };
  }

  const bitmapUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error(`Failed to decode image ${file.name}`));
      el.src = bitmapUrl;
    });

    let width = img.naturalWidth;
    let height = img.naturalHeight;
    if (width > maxDim || height > maxDim) {
      const ratio = Math.min(maxDim / width, maxDim / height);
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("2D Canvas context unavailable");
    }
    ctx.drawImage(img, 0, 0, width, height);

    const mimeType = preferFormat === "jpeg" ? "image/jpeg" : "image/webp";
    const ext = preferFormat === "jpeg" ? ".jpeg" : ".webp";
    let dataUrl = canvas.toDataURL(mimeType, quality);

    // Fallback to JPEG if browser didn't encode WebP
    const actualMime = dataUrl.startsWith("data:image/webp")
      ? "image/webp"
      : "image/jpeg";
    const actualExt = actualMime === "image/webp" ? ".webp" : ".jpeg";
    if (actualMime !== mimeType) {
      dataUrl = canvas.toDataURL("image/jpeg", quality);
    }

    const base64 = dataUrl.split(",")[1] || "";
    const compressedBytes = Math.round((base64.length * 3) / 4);

    return {
      fileName: sanitizeImageFilename(file.name, ext === actualExt ? ext : actualExt),
      base64,
      dataUrl,
      mimeType: actualMime,
      originalBytes: file.size,
      compressedBytes,
      width,
      height,
    };
  } finally {
    URL.revokeObjectURL(bitmapUrl);
  }
}
