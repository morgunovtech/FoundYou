/*
 * A batch of photos: what is taken, the two facts shown under a thumbnail, and what several files
 * say together that no single one does — the same camera, how many places, how long between the
 * first shot and the last. Pure: every function here takes the tags already read from the files
 * (`utils/photoFacts.ts`) and returns data, never text and never a verdict. What a file does not
 * carry is absent from the answer rather than filled in.
 */
import { parseWallClock, wallClockAsUtcDate } from './format';

/**
 * A copy the two batch buttons hand over by themselves: it was made, and every blur that was asked
 * for had something to work from. A copy whose reading failed (the model did not load, OCR threw)
 * is kept in the list with the line that says so and its own button — for one photo the reader
 * saw that line before pressing; in a batch it is known only after the walk, so the first
 * hand-over must not carry the copy past it.
 */
export function isHandoverReady(entry: { file: File | null; unread: readonly unknown[] }): boolean {
  return entry.file !== null && entry.unread.length === 0;
}

/** The copies of a finished walk: the ones the two buttons hand over, and how many wait for their own button. */
export function splitHandover(entries: ReadonlyArray<{ file: File | null; unread: readonly unknown[] }>): {
  files: File[];
  held: number;
} {
  const files: File[] = [];
  let held = 0;
  for (const entry of entries) {
    if (!entry.file) continue;
    if (isHandoverReady(entry)) files.push(entry.file);
    else held += 1;
  }
  return { files, held };
}

/** How many photos one batch holds. Heavy passes run for the open photo only, so the cap is about the page, not memory. */
export const MAX_BATCH_FILES = 5;

export interface BatchPick {
  taken: File[];
  /** Images left out because the batch was already full. */
  overLimit: number;
  /** Files left out because they are not images at all. */
  notImages: number;
}

/** The first `max` images of a selection, in the order given, with a count of what was left out and why. */
export function pickBatch(
  files: readonly File[],
  looksLikeImage: (file: File) => boolean,
  max: number = MAX_BATCH_FILES
): BatchPick {
  const images = files.filter(looksLikeImage);
  const taken = images.slice(0, max);
  return { taken, overLimit: images.length - taken.length, notImages: files.length - images.length };
}

/** The few tags a batch reads from every file at once. `null` is «the file does not say». */
export interface PhotoFacts {
  make: string | null;
  model: string | null;
  /** The camera body's serial number, as written. Phones do not write one. */
  serial: string | null;
  gps: { lat: number; lon: number } | null;
  /** The shot time as the camera wrote it, `YYYY-MM-DDTHH:mm:ss`, no zone. */
  shotLocal: string | null;
  /** `+05:00` when the file carries an offset tag; null when it does not. */
  utcOffset: string | null;
}

export const EMPTY_FACTS: PhotoFacts = {
  make: null,
  model: null,
  serial: null,
  gps: null,
  shotLocal: null,
  utcOffset: null
};

/** «Apple iPhone 15 Pro»; a model that already opens with its maker («Canon EOS R6») is left as it is. */
export function deviceLabel(facts: Pick<PhotoFacts, 'make' | 'model'>): string | null {
  const make = facts.make?.trim() || null;
  const model = facts.model?.trim() || null;
  if (!model) return make;
  if (!make) return model;
  return model.toLowerCase().startsWith(make.toLowerCase()) ? model : `${make} ${model}`;
}

export type StripFact = { kind: 'gps' } | { kind: 'device'; label: string } | { kind: 'date'; local: string };

/** The facts under a thumbnail, two at most: coordinates first, then the device, then the date. Empty when the file carries none of them. */
export function stripFacts(facts: PhotoFacts): StripFact[] {
  const out: StripFact[] = [];
  if (facts.gps) out.push({ kind: 'gps' });
  const device = deviceLabel(facts);
  if (device) out.push({ kind: 'device', label: device });
  if (facts.shotLocal) out.push({ kind: 'date', local: facts.shotLocal });
  return out.slice(0, 2);
}

/** 4 decimals ≈ 11 m: the rounding `useGeoContext` applies before a request, so «one place» means the same in both. */
export function roundPlace(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export interface BatchPlace {
  lat: number;
  lon: number;
  /** 1-based positions in the batch. */
  photos: number[];
}

export interface BatchCommon {
  total: number;
  /** A device written in two or more photos. The same model is not proof of the same device; a serial number is. */
  devices: Array<{ label: string; photos: number[] }>;
  /** A body serial number written in two or more photos. */
  serials: Array<{ serial: string; photos: number[] }>;
  /** Present when at least one photo carries coordinates. */
  places: {
    /** Positions of the photos with coordinates. */
    photos: number[];
    distinct: BatchPlace[];
    /** Between the two rounded points furthest apart, in metres; null with fewer than two places. */
    maxDistanceM: number | null;
  } | null;
  /** Present when at least two photos carry a shot time. */
  span: {
    first: { photo: number; local: string };
    last: { photo: number; local: string };
    seconds: number;
    /**
     * `instant`: every dated photo carries a UTC offset, so the difference is between true moments.
     * `camera`: at least one does not, and the camera clocks are compared digit for digit —
     * exact when the clocks were set to one zone, off by the zone difference otherwise.
     */
    clock: 'instant' | 'camera';
  } | null;
}

function groupShared<T>(
  list: readonly T[],
  keyOf: (item: T) => string | null
): Array<{ key: string; photos: number[] }> {
  const groups = new Map<string, number[]>();
  list.forEach((item, index) => {
    const key = keyOf(item);
    if (!key) return;
    groups.set(key, [...(groups.get(key) ?? []), index + 1]);
  });
  return Array.from(groups.entries())
    .filter(([, photos]) => photos.length > 1)
    .map(([key, photos]) => ({ key, photos }));
}

const EARTH_RADIUS_M = 6_371_000;

/** Great-circle distance in metres between two points given in degrees. */
export function distanceMetres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** The moment a wall-clock string names, in milliseconds: with its offset when given, as if UTC otherwise. */
function clockMillis(local: string, utcOffset: string | null): number | null {
  if (utcOffset) {
    const instant = new Date(`${local}${utcOffset}`).getTime();
    return Number.isNaN(instant) ? null : instant;
  }
  const parts = parseWallClock(local);
  return parts ? wallClockAsUtcDate(parts).getTime() : null;
}

/** What the photos of a batch say together. `facts[i]` is photo `i + 1`; a photo whose tags could not be read is `null`. */
export function summariseBatch(facts: ReadonlyArray<PhotoFacts | null>): BatchCommon {
  const list = facts.map((entry) => entry ?? EMPTY_FACTS);

  // The label is shown as the first photo wrote it; photos are grouped without regard to case.
  const labels = new Map<string, string>();
  const devices = groupShared(list, (entry) => {
    const label = deviceLabel(entry);
    if (!label) return null;
    const key = label.toLowerCase();
    if (!labels.has(key)) labels.set(key, label);
    return key;
  }).map(({ key, photos }) => ({ label: labels.get(key) ?? key, photos }));

  const serials = groupShared(list, (entry) => entry.serial?.trim() || null).map(({ key, photos }) => ({
    serial: key,
    photos
  }));

  const placeMap = new Map<string, BatchPlace>();
  const withCoords: number[] = [];
  list.forEach((entry, index) => {
    if (!entry.gps) return;
    withCoords.push(index + 1);
    const lat = roundPlace(entry.gps.lat);
    const lon = roundPlace(entry.gps.lon);
    const key = `${lat},${lon}`;
    const place = placeMap.get(key) ?? { lat, lon, photos: [] };
    place.photos.push(index + 1);
    placeMap.set(key, place);
  });
  const distinct = Array.from(placeMap.values());
  let maxDistanceM: number | null = null;
  for (let i = 0; i < distinct.length; i += 1) {
    for (let j = i + 1; j < distinct.length; j += 1) {
      maxDistanceM = Math.max(maxDistanceM ?? 0, distanceMetres(distinct[i], distinct[j]));
    }
  }

  const dated = list
    .map((entry, index) => ({ photo: index + 1, local: entry.shotLocal, utcOffset: entry.utcOffset }))
    .filter((entry): entry is { photo: number; local: string; utcOffset: string | null } => entry.local !== null);
  const clock: 'instant' | 'camera' = dated.every((entry) => entry.utcOffset !== null) ? 'instant' : 'camera';
  const timed = dated
    .map((entry) => ({ ...entry, at: clockMillis(entry.local, clock === 'instant' ? entry.utcOffset : null) }))
    .filter((entry): entry is typeof entry & { at: number } => entry.at !== null)
    .sort((a, b) => a.at - b.at);
  const first = timed[0];
  const last = timed[timed.length - 1];

  return {
    total: list.length,
    devices,
    serials,
    places: withCoords.length > 0 ? { photos: withCoords, distinct, maxDistanceM } : null,
    span:
      timed.length > 1
        ? {
            first: { photo: first.photo, local: first.local },
            last: { photo: last.photo, local: last.local },
            seconds: Math.round((last.at - first.at) / 1000),
            clock
          }
        : null
  };
}

/** True when the batch block has anything to show. */
export function hasCommon(common: BatchCommon): boolean {
  return common.devices.length > 0 || common.serials.length > 0 || common.places !== null || common.span !== null;
}
