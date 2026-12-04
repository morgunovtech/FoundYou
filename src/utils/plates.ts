import type { BoundingBox } from '../types/detection';
import type { OCRRegion, OCRResult } from '../hooks/useOCR';

/**
 * Licence-plate candidates without a plate model: the OCR regions that read like a plate
 * (letters + digits, plate-shaped box) and the OCR regions that sit on a detected vehicle.
 * Precision over recall — a token is only a plate when the text pattern or the vehicle
 * position says so, never on shape alone.
 */
export interface PlateCandidate {
  x: number;
  y: number;
  width: number;
  height: number;
  /** Normalised text (Latin uppercase, no separators). */
  text: string;
  confidence: number;
  /** What made this region a candidate. */
  source: 'pattern' | 'vehicle' | 'both';
}

const VEHICLE_LABELS = new Set(['car', 'truck', 'bus', 'motorcycle']);
const MIN_VEHICLE_SCORE = 0.4;

/** Cyrillic letters that plates share with the Latin alphabet, mapped to their Latin twins. */
const CYRILLIC_TWINS: Record<string, string> = {
  А: 'A',
  В: 'B',
  Е: 'E',
  К: 'K',
  М: 'M',
  Н: 'H',
  О: 'O',
  Р: 'P',
  С: 'C',
  Т: 'T',
  У: 'Y',
  Х: 'X'
};

export function normalizePlateText(text: string): string {
  return text
    .toUpperCase()
    .replace(/[А-Я]/g, (ch) => CYRILLIC_TWINS[ch] ?? ch)
    .replace(/[\s\-.·_|:]/g, '');
}

/**
 * A plate-like token: 5–9 Latin letters and digits, at least two digits and one letter,
 * no lowercase and nothing else. Dates, prices, phone numbers (digits only) and words
 * (letters only) never pass.
 */
export function looksLikePlate(text: string): boolean {
  const normalized = normalizePlateText(text);
  if (normalized.length < 5 || normalized.length > 9) return false;
  if (!/^[A-Z0-9]+$/.test(normalized)) return false;
  const digits = (normalized.match(/\d/g) ?? []).length;
  const letters = normalized.length - digits;
  return digits >= 2 && letters >= 1;
}

function aspect(region: { width: number; height: number }): number {
  return region.height > 0 ? region.width / region.height : 0;
}

function isPlateShaped(region: OCRRegion, image?: { width: number; height: number }): boolean {
  const ratio = aspect(region);
  if (ratio < 1.8 || ratio > 9) return false;
  if (image && image.height > 0 && region.height > image.height * 0.2) return false;
  return true;
}

function onVehicle(region: OCRRegion, vehicles: BoundingBox[]): boolean {
  const cx = region.x + region.width / 2;
  const cy = region.y + region.height / 2;
  return vehicles.some((v) => {
    if (cx < v.x || cx > v.x + v.width) return false;
    // Plates sit on the lower two thirds of a vehicle box; a roof sign or a billboard behind the car does not.
    return cy >= v.y + v.height * 0.3 && cy <= v.y + v.height;
  });
}

/** A piece of a plate read as a word of its own: up to four capitals or digits. */
const PLATE_PIECE_RE = /^[A-Z0-9]{1,4}$/;
/** Pieces of one plate stand closer than this many of their own heights, and are about as tall as each other. */
const PIECE_MAX_GAP_HEIGHTS = 1.2;
const PIECE_HEIGHT_RATIO = 1.6;

function isPiece(region: OCRRegion): boolean {
  return region.text === region.text.toUpperCase() && PLATE_PIECE_RE.test(normalizePlateText(region.text));
}

function sameRow(a: OCRRegion, b: OCRRegion): boolean {
  const tall = Math.max(a.height, b.height);
  const short = Math.min(a.height, b.height);
  if (short <= 0 || tall / short > PIECE_HEIGHT_RATIO) return false;
  return Math.abs(a.y + a.height / 2 - (b.y + b.height / 2)) <= short * 0.5;
}

/**
 * A plate Tesseract read in pieces — «01», «A123», «BC» — put back together.
 *
 * Only a whole group counts: two to four short pieces standing in a row with nothing else close
 * to either end, whose joined text passes `looksLikePlate` by itself. A piece of a sentence is
 * never taken out of it, so «дом 12 А» or a line of a table does not become a plate.
 */
export function joinPlatePieces(regions: OCRRegion[]): OCRRegion[] {
  const row = [...regions].sort((a, b) => a.x - b.x);
  const used = new Set<OCRRegion>();
  const joined: OCRRegion[] = [];
  for (const start of row) {
    if (used.has(start)) continue;
    const group = [start];
    used.add(start);
    for (;;) {
      const last = group[group.length - 1];
      const next = row.find(
        (candidate) =>
          !used.has(candidate) &&
          sameRow(last, candidate) &&
          candidate.x >= last.x + last.width - last.height * 0.2 &&
          candidate.x - (last.x + last.width) <= Math.max(last.height, candidate.height) * PIECE_MAX_GAP_HEIGHTS
      );
      if (!next) break;
      group.push(next);
      used.add(next);
    }
    if (group.length < 2 || group.length > 4 || !group.every(isPiece)) continue;
    const text = group.map((piece) => piece.text).join('');
    if (!looksLikePlate(text)) continue;
    const x = Math.min(...group.map((piece) => piece.x));
    const y = Math.min(...group.map((piece) => piece.y));
    joined.push({
      text,
      x,
      y,
      width: Math.max(...group.map((piece) => piece.x + piece.width)) - x,
      height: Math.max(...group.map((piece) => piece.y + piece.height)) - y,
      confidence: Math.min(...group.map((piece) => piece.confidence))
    });
  }
  return joined;
}

/**
 * The layouts of the registration plates of Russia, Uzbekistan, Kazakhstan, Kyrgyzstan, Ukraine
 * and Belarus, on the normalised text: where each letter and each digit stands. Narrower than
 * `looksLikePlate` on purpose — a booking reference («QX7M4P», «R7TQ4N») fits none of them.
 */
const PLATE_LAYOUTS = [
  /^[ABEKMHOPCTYX]\d{3}[ABEKMHOPCTYX]{2}\d{2,3}$/, // RU: A123BC77
  /^\d{2}[A-Z]\d{3}[A-Z]{2}$/, // UZ, a person's: 01A123BC
  /^\d{5}[A-Z]{3}$/, // UZ, a company's, and KG: 01123ABC
  /^\d{3}[A-Z]{2,3}\d{2}$/, // KZ: 123ABC01
  /^[A-Z]{2}\d{4}[A-Z]{2}$/, // UA: AA1234BB
  /^\d{4}[A-Z]{2}\d$/ // BY: 1234AB7
];

export function hasPlateLayout(text: string): boolean {
  const normalized = normalizePlateText(text);
  return PLATE_LAYOUTS.some((layout) => layout.test(normalized));
}

export function findPlateCandidates(
  ocr: OCRResult | null | undefined,
  detections: BoundingBox[],
  image?: { width: number; height: number },
  /**
   * On a screen capture (a PNG or a file named like a screenshot) a token of letters and digits
   * is as likely a booking reference, a promo code or an order number: on the bench the booking
   * code «QX7M4P» of a drawn screen came back a plate. Off a detected vehicle the loose pattern
   * is therefore not enough there and the token must have the layout of a real plate
   * (`PLATE_LAYOUTS`) — so a plate in a screenshot of a listing, or in a photo saved as PNG, is
   * still found and still blurred when the vehicle itself is cropped out or missed.
   */
  options: { screenLike?: boolean } = {}
): PlateCandidate[] {
  if (!ocr || ocr.regions.length === 0) return [];
  const vehicles = detections.filter((d) => VEHICLE_LABELS.has(d.label) && d.score >= MIN_VEHICLE_SCORE);
  const out: PlateCandidate[] = [];
  for (const region of [...ocr.regions, ...joinPlatePieces(ocr.regions)]) {
    if (!isPlateShaped(region, image)) continue;
    const text = normalizePlateText(region.text);
    const pattern = looksLikePlate(region.text) && (!options.screenLike || hasPlateLayout(region.text));
    // On a vehicle Tesseract often misreads the plate, so any short alphanumeric token counts there.
    const vehicle =
      vehicles.length > 0 &&
      onVehicle(region, vehicles) &&
      text.length >= 3 &&
      /\d/.test(text) &&
      /^[A-Z0-9]+$/.test(text);
    if (!vehicle && !pattern) continue;
    out.push({
      x: region.x,
      y: region.y,
      width: region.width,
      height: region.height,
      text,
      confidence: region.confidence,
      source: pattern && vehicle ? 'both' : pattern ? 'pattern' : 'vehicle'
    });
  }
  return out;
}
