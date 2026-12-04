/*
 * The few tags a batch reads from every file at once, before any photo is opened: the device, the
 * body serial number, the coordinates and the shot time. The same parser (`extractMetadataFromOriginal`)
 * and the same tag rules (`readCoreTags`) as the open photo, so a thumbnail and section 02 of one
 * photo cannot disagree. No pixels are decoded here and nothing is requested.
 */
import { readCoreTags } from '../hooks/useExifMetadata';
import type { PhotoFacts } from './batchCommon';
import { extractMetadataFromOriginal } from './heic';

/**
 * The camera body's number only. A lens serial repeats across bodies and `ImageUniqueID` is new for
 * every shot, so neither says «the same camera» — `SERIAL_KEYS` of the digital profile lists them
 * for another purpose (a file that carries any identifier at all).
 */
const BODY_SERIAL_KEYS = ['BodySerialNumber', 'SerialNumber', 'CameraSerialNumber', 'InternalSerialNumber'];

function lowerFirst(key: string): string {
  return key.charAt(0).toLowerCase() + key.slice(1);
}

function text(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed || null;
}

export function pickBodySerial(...records: Array<Record<string, unknown> | undefined>): string | null {
  for (const record of records) {
    if (!record) continue;
    for (const key of BODY_SERIAL_KEYS) {
      const found = text(record[key]) ?? text(record[lowerFirst(key)]);
      if (found) return found;
    }
  }
  return null;
}

export async function readPhotoFacts(file: File): Promise<PhotoFacts> {
  const { exifData, xmpData, gpsRaw, rawDates } = await extractMetadataFromOriginal(file);
  const exifRecord = exifData ?? {};
  const xmpRecord = xmpData ?? {};
  const core = readCoreTags(exifRecord, xmpRecord, gpsRaw, rawDates);
  return {
    make: text(core.cameraMake),
    model: text(core.cameraModel),
    serial: pickBodySerial(exifRecord, xmpRecord),
    gps: core.gps ? { lat: core.gps.lat, lon: core.gps.lon } : null,
    shotLocal: core.shot?.local ?? null,
    utcOffset: core.shot?.utcOffset ?? null
  };
}
