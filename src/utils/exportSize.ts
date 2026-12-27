/*
 * How large a picture this device can write, and what that does to a copy. Pure arithmetic: the
 * limit itself is `maxExportPixels()` in `platform.ts`.
 */

/**
 * The largest size with the same proportions that holds at most `maxPixels`. Rounded down, so the
 * result is never a row above the limit it was made for.
 */
export function fitPixels(width: number, height: number, maxPixels: number): { width: number; height: number } {
  const scale = Math.min(1, Math.sqrt(maxPixels / Math.max(1, width * height)));
  if (scale === 1) return { width, height };
  return { width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

export interface ExportSizeInput {
  /** The size of the picture the export draws from. */
  width: number;
  height: number;
  /** The width of the file itself when the picture above was made from it (a HEIC). */
  originalWidth?: number;
  /** The longest side the reader asked for; 0 keeps the size. */
  downscaleMax: number;
  maxPixels: number;
}

/**
 * The scale of the copy, and whether the device is the reason it is smaller than the photo.
 * A HEIC above the limit was already scaled to it while it was opened: the picture here fits, and
 * the copy is still smaller than the photo for the same reason — unless the reader asked for less.
 */
export function exportSize({ width, height, originalWidth, downscaleMax, maxPixels }: ExportSizeInput): {
  exportScale: number;
  platformCapped: boolean;
} {
  const longest = Math.max(width, height) || 1;
  const wanted = downscaleMax > 0 ? Math.min(1, downscaleMax / longest) : 1;
  const pixelCap = Math.sqrt(maxPixels / Math.max(1, width * height));
  const cappedOnOpen = originalWidth != null && originalWidth > width;
  return {
    exportScale: Math.min(wanted, pixelCap),
    platformCapped: pixelCap < wanted || (cappedOnOpen && wanted === 1)
  };
}
