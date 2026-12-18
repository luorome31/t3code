import { BOT_AVATAR_MAX_CHARS } from "@t3tools/contracts";

export const BOT_AVATAR_IMAGE_MAX_BYTES = 8 * 1024 * 1024;

const ALLOWED_RASTER_MIME_TYPES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);

export interface SquareCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly size: number;
}

export function computeSquareCropRect(width: number, height: number): SquareCropRect {
  const safeWidth = Math.max(1, Math.floor(width));
  const safeHeight = Math.max(1, Math.floor(height));
  const size = Math.min(safeWidth, safeHeight);
  return {
    sx: Math.floor((safeWidth - size) / 2),
    sy: Math.floor((safeHeight - size) / 2),
    size,
  };
}

export function validateAvatarImageFile(
  file: Pick<File, "type" | "size">,
): "unsupported_type" | "too_large" | null {
  const normalizedType = file.type.trim().toLowerCase();
  if (!ALLOWED_RASTER_MIME_TYPES.has(normalizedType)) {
    return "unsupported_type";
  }
  if (file.size > BOT_AVATAR_IMAGE_MAX_BYTES) {
    return "too_large";
  }
  return null;
}

function loadImageElement(objectUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not decode the selected image."));
    img.src = objectUrl;
  });
}

function renderSquareDataUrl(
  image: HTMLImageElement,
  crop: SquareCropRect,
  targetSize: number,
  mimeType: "image/webp" | "image/png",
  quality?: number,
): string {
  const canvas = document.createElement("canvas");
  canvas.width = targetSize;
  canvas.height = targetSize;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context is unavailable.");
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.clearRect(0, 0, targetSize, targetSize);
  ctx.drawImage(image, crop.sx, crop.sy, crop.size, crop.size, 0, 0, targetSize, targetSize);
  return quality === undefined ? canvas.toDataURL(mimeType) : canvas.toDataURL(mimeType, quality);
}

/**
 * Loads a raster image file, center-crops it to a square, downscales to 256×256
 * (falling back to 192×192 if needed), and returns a base64 WebP or PNG data URL
 * guaranteed to fit within `BOT_AVATAR_MAX_CHARS`.
 */
export async function cropImageFileToAvatarDataUrl(file: File): Promise<string> {
  const validationIssue = validateAvatarImageFile(file);
  if (validationIssue === "unsupported_type") {
    throw new Error("Choose a PNG, JPEG, WebP, or GIF image.");
  }
  if (validationIssue === "too_large") {
    throw new Error("Image must be 8 MB or smaller.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const image = await loadImageElement(objectUrl);
    const width = image.naturalWidth || image.width;
    const height = image.naturalHeight || image.height;
    if (width <= 0 || height <= 0) {
      throw new Error("The selected image has invalid dimensions.");
    }
    const crop = computeSquareCropRect(width, height);

    const attempts: ReadonlyArray<{
      readonly size: number;
      readonly mime: "image/webp" | "image/png";
      readonly quality?: number;
    }> = [
      { size: 256, mime: "image/webp", quality: 0.86 },
      { size: 256, mime: "image/webp", quality: 0.72 },
      { size: 192, mime: "image/webp", quality: 0.78 },
      { size: 192, mime: "image/png" },
      { size: 128, mime: "image/png" },
    ];

    for (const attempt of attempts) {
      const dataUrl = renderSquareDataUrl(image, crop, attempt.size, attempt.mime, attempt.quality);
      if (dataUrl.length <= BOT_AVATAR_MAX_CHARS) {
        return dataUrl;
      }
    }

    throw new Error("Cropped image is still too large to store as an avatar.");
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
