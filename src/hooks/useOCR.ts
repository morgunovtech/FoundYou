import { useEffect, useRef, useState } from 'react';
import { OCR_BASE } from '../assetPaths';
import type { BasicFileInfo } from '../types/metadata';
import {
  detectSkew,
  rotateInPlace,
  unrotateRect,
  SKEW_WORTH_FIXING_DEGREES,
  SMALL_PRINT_SKEW,
  type DrawableSource
} from '../utils/ocrDeskew';
import { watchSilence } from '../utils/silenceWatch';

export interface OCRRegion {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}

export interface OCRResult {
  fullText: string;
  regions: OCRRegion[];
  /** Mean confidence (0–100) of the words that survived filtering; 0 when no text was kept. */
  meanConfidence?: number;
  /**
   * A reading after the first threw or went silent — the one for scattered words, or the
   * straightened one when it ran out of time — and the answer is what was read before it. With no
   * region in it, «текст не обнаружен» is not proven: a sign or a label is exactly what those
   * readings find.
   */
  incomplete?: boolean;
}

/**
 * Pipeline step ids; the component maps them to i18n keys
 * (`queued` → ocrStageQueued, `core` → ocrStageLoad, `lang` → ocrStageLang,
 *  `init` → ocrStageInit, `recognize` → ocrStageRecognize, `done` → ocrStageDone).
 */
export type OCRStage = 'queued' | 'core' | 'lang' | 'init' | 'recognize' | 'done';

export interface OCRProgress {
  stage: OCRStage;
  /** 0..1 */
  value: number;
}

/**
 * - `ocr-unavailable` — the Tesseract worker / core / traineddata could not be loaded (offline, 404).
 * - `ocr-failed`      — the engine is up but recognising this image failed.
 * - `ocr-timeout`     — the engine went silent in the middle of a reading for longer than a
 *                       reading may be (`RECOGNIZE_SILENCE_LIMIT_MS`); its worker was terminated.
 */
export type OCRErrorCode = 'ocr-unavailable' | 'ocr-failed' | 'ocr-timeout';

export interface UseOCROptions {
  /** When false the hook stays in `queued` and does not start (used to run OCR after detection). Default true. */
  enabled?: boolean;
}

type TesseractWorker = import('tesseract.js').Worker;
type LoggerMessage = import('tesseract.js').LoggerMessage;
export type RecognizedPage = import('tesseract.js').RecognizeResult['data'];

/* ── self-hosted runtime (see scripts/prepare-assets.mjs) ─── */

const OCR_LANGS = 'rus+eng';

/**
 * How Tesseract is told to look for text (its page segmentation mode). tesseract.js starts a worker
 * in mode 6, «the whole picture is one block of text»: right for a screenshot, wrong for a photo,
 * where every stone and leaf is then read as a line — 300–470 words of noise in 7–10 s on the bench
 * of 2026-12-04, with the real words lost among them. So the mode is always set here.
 *
 * - `page` (mode 3): Tesseract finds the blocks itself. Reads a screenshot as before and a photo
 *   in about 0.4 s, and reports almost nothing where there is no text.
 * - `sparse` (mode 11): «text anywhere, in no order». Finds the sign at an angle and the
 *   light-on-dark sign that `page` passes over, at about 2.5 s and with more noise for the filters.
 */
export type OCRLayout = 'page' | 'sparse';
const LAYOUT_MODES: Record<OCRLayout, string> = { page: '3', sparse: '11' };
/** With fewer words than this from the `page` reading, the photo gets the `sparse` reading too. */
export const SPARSE_PASS_BELOW_WORDS = 12;
/** Tesseract.OEM.LSTM_ONLY — passed as the numeric value (as tesseract.js docs do) so we do not depend on the CJS→ESM interop exposing the `OEM` named export in production bundles. */
const OEM_LSTM_ONLY = 1;

const OCR_ASSET_PATHS = {
  workerPath: `${OCR_BASE}/worker.min.js`,
  /** Directory: the worker appends tesseract-core[-relaxedsimd|-simd]-lstm.wasm.js by SIMD support. */
  corePath: `${OCR_BASE}/`,
  /** Directory: the worker fetches `${langPath}/${lang}.traineddata.gz`. */
  langPath: `${OCR_BASE}/lang`
} as const;

/**
 * The least time the engine may say nothing in the middle of one reading before the reading is
 * given up and its worker terminated. A reading that has gone on for longer than this may be
 * silent for as long as it had gone on (`watchSilence`). Without a limit a worker that hung kept
 * the photo on «распознаём текст» for good, held every later photo in the queue behind it, and
 * stopped a batch export on that photo until the reader pressed «Остановить».
 *
 * It limits silence, not duration, because a healthy reading has no upper bound in time — it grows
 * with the amount of text — while the engine reports its progress until the last word. Measured on
 * 2026-12-04 in Chromium on a Mac (M3 Max), one reading from the request to the answer, and the
 * same with the browser's processes held to a tenth of the time (in effect about 14 times slower):
 *
 * |                                                    | reading   | silence | slowed  | silence |
 * | -------------------------------------------------- | --------- | ------- | ------- | ------- |
 * | the 31 bench pictures, 62 readings                 | 0.1–3.0 s | 0.2 s   | ≤ 33 s  | 4.0 s   |
 * | drawn leaves and branches, 2000×2000, `sparse`     | 7.1 s     | 1.8 s   | ≤ 103 s | 23 s    |
 * | a page of print, 1 312 words at 24 px, 2000×2000   | 13.3 s    | 1.0 s   | 198 s   | 14.5 s  |
 * | a dense page, 2 905 words at 16 px                 | 22–32 s   | 4.2 s   | 329 s   | 74 s    |
 * | 5 228 words at 11 px, more than a frame ever holds | 47 s      | 18 s    | 896 s   | 435 s   |
 *
 * The longest silence is always the last: the engine putting the answer together after the last
 * word, with no message. It grows with the words and with a slower processor exactly as the
 * reading before it does, so no one figure fits: 90 s is 20 times the dense page's silence on the
 * Mac, and the same page slowed came within 16 s of it (and past it with two more browsers
 * running). Hence the second half of the rule. The silent end was never longer than the reading
 * before it — 8 % of it for the page of print, 29 % for the dense page, 94 % for the 11 px one,
 * slowed — and 90 s stays what a hang costs at the start of a reading, where every hang of a
 * short one is. Phones were not measured: the slowed runs stand in for them. One rule for Android
 * and iOS — the engine and its messages are the same on both.
 */
export const RECOGNIZE_SILENCE_LIMIT_MS = 90_000;

/** Worker creation is retried at most this many times per page load; each failed attempt leaks a half-spawned Worker inside tesseract.js. */
const MAX_WORKER_CREATE_FAILURES = 3;

class OCRAssetError extends Error {
  readonly code: OCRErrorCode = 'ocr-unavailable';
}

class OCRRecognizeError extends Error {
  readonly code: OCRErrorCode = 'ocr-failed';
}

/** Thrown by a reading the engine went silent in. Exported so a replaced recogniser (`OCRRunIO`) can say the same. */
export class OCRTimeoutError extends Error {
  readonly code: OCRErrorCode = 'ocr-timeout';
}

function toErrorCode(err: unknown): OCRErrorCode {
  return err instanceof OCRAssetError || err instanceof OCRTimeoutError ? err.code : 'ocr-failed';
}

/* ── singleton worker + serialised queue ───────────────────── */

type ProgressSink = (message: LoggerMessage) => void;

let workerPromise: Promise<TesseractWorker> | null = null;
let workerReady = false;
let workerCreateFailures = 0;
/** The newest consumer's sink; worker load progress is only interesting to the latest file. */
let activeSink: ProgressSink | null = null;
let queue: Promise<unknown> = Promise.resolve();
let lifecycleBound = false;

const noop = () => undefined;

function bindLifecycle() {
  if (lifecycleBound || typeof window === 'undefined') return;
  lifecycleBound = true;
  const dispose = () => {
    void disposeWorker();
  };
  window.addEventListener('pagehide', dispose);
  window.addEventListener('beforeunload', dispose);
}

/** Drops the singleton (next file recreates it) and terminates the worker in the background. */
async function disposeWorker() {
  const pending = workerPromise;
  workerPromise = null;
  workerReady = false;
  if (!pending) return;
  try {
    const worker = await pending;
    await worker.terminate();
  } catch {
    // creation already failed — nothing to terminate
  }
}

function getWorker(): Promise<TesseractWorker> {
  if (workerPromise) return workerPromise;
  if (workerCreateFailures >= MAX_WORKER_CREATE_FAILURES) {
    return Promise.reject(new OCRAssetError('ocr worker creation failed repeatedly'));
  }
  bindLifecycle();

  const created = (async () => {
    const Tesseract = await import('tesseract.js');

    // tesseract.js only rejects createWorker() when the `load` step fails or the Worker
    // itself errors; a failed language fetch / init only reaches `errorHandler` and the
    // returned promise would otherwise hang forever — so race it against errorHandler.
    let rejectAsset: (err: Error) => void = noop;
    const assetFailure = new Promise<never>((_, reject) => {
      rejectAsset = reject;
    });

    const creation = Tesseract.createWorker(OCR_LANGS, OEM_LSTM_ONLY, {
      ...OCR_ASSET_PATHS,
      workerBlobURL: false,
      cacheMethod: 'write',
      logger: (message) => activeSink?.(message),
      errorHandler: (err: unknown) => rejectAsset(new OCRAssetError(String(err)))
    });

    const worker = await Promise.race([creation, assetFailure]);
    workerReady = true;
    workerCreateFailures = 0;
    return worker;
  })().catch((err: unknown) => {
    workerPromise = null;
    workerReady = false;
    workerCreateFailures += 1;
    throw err instanceof OCRAssetError ? err : new OCRAssetError(err instanceof Error ? err.message : String(err));
  });

  workerPromise = created;
  return created;
}

function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const run = queue.then(job, job);
  queue = run.then(noop, noop);
  return run;
}

/**
 * Runs recognition on the shared worker, one job at a time. Resolves `null` when the
 * job was cancelled before it started (a job already running cannot be aborted
 * without terminating the worker, so its result is simply dropped by the caller).
 *
 * The reading is watched from the moment the worker is up: every message of the engine's logger is
 * a sign of life, and `RECOGNIZE_SILENCE_LIMIT_MS` without one — or as long as the reading had
 * gone on, when that is longer — ends the job with `OCRTimeoutError` and terminates the worker — the queue moves on and the next job starts a fresh one. Loading the
 * engine is not under the watch: on a first visit it is a download, as slow as the network.
 */
function recognizeImage(
  image: Blob,
  sink: ProgressSink,
  isCancelled: () => boolean,
  layout: OCRLayout = 'page'
): Promise<RecognizedPage | null> {
  return enqueue(async () => {
    if (isCancelled()) return null;
    // The sink is installed when this job starts, not when it was queued: until the previous
    // file's recognition finishes its progress messages belong to that file, and the new row
    // used to read «распознаём текст» while it was still waiting its turn.
    activeSink = sink;
    const worker = await getWorker();
    if (isCancelled()) return null;
    let giveUp: (err: Error) => void = noop;
    const silence = new Promise<never>((_, reject) => {
      giveUp = reject;
    });
    const watch = watchSilence(RECOGNIZE_SILENCE_LIMIT_MS, () => giveUp(new OCRTimeoutError('ocr worker went silent')));
    activeSink = (message) => {
      watch.heard();
      sink(message);
    };
    const reading = (async () => {
      await worker.setParameters({ tessedit_pageseg_mode: LAYOUT_MODES[layout] as import('tesseract.js').PSM });
      const { data } = await worker.recognize(image, undefined, { text: true, blocks: true });
      return data;
    })();
    try {
      return await Promise.race([reading, silence]);
    } catch (err) {
      // The worker hung, or may be left in a bad state — terminate it so the next file starts fresh.
      void disposeWorker();
      if (err instanceof OCRTimeoutError) throw err;
      throw new OCRRecognizeError(err instanceof Error ? err.message : String(err));
    } finally {
      watch.stop();
    }
  });
}

/* ── progress mapping ──────────────────────────────────────── */

const STATUS_RANGES: Record<string, { stage: OCRStage; from: number; to: number }> = {
  'loading tesseract core': { stage: 'core', from: 0.05, to: 0.2 },
  'initializing tesseract': { stage: 'core', from: 0.2, to: 0.25 },
  'loading language traineddata': { stage: 'lang', from: 0.25, to: 0.45 },
  'initializing api': { stage: 'init', from: 0.45, to: 0.5 },
  'recognizing text': { stage: 'recognize', from: 0.5, to: 0.98 }
};

function mapLoggerMessage(message: LoggerMessage): OCRProgress | null {
  const range = STATUS_RANGES[message.status];
  if (!range) return null;
  const p = Math.min(1, Math.max(0, Number(message.progress) || 0));
  return { stage: range.stage, value: range.from + (range.to - range.from) * p };
}

/* ── image preprocessing ───────────────────────────────────── */

const PREPROCESS_MAX_DIMENSION = 2000;
/** Below this many pixels the grayscale/contrast pass is skipped — Tesseract binarises internally anyway. */
const PREPROCESS_ENHANCE_MIN_PIXELS = 1_000_000;
const PREPROCESS_FILTER = 'grayscale(1) contrast(1.4)';

interface PreprocessedImage {
  blob: Blob;
  /** Dimensions of `blob` — regions are scaled back to fileInfo.width/height with these. */
  width: number;
  height: number;
  /**
   * The same pixels as a canvas, when one was used: the deskew pass rotates this rather than
   * decoding again. Either kind — Chromium prefers `OffscreenCanvas` here, and excluding it once
   * meant the straightened pass never ran at all.
   */
  canvas?: DrawableSource;
}

type Canvas2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new OCRRecognizeError('preprocess-image-load'));
    };
    img.src = url;
  });
}

function enhancePixels(ctx: Canvas2D, width: number, height: number) {
  const imageData = ctx.getImageData(0, 0, width, height);
  const d = imageData.data;
  for (let i = 0; i < d.length; i += 4) {
    const gray = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const contrasted = Math.min(255, Math.max(0, (gray - 128) * 1.4 + 128));
    d[i] = contrasted;
    d[i + 1] = contrasted;
    d[i + 2] = contrasted;
  }
  ctx.putImageData(imageData, 0, 0);
}

/**
 * Draws the image (EXIF orientation baked in by the browser decoder) onto a canvas
 * capped at PREPROCESS_MAX_DIMENSION and, for large images, applies grayscale +
 * contrast — via the GPU `ctx.filter` when supported, else a pixel loop. Uses an
 * OffscreenCanvas when available. Falls back to the original file on any failure.
 */
async function preprocessImage(file: File, fallbackWidth: number, fallbackHeight: number): Promise<PreprocessedImage> {
  const img = await loadImageElement(file);
  const srcWidth = img.naturalWidth || fallbackWidth;
  const srcHeight = img.naturalHeight || fallbackHeight;
  const longest = Math.max(srcWidth, srcHeight) || 1;
  const scale = Math.min(1, PREPROCESS_MAX_DIMENSION / longest);
  const width = Math.max(1, Math.round(srcWidth * scale));
  const height = Math.max(1, Math.round(srcHeight * scale));
  const enhance = width * height > PREPROCESS_ENHANCE_MIN_PIXELS;

  try {
    const useOffscreen = typeof OffscreenCanvas !== 'undefined';
    const canvas = useOffscreen ? new OffscreenCanvas(width, height) : document.createElement('canvas');
    if (!useOffscreen) {
      (canvas as HTMLCanvasElement).width = width;
      (canvas as HTMLCanvasElement).height = height;
    }
    const ctx = canvas.getContext('2d') as Canvas2D | null;
    if (!ctx) {
      return { blob: file, width: srcWidth, height: srcHeight };
    }

    const hasFilter = enhance && 'filter' in ctx && typeof ctx.filter === 'string';
    if (hasFilter) ctx.filter = PREPROCESS_FILTER;
    ctx.drawImage(img, 0, 0, width, height);
    if (hasFilter) ctx.filter = 'none';
    else if (enhance) enhancePixels(ctx, width, height);

    const blob =
      canvas instanceof OffscreenCanvas
        ? await canvas.convertToBlob({ type: 'image/png' })
        : await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) {
      return { blob: file, width: srcWidth, height: srcHeight };
    }
    return { blob, width, height, canvas };
  } catch (err) {
    console.warn('ocr-preprocess', err);
    return { blob: file, width: srcWidth, height: srcHeight };
  }
}

/* ── word/line filtering ─────────────────────────────────── */
/*
 * Tesseract happily "reads" foliage, water and textures as text (`MII NN`, `3 p`,
 * `AONE 2 BGR`, `7 wll`, `HAN atte`…). Every function below is pure and exported so
 * the thresholds can be pinned by tests (src/__tests__/hooks/ocrFilters.test.ts).
 *
 * Filtering runs at four levels, each of which can only drop, never add:
 *   word   — confidence by length + lexical plausibility (`isGoodWord`)
 *   box    — specks and whole-image boxes are not text (`isSaneBox`)
 *   line   — low-confidence lines and lines made only of scraps (`extractRegions`)
 *   result — a photo with fewer than two surviving words has no text (`buildResult`)
 */

export interface Bbox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface WordInfo {
  text: string;
  confidence: number;
  bbox: Bbox;
}

/** Structural subset of tesseract.js' `Page` that the filters read; the real `Page` satisfies it. */
export interface RecognizedLineLike {
  confidence: number;
  words?: WordInfo[] | null;
}

export interface RecognizedPageLike {
  blocks?: { paragraphs?: { lines?: RecognizedLineLike[] | null }[] | null }[] | null;
  /** Raw page text — deliberately never used as a fallback (it is unfiltered). */
  text?: string | null;
  /** Legacy flat word list (tesseract.js ≤ 5); absent in v7 output. */
  words?: WordInfo[] | null;
}

/** Size of the bitmap that was handed to Tesseract; word bboxes are in its pixel space. */
export interface OCRCanvasSize {
  width: number;
  height: number;
}

/** Minimum word confidence by token length (code points): ≤ 2 / 3–4 / ≥ 5. */
export const WORD_MIN_CONFIDENCE = { short: 82, medium: 68, long: 58 } as const;
/** Lines below this confidence are dropped, unless a word of `LINE_RESCUE_WORD` stands in them. */
export const LINE_MIN_CONFIDENCE = 45;
/**
 * A word this long (letters and digits) read this surely keeps its line whatever the line's own
 * confidence: Tesseract averages a line with the noise it glued to it, and «Трек-номер
 * RA123456789UZ» at 89 was dropped with a line confidence of 39 (bench of 2026-12-04).
 */
export const LINE_RESCUE_WORD = { alnum: 5, confidence: 85 } as const;
/** In a line read at least this surely a short word needs no digits-or-capitals shape: `по`, `и`, `г.`. */
export const TRUSTED_LINE_CONFIDENCE = 80;
/** A line of fragments alone — digits and capitals, like a house number `27` or a plate cut into `01 A BC` — stands when each is read at least this surely. */
export const FRAGMENT_LINE_MIN_CONFIDENCE = 90;
/** A surviving line must keep at least one word with this many letters/digits. */
export const LINE_MIN_WORD_ALNUM = 3;
/** Fewer surviving words than this in the whole page → the photo has no text. */
export const RESULT_MIN_GOOD_WORDS = 2;
/** At least this share of a token's characters must be letters or digits. */
export const TOKEN_MIN_ALNUM_RATIO = 0.6;
/**
 * Word boxes smaller than this share of the OCR canvas area are specks: 90 px² on a 2000×1500
 * canvas. It was 0.02 % (600 px²) while every photo was read as one block of text and needed a
 * coarse sieve; that floor also threw away the short words of small print — `по`, `18,`, `Анна`
 * in a photographed contract, 31 of its 43 words (bench of 2026-12-04).
 */
export const BOX_MIN_AREA_RATIO = 0.00003;
/** Word boxes shorter than this (OCR-canvas pixels) are specks. */
export const BOX_MIN_HEIGHT_PX = 6;
/** Word boxes wider than this share of the canvas are whole-image false hits. */
export const BOX_MAX_WIDTH_RATIO = 0.9;

const ALNUM_RE = /[\p{L}\p{N}]/gu;
const LATIN_RE = /\p{Script=Latin}/u;
const CYRILLIC_RE = /\p{Script=Cyrillic}/u;
/** Three identical letters in a row (case-insensitive). Digits are exempt: `1000`, `777 77 77`. */
const TRIPLE_LETTER_RE = /(\p{L})\1\1/iu;
/** `www.` is the one legitimate triple letter on signs. */
const WWW_RE = /^www\./iu;
/** Uzbek Latin oʻ/gʻ in all the apostrophe spellings Tesseract emits; they count as the base letter. */
const UZBEK_APOSTROPHE_RE = /['ʻʼ‘’`]/gu;
const VOWEL_RE = /[aeiouyаеёиоуыэюя]/u;
/** `+7`, `+998` standing apart from the number. */
const PHONE_PREFIX_RE = /^\+\p{N}{1,3}$/u;
/** `г.`, `д.`, `к.` — one letter and a full stop. */
const LETTER_ABBREVIATION_RE = /^\p{L}\.$/u;
/** Digits or capitals only: the shape real short text has. */
const FRAGMENT_RE = /^(?:\p{N}+|\p{Lu}+)$/u;

function alnumCount(text: string): number {
  return (text.match(ALNUM_RE) ?? []).length;
}

/**
 * Lexical sanity of one token, independent of confidence. Real text — signs, plates
 * (`01 A 123 BC`), phones (`+998`), prices, `ул.`, `Coca-Cola`, `to‘g‘ri` — passes;
 * the classic texture noise (`Hаn`, `wlll`, `p.`, `---`) does not.
 */
export function isPlausibleToken(text: string): boolean {
  const token = text.trim();
  if (token.length === 0) return false;

  if (PHONE_PREFIX_RE.test(token)) return true;

  const chars = [...token];
  const alnum = alnumCount(token);
  if (alnum === 0) return false;
  // Mostly punctuation/symbols (`(a`, `%^&a`, `a-b-c-d`)
  if (alnum / chars.length < TOKEN_MIN_ALNUM_RATIO) return false;
  // A lone letter/digit wrapped in punctuation (`p.`, `3)`, `(a`) — but a bare `A` or `3` may be a plate or a house number
  if (alnum === 1 && chars.length > 1) return false;
  // Latin and Cyrillic glyphs inside one word (`Hаn`) — Tesseract picks one model per real word
  if (LATIN_RE.test(token) && CYRILLIC_RE.test(token)) return false;
  // `wlll`, `Ннн` — no language written here triples a letter, except `www.`
  if (TRIPLE_LETTER_RE.test(token) && !WWW_RE.test(token)) return false;

  // Letter-only tokens of ≥ 4 letters need a vowel, unless they are an all-caps abbreviation (`HTML`, `ГИБДД`).
  const letters = token.replace(UZBEK_APOSTROPHE_RE, '');
  const lettersOnly = /^\p{L}+$/u.test(letters);
  if (lettersOnly && [...letters].length >= 4) {
    const allUpper = letters === letters.toUpperCase() && letters !== letters.toLowerCase();
    if (!allUpper && !VOWEL_RE.test(letters.toLowerCase())) return false;
  }

  return true;
}

/**
 * Confidence gate by token length, on top of `isPlausibleToken`. Short tokens are
 * the easiest to hallucinate, so they need both high confidence and a shape that
 * real short text has: all digits (`01`, `12`), all capitals (`BC`, `A`) or a phone
 * prefix (`+7`). In a line Tesseract read surely (`trustedLine`) the shape is not
 * asked for — there `по`, `и` and `г.` are words of the sentence, not noise.
 */
export function isGoodWord(word: WordInfo, trustedLine = false): boolean {
  const token = (word.text ?? '').trim();
  if (trustedLine && LETTER_ABBREVIATION_RE.test(token)) return word.confidence >= WORD_MIN_CONFIDENCE.short;
  if (!isPlausibleToken(token)) return false;

  const length = [...token].length;
  if (length <= 2) {
    if (word.confidence < WORD_MIN_CONFIDENCE.short) return false;
    return trustedLine || FRAGMENT_RE.test(token) || PHONE_PREFIX_RE.test(token);
  }
  if (length <= 4) return word.confidence >= WORD_MIN_CONFIDENCE.medium;
  return word.confidence >= WORD_MIN_CONFIDENCE.long;
}

/**
 * Geometry gate: specks (tiny area, < 6 px tall) and boxes spanning almost the whole
 * width are not words. Area/width checks need the canvas size; without it only the
 * absolute height check applies.
 */
export function isSaneBox(bbox: Bbox | null | undefined, canvas?: OCRCanvasSize): boolean {
  if (!bbox) return false;
  const width = bbox.x1 - bbox.x0;
  const height = bbox.y1 - bbox.y0;
  if (!(width > 0) || !(height > 0)) return false;
  if (height < BOX_MIN_HEIGHT_PX) return false;
  if (canvas && canvas.width > 0 && canvas.height > 0) {
    if (width * height < canvas.width * canvas.height * BOX_MIN_AREA_RATIO) return false;
    if (width > canvas.width * BOX_MAX_WIDTH_RATIO) return false;
  }
  return true;
}

interface KeptWord {
  text: string;
  confidence: number;
  region: OCRRegion | null;
}

function toRegion(word: WordInfo, scaleX: number, scaleY: number): OCRRegion {
  return {
    text: word.text.trim(),
    x: word.bbox.x0 * scaleX,
    y: word.bbox.y0 * scaleY,
    width: (word.bbox.x1 - word.bbox.x0) * scaleX,
    height: (word.bbox.y1 - word.bbox.y0) * scaleY,
    confidence: word.confidence
  };
}

/** Word + box gates for one line's words. A word without a bbox (legacy `words` list) is kept as text only. */
function keepWords(
  words: WordInfo[],
  scaleX: number,
  scaleY: number,
  canvas?: OCRCanvasSize,
  trustedLine = false
): KeptWord[] {
  const kept: KeptWord[] = [];
  for (const word of words) {
    if (!isGoodWord(word, trustedLine)) continue;
    if (word.bbox && !isSaneBox(word.bbox, canvas)) continue;
    kept.push({
      text: word.text.trim(),
      confidence: word.confidence,
      region: word.bbox ? toRegion(word, scaleX, scaleY) : null
    });
  }
  return kept;
}

/**
 * Line gate: a line survives if it keeps a word with ≥ 3 letters/digits — which rules out lines
 * made of ≤ 2-character scraps (`3 p`, `7 w`) and of abbreviations alone (`ул. д.`) …
 */
function hasAnchorWord(kept: KeptWord[]): boolean {
  return kept.some((word) => alnumCount(word.text) >= LINE_MIN_WORD_ALNUM);
}

/** … or if all of it is digits and capitals read surely, two characters at least: `27`, `01 A BC`. */
function isFragmentLine(kept: KeptWord[]): boolean {
  if (!kept.every((word) => FRAGMENT_RE.test(word.text) && word.confidence >= FRAGMENT_LINE_MIN_CONFIDENCE)) {
    return false;
  }
  return kept.reduce((sum, word) => sum + alnumCount(word.text), 0) >= 2;
}

function hasRescueWord(kept: KeptWord[]): boolean {
  return kept.some(
    (word) => word.confidence >= LINE_RESCUE_WORD.confidence && alnumCount(word.text) >= LINE_RESCUE_WORD.alnum
  );
}

export interface ExtractedRegions {
  regions: OCRRegion[];
  cleanLines: string[];
  /** Confidence of every kept word, in reading order — feeds `meanConfidence`. */
  confidences: number[];
}

/** The words of every line that passes the line gates, line by line. */
function keptLines(data: RecognizedPageLike, scaleX: number, scaleY: number, canvas?: OCRCanvasSize): KeptWord[][] {
  const lines: KeptWord[][] = [];
  for (const block of data.blocks ?? []) {
    for (const paragraph of block.paragraphs ?? []) {
      for (const line of paragraph.lines ?? []) {
        const trusted = line.confidence >= TRUSTED_LINE_CONFIDENCE;
        const kept = keepWords(line.words ?? [], scaleX, scaleY, canvas, trusted);
        if (kept.length === 0) continue;
        if (!(line.confidence >= LINE_MIN_CONFIDENCE) && !hasRescueWord(kept)) continue;
        if (!hasAnchorWord(kept) && !isFragmentLine(kept)) continue;
        lines.push(kept);
      }
    }
  }
  return lines;
}

function fromLines(lines: KeptWord[][]): ExtractedRegions {
  const filled = lines.filter((line) => line.length > 0);
  const words = filled.flat();
  return {
    regions: words.flatMap((word) => (word.region ? [word.region] : [])),
    cleanLines: filled.map((line) => line.map((word) => word.text).join(' ')),
    confidences: words.map((word) => word.confidence)
  };
}

export function extractRegions(
  data: RecognizedPageLike,
  scaleX: number,
  scaleY: number,
  canvas?: OCRCanvasSize
): ExtractedRegions {
  return fromLines(keptLines(data, scaleX, scaleY, canvas));
}

/**
 * The accepted words of one recognised page, line by line. The legacy flat `data.words` (no line
 * structure) is read only when the blocks gave nothing: the whole list is one line and passes the
 * same gates.
 */
function pageLines(data: RecognizedPageLike, scaleX: number, scaleY: number, canvas?: OCRCanvasSize): KeptWord[][] {
  const lines = keptLines(data, scaleX, scaleY, canvas);
  if (lines.length > 0 || !data.words || data.words.length === 0) return lines;
  const kept = keepWords(data.words, scaleX, scaleY, canvas);
  return kept.length > 0 && hasAnchorWord(kept) ? [kept] : [];
}

/**
 * The words of one recognised page that pass every gate, as regions in the original image's
 * pixels. `scaleX/scaleY` map OCR-canvas pixels back to the original image; `canvas` (the OCR
 * bitmap size) enables the relative box checks. The raw `data.text` is never used — it is exactly
 * the unfiltered garbage this pipeline exists to remove.
 */
export function extractPage(
  data: RecognizedPageLike,
  scaleX: number,
  scaleY: number,
  canvas?: OCRCanvasSize
): ExtractedRegions {
  return fromLines(pageLines(data, scaleX, scaleY, canvas));
}

/** Whether the centre of `word` lies on `spot` — the two readings cut the same sign into slightly different boxes. */
function centreOn(word: OCRRegion, spot: OCRRegion): boolean {
  const cx = word.x + word.width / 2;
  const cy = word.y + word.height / 2;
  return cx >= spot.x && cx <= spot.x + spot.width && cy >= spot.y && cy <= spot.y + spot.height;
}

/**
 * Words of two readings that ended up in one line, in reading order: rows from the top, each row
 * from the left. A word is in a row when its centre is within the height of the row's first word —
 * a misread of the first reading can span two rows («tashkent» above «014»).
 */
function inReadingOrder(words: KeptWord[]): KeptWord[][] {
  const placed = words.filter((word) => word.region);
  const rows: KeptWord[][] = [];
  for (const word of [...placed].sort((a, b) => a.region!.y - b.region!.y)) {
    const centre = word.region!.y + word.region!.height / 2;
    const row = rows.find((candidate) => {
      const head = candidate[0].region!;
      return centre >= head.y && centre <= head.y + head.height;
    });
    if (row) row.push(word);
    else rows.push([word]);
  }
  for (const row of rows) row.sort((a, b) => a.region!.x - b.region!.x);
  const unplaced = words.filter((word) => !word.region);
  return unplaced.length > 0 ? [unplaced, ...rows] : rows;
}

/**
 * Two readings of one picture, word by word: where both put a word on the same spot the surer one
 * stays, and a tie goes to the first. Without this a misread from the `page` reading held the
 * spot against the `sparse` reading that had it right — a plate came back as «tas 014» with
 * «01», «A123», «BC» at 94–96 thrown away (bench of 2026-12-04).
 *
 * Each reading is filtered by its own gates first and only then compared: a word that passed in
 * its line stays even when its neighbour gives way. A word that takes a spot brings the rest of
 * its line into the line it entered, in reading order, so «+7 916 5550142» with a surer «916»
 * stays one number and does not become «+7 5550142» and «916» on a line of its own.
 *
 * A word of the second reading is weighed against every word of the first it touches, as one
 * group: it takes their spots only when it is surer than each of them. «901234567» at 90 lying
 * over «90» at 95 and «1234567» at 85 takes neither — taking the weaker one alone gave
 * «+998 90 901234567», the digits of a phone twice.
 */
export function mergeReadings(
  first: RecognizedPageLike,
  second: RecognizedPageLike,
  scaleX: number,
  scaleY: number,
  canvas?: OCRCanvasSize
): ExtractedRegions {
  const firstLines = pageLines(first, scaleX, scaleY, canvas);
  const secondLines = pageLines(second, scaleX, scaleY, canvas);
  const placed = firstLines.flatMap((line, at) => line.flatMap((word) => (word.region ? [{ word, at }] : [])));
  /** The words of the first reading a word of the second touches: either centre lies on the other's box. */
  const rivals = (challenger: KeptWord) =>
    placed.filter(
      ({ word }) => centreOn(word.region!, challenger.region!) || centreOn(challenger.region!, word.region!)
    );

  // A word of the second reading surer than everything it touches takes the spot of every word
  // of the first whose centre it covers.
  const beaten = new Set<KeptWord>();
  const winners = new Set<KeptWord>();
  /** Line of the second reading → the topmost line of the first it entered. */
  const entered = new Map<number, number>();
  secondLines.forEach((challengers, from) => {
    for (const challenger of challengers) {
      if (!challenger.region) continue;
      const touched = rivals(challenger);
      if (touched.some(({ word }) => word.confidence >= challenger.confidence)) continue;
      const covered = touched.filter(({ word }) => centreOn(word.region!, challenger.region!));
      if (covered.length === 0) continue;
      winners.add(challenger);
      for (const { word, at } of covered) {
        beaten.add(word);
        entered.set(from, Math.min(entered.get(from) ?? at, at));
      }
    }
  });

  // What the second reading adds: the words that took a spot, and the words touching nothing the
  // first reading still holds with the same or a better confidence.
  const adds = (word: KeptWord) =>
    winners.has(word) ||
    !word.region ||
    !rivals(word).some((rival) => !beaten.has(rival.word) && rival.word.confidence >= word.confidence);
  const added = secondLines.map((line) => line.filter(adds));

  const lines: KeptWord[][] = [];
  firstLines.forEach((line, at) => {
    const kept = line.filter((word) => !beaten.has(word));
    const guests = added.filter((_, from) => entered.get(from) === at).flat();
    if (guests.length === 0) lines.push(kept);
    else lines.push(...inReadingOrder([...kept, ...guests]));
  });
  added.forEach((line, from) => {
    if (!entered.has(from)) lines.push(line);
  });
  return fromLines(lines);
}

/** Result gate: a photo with fewer than two surviving words has no text. */
export function toResult({ regions, cleanLines, confidences }: ExtractedRegions): OCRResult {
  if (confidences.length < RESULT_MIN_GOOD_WORDS) return { fullText: '', regions: [], meanConfidence: 0 };
  const meanConfidence = confidences.reduce((sum, c) => sum + c, 0) / confidences.length;
  return { fullText: cleanLines.join('\n'), regions, meanConfidence };
}

/** Turns one recognised page into the hook result: `extractPage`, then the result gate. */
export function buildResult(
  data: RecognizedPageLike,
  scaleX: number,
  scaleY: number,
  canvas?: OCRCanvasSize
): OCRResult {
  return toResult(extractPage(data, scaleX, scaleY, canvas));
}

/* ── main hook ───────────────────────────────────────────── */

export interface OCRSession {
  cancelled: boolean;
  started: boolean;
}

export interface OCRStateSetters {
  setProgress: (p: OCRProgress | null) => void;
  setResult: (r: OCRResult | null) => void;
  setError: (e: OCRErrorCode | null) => void;
  setLoading: (l: boolean) => void;
}

/** What a run decodes and recognises with — replaceable, so a test drives a run without a decoder or a worker. */
export interface OCRRunIO {
  preprocess: typeof preprocessImage;
  recognize: typeof recognizeImage;
}

const DEFAULT_IO: OCRRunIO = { preprocess: preprocessImage, recognize: recognizeImage };

export async function runOCR(
  fileInfo: BasicFileInfo,
  session: OCRSession,
  set: OCRStateSetters,
  io: OCRRunIO = DEFAULT_IO
) {
  let lastValue = 0;
  const report = (p: OCRProgress) => {
    if (session.cancelled) return;
    lastValue = Math.max(lastValue, p.value); // never move backwards (rus + eng each report 0→1)
    set.setProgress({ stage: p.stage, value: lastValue });
  };

  try {
    report(workerReady ? { stage: 'recognize', value: 0.5 } : { stage: 'core', value: 0.02 });

    const pre = await io.preprocess(fileInfo.file, fileInfo.width, fileInfo.height);
    if (session.cancelled) return;

    const sink: ProgressSink = (message) => {
      const mapped = mapLoggerMessage(message);
      if (mapped) report(mapped);
    };
    const cancelled = () => session.cancelled;
    const first = await io.recognize(pre.blob, sink, cancelled, 'page');
    if (session.cancelled || !first) return;

    // Regions map back to fileInfo.width/height coordinates (the preprocess canvas may be smaller);
    // the canvas size itself drives the relative speck / whole-image box checks.
    const scaleX = fileInfo.width / pre.width;
    const scaleY = fileInfo.height / pre.height;
    const canvasSize = { width: pre.width, height: pre.height };
    const original = { width: fileInfo.width, height: fileInfo.height };

    // What has been read so far, and the picture it was read from: as shot (`angle` 0) or
    // straightened by `angle`, in which case the regions are in the straightened frame until the end.
    let found = extractPage(first, scaleX, scaleY, canvasSize);
    let read: RecognizedPageLike = first;
    let frame: { blob: Blob; angle: number } = { blob: pre.blob, angle: 0 };
    // A tilt was measured but neither reading found a word: the `sparse` reading starts from the
    // straightened copy and falls back to the picture as shot.
    let unproven = false;
    let rereadFailed = false;

    /*
     * Little or nothing was read, and the picture may simply be crooked. Tesseract reads level
     * lines: the same label at 20° gives confidence 26 and no words where upright gives 92 and all
     * of them. A reading of a straightened copy costs about 0.4 s, and it is spent only on a photo
     * the first reading found few words in — a screenshot or a document never reaches this branch.
     *
     * Wrapped on its own: this pass is an extra chance, never a risk to the answer already in
     * hand. A throw from the rotation, the re-encode or the recognition would otherwise escape to
     * the outer handler and replace a truthful «текст не обнаружен» with an error.
     */
    if (found.confidences.length < SPARSE_PASS_BELOW_WORDS && pre.canvas) {
      try {
        const measuring = performance.now();
        // Large writing first; a page of small print shows its angle only on the finer copy.
        let skew = detectSkew(pre.canvas);
        if (Math.abs(skew.angle) < SKEW_WORTH_FIXING_DEGREES) skew = detectSkew(pre.canvas, SMALL_PRINT_SKEW);
        if (session.cancelled) return;
        if (Math.abs(skew.angle) >= SKEW_WORTH_FIXING_DEGREES) {
          if (import.meta.env.DEV) {
            console.info('[ocr] few words upright; trying a straightened pass', {
              angle: skew.angle,
              measuredInMs: Math.round(performance.now() - measuring)
            });
          }
          report({ stage: 'recognize', value: 0.55 });
          const straightened = rotateInPlace(pre.canvas, skew.angle);
          const rotatedBlob = await new Promise<Blob | null>((resolve) => straightened.toBlob(resolve, 'image/png'));
          if (session.cancelled) return;
          if (rotatedBlob) {
            const second = await io.recognize(rotatedBlob, sink, cancelled, 'page');
            if (session.cancelled) return;
            if (second) {
              const straight = extractPage(second, scaleX, scaleY, canvasSize);
              if (straight.confidences.length > found.confidences.length) {
                found = straight;
                read = second;
                frame = { blob: rotatedBlob, angle: skew.angle };
                if (import.meta.env.DEV) {
                  console.info('[ocr] straightened pass found text', { words: straight.regions.length });
                }
              } else if (found.confidences.length === 0) {
                // Nothing either way. A tilted sign or plate is not a page, and the `page` reading
                // of it finds nothing at any angle (bench: a sign at 15° — 0 words upright, 0
                // straightened, 4 of 5 from the `sparse` reading of the straightened copy).
                read = second;
                frame = { blob: rotatedBlob, angle: skew.angle };
                unproven = true;
              }
            }
          }
        }
      } catch (err) {
        console.warn('ocr-deskew-pass', err);
        // The engine went silent and its worker is gone. No further reading is tried: each could
        // wait as long again, and the answer in hand is marked as not whole instead.
        if (err instanceof OCRTimeoutError) rereadFailed = true;
      }
    }

    /*
     * Still few words: this is a photo, and its text is a sign, a plate or a label somewhere in the
     * frame. The `sparse` reading looks for exactly that, and the two are merged word by word
     * (`mergeReadings`). Wrapped for the same reason as the pass above.
     */
    if (found.confidences.length < SPARSE_PASS_BELOW_WORDS && !rereadFailed) {
      try {
        if (session.cancelled) return;
        report({ stage: 'recognize', value: 0.6 });
        const sparse = await io.recognize(frame.blob, sink, cancelled, 'sparse');
        if (session.cancelled) return;
        if (sparse) found = mergeReadings(read, sparse, scaleX, scaleY, canvasSize);
        if (unproven) {
          // The measured tilt may have been the room's or the perspective's, not the writing's: a
          // sign shot from the side read 4 of 5 words as shot and 2 straightened. Both are read
          // and the surer one is kept, by the sum of the words' confidences: a count alone ties
          // five right words with two right and three misread. About 2.5 s more, on this branch only.
          const upright = await io.recognize(pre.blob, sink, cancelled, 'sparse');
          if (session.cancelled) return;
          const asShot = upright ? extractPage(upright, scaleX, scaleY, canvasSize) : null;
          const weight = (extracted: ExtractedRegions) => extracted.confidences.reduce((sum, c) => sum + c, 0);
          if (asShot && weight(asShot) >= weight(found)) {
            found = asShot;
            frame = { blob: pre.blob, angle: 0 };
          }
        }
      } catch (err) {
        console.warn('ocr-sparse-pass', err);
        rereadFailed = true;
      }
    }

    // Every box of a straightened reading is carried back, so the blur in section 03 lands on the
    // words as they actually sit in the photo.
    const { angle } = frame;
    const result = toResult(
      angle === 0
        ? found
        : {
            ...found,
            regions: found.regions.map((region) => ({ ...region, ...unrotateRect(region, angle, original) }))
          }
    );

    // The catches above keep the answer in hand when an extra pass fails — and one can fail
    // after the reader has opened another photo, whose state these setters now hold.
    if (session.cancelled) return;

    set.setResult(rereadFailed ? { ...result, incomplete: true } : result);
    report({ stage: 'done', value: 1 });
  } catch (err) {
    if (session.cancelled) return;
    console.error('ocr', err);
    set.setError(toErrorCode(err));
  } finally {
    if (!session.cancelled) set.setLoading(false);
  }
}

export function useOCR(fileInfo: BasicFileInfo | null, options?: UseOCROptions) {
  const enabled = options?.enabled ?? true;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<OCRErrorCode | null>(null);
  const [result, setResult] = useState<OCRResult | null>(null);
  const [progress, setProgress] = useState<OCRProgress | null>(null);
  const sessionRef = useRef<OCRSession | null>(null);

  // One session per file: reset state, mark the previous session cancelled.
  useEffect(() => {
    if (!fileInfo) {
      sessionRef.current = null;
      setLoading(false);
      setError(null);
      setResult(null);
      setProgress(null);
      return;
    }
    const session: OCRSession = { cancelled: false, started: false };
    sessionRef.current = session;
    setLoading(true);
    setError(null);
    setResult(null);
    setProgress({ stage: 'queued', value: 0 });
    return () => {
      session.cancelled = true;
      if (sessionRef.current === session) sessionRef.current = null;
    };
  }, [fileInfo]);

  // Start at most once per file, the first time `enabled` is true. Flipping `enabled`
  // back to false does not cancel a run — only a new file (or null) does.
  useEffect(() => {
    const session = sessionRef.current;
    if (!fileInfo || !enabled || !session || session.started || session.cancelled) return;
    session.started = true;
    void runOCR(fileInfo, session, { setProgress, setResult, setError, setLoading });
  }, [fileInfo, enabled]);

  return { loading, error, result, progress };
}
