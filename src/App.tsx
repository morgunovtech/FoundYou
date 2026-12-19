import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { stripContainerMetadata } from './utils/containerMetadata';
import { countRemainingMetadata, losslessCopy } from './utils/verifyExport';
import { hammingDistance, phashFromBlob } from './utils/phash';
import { usePrefersReducedMotion } from './hooks/usePrefersReducedMotion';
import { extensionForMime } from './utils/format';
import { countMetadataFields } from './utils/metadataFields';
import { extrapolateSize, sampleWindows } from './utils/sizeEstimate';
import { InfoBlock } from './components/InfoBlock';
import { SiteHeader } from './components/SiteHeader';
import { SiteFooter } from './components/SiteFooter';
import { UploadZone } from './components/UploadZone';
import { VerifyBlock } from './components/VerifyBlock';
import { SiteContent } from './components/SiteContent';
import { ErrorBoundary } from './components/ErrorBoundary';
import {
  MAX_FILE_SIZE_MB,
  exceedsFileSizeLimit,
  useImageFile,
  type FileError,
  type FileErrorCode,
  type FileOutcome,
  type FileWarningCode
} from './hooks/useImageFile';
import { usePhotoBatch, type BatchItem } from './hooks/usePhotoBatch';
import { splitHandover } from './utils/batchCommon';
import { BatchStrip } from './components/BatchStrip';
import { BatchCommonBlock } from './components/BatchCommonBlock';
import { unreadBlurTargets, type HideTarget } from './utils/hideTargets';
import { useExifMetadata } from './hooks/useExifMetadata';
import { maxExportPixels, megapixels } from './utils/platform';
import { StoryBlock } from './components/StoryBlock';
import { SceneBlock } from './components/SceneBlock';
import { CleanupDownloadBlock } from './components/CleanupDownloadBlock';
import { useImageAnalysis } from './hooks/useImageAnalysis';
import { useOCR } from './hooks/useOCR';
import { useContentCredentials } from './hooks/useContentCredentials';
import { findPlateCandidates } from './utils/plates';
import { findPii } from './utils/pii';
import { useQrCodes } from './hooks/useQrCodes';
import { canShareFiles, shareFile, shareFiles } from './utils/share';
import { useI18n, useT, type MessageKey } from './i18n';
import { FACE_LABEL, type DetectionErrorCode, type DetectionStage } from './types/detection';
import type { OCRErrorCode, OCRStage } from './hooks/useOCR';
import type {
  AntiSearchParams,
  BatchExportEntry,
  BatchScope,
  CleanupPreviewDimensions,
  ManualMask,
  OutputFormat,
  QualityMode,
  VerifyResult
} from './types/cleanup';
import type { BasicFileInfo } from './types/metadata';
import { generateSceneNarrative, withoutTheScreenItself } from './utils/sceneNarrative';
import { analyzeFilename } from './utils/heuristics/filenameAnalyzer';
import { useContainerRead } from './hooks/useContainerSignals';
import { useFrameStats } from './hooks/useFrameStats';
import { generateFileHash, type HashResult } from './utils/heuristics/hashAnalyzer';
import { predictLeakAfter, type DigitalProfile } from './utils/heuristics/digitalProfile';
import { buildProfile, type ProData, type ProfileBuild } from './utils/profileBuild';

import {
  applyAntiSearch,
  applyAntiSearchMeasured,
  antiSearchTargetBits,
  blurBoxes,
  applyColorReduction,
  applyMirror,
  applyPrnuCleanup,
  applyWatermark,
  blurDetections,
  selectBlurTargets,
  blurManualMasks,
  blurOcrRegions,
  blurPlates as blurPlateRegions,
  generateAntiSearchParams
} from './utils/cleanup';

async function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.src = src;
    const cleanup = () => {
      image.onload = null;
      image.onerror = null;
    };
    image.onload = () => {
      cleanup();
      resolve(image);
    };
    image.onerror = () => {
      cleanup();
      reject(new Error('image-load'));
    };
  });
}

const blurDefault = 28;
const PREVIEW_MAX_DIMENSION = 2400;
/** Size-estimate sampling: four windows of 1024 px, measured against a full encode in `sizeEstimate.ts`. */
const SIZE_SAMPLE_SIDE = 1024;
const SIZE_SAMPLE_GRID = 2;

/** Pipeline stage ids from the analysis hooks → progress labels shown by PreviewViewer / OCRBlock. */
const DETECTION_STAGE_KEYS: Record<DetectionStage, MessageKey> = {
  prep: 'detectionStagePrep',
  model: 'detectionStageModel',
  decode: 'detectionStageDecode',
  detect: 'detectionStageDetect',
  process: 'detectionStageProcess',
  done: 'detectionStageDone'
};

const OCR_STAGE_KEYS: Record<OCRStage, MessageKey> = {
  queued: 'ocrStageQueued',
  core: 'ocrStageLoad',
  lang: 'ocrStageLang',
  init: 'ocrStageInit',
  recognize: 'ocrStageRecognize',
  done: 'ocrStageDone'
};

/** Error codes from the hooks → user-facing messages (the hooks stay free of i18n). */
const OCR_ERROR_KEYS: Record<OCRErrorCode, MessageKey> = {
  'ocr-unavailable': 'ocrUnavailable',
  'ocr-failed': 'ocrError',
  // The same words: the reader is told the text was not read, not how the engine failed.
  'ocr-timeout': 'ocrError'
};

const DETECTION_ERROR_KEYS: Record<DetectionErrorCode, MessageKey> = {
  'detection-unavailable': 'detectionUnavailable',
  'detection-failed': 'detectionFailed',
  'content-unavailable': 'contentUnavailable'
};

const FILE_ERROR_KEYS: Record<FileErrorCode, MessageKey> = {
  'file-too-large': 'fileTooLarge',
  'file-too-large-resolution': 'fileTooLargeResolution',
  'unsupported-format': 'unsupportedFormat',
  'heic-conversion-failed': 'heicConversionFailed',
  'browser-format-unsupported': 'browserFormatUnsupported',
  'corrupted-file': 'corruptedFile'
};

const FILE_WARNING_KEYS: Record<FileWarningCode, MessageKey> = {
  'jpeg-truncated': 'truncatedJpeg',
  'png-truncated': 'truncatedPng'
};

/** Formats `canvas.toBlob` can actually produce; anything else falls back to JPEG. */
const ENCODABLE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

/** The per-platform export ceiling lives in `utils/platform.ts`, next to the measurement behind it. */
const MAX_EXPORT_PIXELS = maxExportPixels();
const MAX_EXPORT_MEGAPIXELS = megapixels(MAX_EXPORT_PIXELS);

/** Nothing to blur: one shared empty list, so an option that is off never changes the pipeline's identity. */
const NO_BOXES: never[] = [];
/** A photo nobody has drawn on: one shared empty list for the same reason. */
const NO_MASKS: ManualMask[] = [];
/** Between two downloads of a batch: a browser that is handed several at one instant keeps the first and drops the rest. */
const BATCH_DOWNLOAD_GAP_MS = 400;

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * The encoder quality for a mode. «match» re-encodes at the quality the source was written
 * with (its tables say so, exactly for libjpeg and roughly otherwise), clamped to what is
 * sensible: a 90 % copy of an 80 % original was bigger than the original, which no one
 * pressing «clean» asked for.
 */
function qualityForMode(mode: QualityMode, sourceQuality: number | null): number {
  switch (mode) {
    case 'low':
      return 0.82;
    case 'medium':
      return 0.9;
    case 'match':
      return sourceQuality != null ? Math.min(0.95, Math.max(0.5, sourceQuality / 100)) : 0.9;
    case 'original':
    default:
      return 0.98;
  }
}

/** A PNG or a screenshot-named file: no sensor noise to weaken, no quality knob, nothing to re-encode for. */
function isScreenLikeFile(name: string, mimeType: string, lang: 'ru' | 'en' | 'uz'): boolean {
  if (mimeType === 'image/png') return true;
  try {
    return analyzeFilename(name, lang).isScreenshot;
  } catch (err) {
    // Called while rendering and from the file handler: a name the patterns choke on must not
    // take the page down or leave the picked file unprocessed. The profile reports it itself.
    console.warn('filename', err);
    return false;
  }
}

function createAnonymisedName(extension: string): string {
  const random = Math.random().toString(36).slice(2, 8);
  return `photo-${random}.${extension}`;
}

/** Requested mime (what the UI shows) vs. the one we can hand to `toBlob`. */
function resolveExportMime(outputFormat: OutputFormat, originalMime: string): { requested: string; mime: string } {
  const requested = outputFormat === 'original' ? originalMime : `image/${outputFormat}`;
  const mime = ENCODABLE_MIMES.has(requested) ? requested : 'image/jpeg';
  return { requested, mime };
}

function mimeLabel(mime: string): string {
  const sub = mime.replace(/^image\//, '');
  if (sub === 'jpeg' || sub === 'jpg') return 'JPEG';
  if (sub === 'webp') return 'WebP';
  return sub.toUpperCase();
}

interface ProcessedResult {
  canvas: HTMLCanvasElement;
  /** Scale the canvas was rendered at (preview may be smaller than export). */
  scale: number;
  /** Scale the real export will use — resolution preset and platform cap, no preview limit. */
  exportScale: number;
  /** True when the platform pixel cap forced a smaller export than the preset asked for. */
  platformCapped: boolean;
}

/** An identity for the settings a prepared share file was made with; a change in any of them makes a new one. */
type ShareToken = Record<string, never>;

/** The quality select: `auto` until the reader picks, so each photo of a batch gets the default its own file calls for. */
type QualityChoice = QualityMode | 'auto';

/** Where a batch export stands, for the progress card. */
interface WalkProgress {
  done: number;
  total: number;
  name: string;
}

/**
 * What the batch export reads between its awaits: the page as the last render left it. A walk
 * outlives many renders, so it cannot read any of this from the closure it started in.
 */
interface WalkSnapshot {
  displayedId: string | null;
  /** The open photo is read as far as an export of it needs. */
  ready: boolean;
  exportCleanFile: () => Promise<CleanExport>;
  unread: HideTarget[];
  settingsToken: object;
}

/** What `exportCleanFile` hands back; the caller decides whether the page still shows the photo it was made for. */
interface CleanExport {
  file: File;
  requested: string;
  actualMime: string;
  verify: VerifyResult;
  platformCapped: boolean;
}

const App: React.FC = () => {
  const t = useT();
  const { lang } = useI18n();

  // The title and description a search engine reads from the rendered page must be the ones the
  // static page carries (src/site/renderStatic.ts): the same two dictionary keys, so an in-place
  // language switch keeps the tab and the meta in step with the copy.
  useEffect(() => {
    document.title = t('siteMetaTitle');
    const metaDesc = document.querySelector('meta[name="description"]');
    if (metaDesc) {
      metaDesc.setAttribute('content', t('siteMetaDescription'));
    }
  }, [t]);
  const reducedMotion = usePrefersReducedMotion();
  const { fileInfo, error: fileError, warning: fileWarning, loading, processFile, clearFile } = useImageFile();
  /*
   * A batch: the files of one upload and the one of them the sections below show. A single file
   * is a batch of one. Nothing is kept per photo but its tags, its strip thumbnail and its brush
   * strokes: the page holds one object URL and one decoded picture at any moment, and opening
   * another photo reads it afresh (an iPhone has no room for five decoded 48 MP frames).
   */
  const { items: batchItems, facts: batchFacts, thumbs: batchThumbs, load: loadBatch, adoptThumb } = usePhotoBatch();
  const isBatch = batchItems.length > 1;
  const displayedItem = useMemo(() => {
    if (!fileInfo) return null;
    const source = fileInfo.originalFile ?? fileInfo.file;
    return batchItems.find((item) => item.file === source) ?? null;
  }, [batchItems, fileInfo]);
  const displayedId = displayedItem?.id ?? null;
  /** The photo asked for last; while it is being opened the sections still show the previous one. */
  const [wantedId, setWantedId] = useState<string | null>(null);
  /** Photos of the batch this browser refused to open, with the reason. */
  const [unopened, setUnopened] = useState<Record<string, FileError>>({});
  const [batchScope, setBatchScope] = useState<BatchScope>('all');
  /** A batch export in flight: the page opens the photos one after another and shows this instead of the sections. */
  const [walk, setWalk] = useState<WalkProgress | null>(null);
  const walking = walk !== null;
  const [blurFaces, setBlurFaces] = useState(false);
  const [blurText, setBlurText] = useState(false);
  const [blurPlates, setBlurPlates] = useState(false);
  const [blurQr, setBlurQr] = useState(false);
  const [blurDocuments, setBlurDocuments] = useState(false);
  const anyBlur = blurFaces || blurText || blurPlates || blurQr || blurDocuments;
  /*
   * What the passes below read during a batch export. The pixel passes (recognition, OCR, codes)
   * run for a photo the export walks through only when a blur needs their answer; with no blur on
   * a copy needs the tags and the JPEG tables alone. The passes that only feed section 02 (the
   * flat-pixel share, Content Credentials) do not run during the walk at all.
   */
  const heavyFile = walking && !anyBlur ? null : fileInfo;
  const sectionFile = walking ? null : fileInfo;
  /** The photo on the page right now, for work that started under an earlier one. */
  const latestFileRef = useRef<BasicFileInfo | null>(null);
  // Authenticity inputs read once per file: the JPEG tables from the bytes, the flat-pixel share
  // from the pixels. Both feed the origin judge in the profile below and the cards in section 02.
  const { signals: jpeg, settled: jpegSettled } = useContainerRead(fileInfo);
  const frame = useFrameStats(sectionFile);
  useEffect(() => {
    latestFileRef.current = fileInfo;
  }, [fileInfo]);
  /** `t` for a message written from inside an effect that must not run again because the language changed. */
  const tRef = useRef(t);
  useEffect(() => {
    tRef.current = t;
  }, [t]);
  const inlineErrorLabels = useMemo(() => ({ inlineTitle: t('errorInlineTitle'), retry: t('errorRetry') }), [t]);
  const { metadata, settledFile: metadataFile } = useExifMetadata(fileInfo);
  const credentials = useContentCredentials(sectionFile);
  const {
    loading: analysisLoading,
    error: analysisError,
    detectionStatus,
    detections,
    modelUnavailable,
    settledFile
  } = useImageAnalysis(heavyFile);
  // OCR starts only once detection has settled for this very file (success or failure):
  // both compete for the GPU/CPU and the network, and the profile needs detection first.
  const {
    loading: ocrLoading,
    error: ocrError,
    result: ocrResult,
    progress: ocrProgress
  } = useOCR(heavyFile, {
    enabled: settledFile === fileInfo
  });

  /**
   * Decoded source for the current file, shared by the perceptual hash, the QR pass,
   * every preview regeneration and the export. Stored as a promise so parallel callers await one decode.
   */
  const sourceImageRef = useRef<{ url: string; promise: Promise<HTMLImageElement> } | null>(null);
  const getSourceImage = useCallback((info: BasicFileInfo) => {
    const cached = sourceImageRef.current;
    if (cached && cached.url === info.dataUrl) return cached.promise;
    const promise = loadImageElement(info.dataUrl).catch((err) => {
      if (sourceImageRef.current?.promise === promise) sourceImageRef.current = null;
      throw err;
    });
    sourceImageRef.current = { url: info.dataUrl, promise };
    return promise;
  }, []);

  const { codes: qrCodes, loading: qrLoading, failed: qrFailed } = useQrCodes(heavyFile, getSourceImage);
  // What is read off the pixels is still on its way: detection, then OCR (which starts once
  // detection has settled for this file), and the code reader.
  const pixelsPending = Boolean(fileInfo) && (analysisLoading || settledFile !== fileInfo || ocrLoading || qrLoading);
  // Plates are OCR tokens that read like a plate or sit on a detected vehicle; shared by the profile and the blur.
  // Names in a chat are only looked for on a screen capture; the flag comes from the file alone,
  // not from the profile, because the profile depends on these findings in turn.
  const screenLike = useMemo(
    () =>
      fileInfo
        ? isScreenLikeFile(
            fileInfo.originalName ?? fileInfo.file.name,
            fileInfo.originalMimeType ?? fileInfo.mimeType,
            lang
          )
        : false,
    [fileInfo, lang]
  );
  const piiFindings = useMemo(() => findPii(ocrResult, { screenLike }), [ocrResult, screenLike]);
  /** OCR boxes a document or contact was read from: what «Скрыть документы» blurs. */
  const documentBoxes = useMemo(() => {
    if (!ocrResult) return [];
    const indexes = new Set(piiFindings.flatMap((finding) => finding.regions));
    return ocrResult.regions.filter((_, index) => indexes.has(index));
  }, [ocrResult, piiFindings]);
  const plateCandidates = useMemo(
    () =>
      fileInfo
        ? findPlateCandidates(ocrResult, detections, { width: fileInfo.width, height: fileInfo.height }, { screenLike })
        : [],
    [fileInfo, ocrResult, detections, screenLike]
  );

  /**
   * The profile is stored with the file it was built for and read back only while that file
   * is the current one, so section 02 never shows another photo's facts while this one is
   * still being analysed. An entry with `profile: null` is an analysis that ran and failed —
   * not the same as no entry, which is one still running.
   */
  const [profileEntry, setProfileEntry] = useState<{
    file: BasicFileInfo;
    profile: DigitalProfile | null;
    proData: ProData | null;
  } | null>(null);
  const currentProfile = profileEntry && profileEntry.file === fileInfo ? profileEntry : null;
  const digitalProfile = currentProfile?.profile ?? null;
  const proData = currentProfile?.proData ?? null;
  const profileFailed = currentProfile !== null && currentProfile.profile === null;

  /**
   * The byte hash and the perceptual hash, once per file. They used to be recomputed inside the
   * profile effect, which runs three to five times per photo as detection, credentials, QR and
   * OCR land — each time re-reading up to 50 MB and hashing it — and a rejection there (an
   * expired Android content URI, `crypto.subtle` missing on an insecure LAN origin) left
   * section 02 on «factsPending» for good. A failure is `hash: null`, which `ProData` allows.
   */
  const [hashEntry, setHashEntry] = useState<{ file: BasicFileInfo; hash: HashResult | null } | null>(null);
  useEffect(() => {
    // A batch export reads no hash: it would decode and hash every photo it walks through.
    if (!fileInfo || walking) return;
    let cancelled = false;
    void (async () => {
      let hash: HashResult | null = null;
      try {
        const decoded = await getSourceImage(fileInfo).catch(() => null);
        hash = await generateFileHash(fileInfo.originalFile ?? fileInfo.file, decoded);
      } catch (err) {
        console.warn('file-hash', err);
      }
      if (!cancelled) setHashEntry({ file: fileInfo, hash });
    })();
    return () => {
      cancelled = true;
    };
  }, [fileInfo, getSourceImage, walking]);
  const fileHash = hashEntry && hashEntry.file === fileInfo ? hashEntry : null;

  /*
   * The profile is built as soon as the file's own records are read: the place, the time, the
   * device and the origin need the tags and the hash, not the recognition model, and on a first
   * visit that model is a download of tens of megabytes. People, text, plates, codes and
   * documents join as they arrive — each is a section that exists only when something was found,
   * so an early profile says nothing false about them, and `pixelsPending` tells the reader the
   * list is still growing.
   */
  useEffect(() => {
    if (!fileInfo || walking) return; // section 02 is not on the page during a batch export
    if (metadataFile !== fileInfo) return; // the tags of this very file, read or failed
    if (!fileHash) return; // the hashes arrive once per file (above); the profile follows them

    let cancelled = false;
    // Yield once so a burst of arrivals (OCR, then plates and documents) coalesces into one profile.
    void Promise.resolve().then(() => {
      if (cancelled) return;
      /*
       * The heuristics read whatever a stranger's file carries, so one of them can throw.
       * `buildProfile` leaves out the part that failed and builds the rest; if it cannot build
       * anything, the entry is stored as failed. Either way the section leaves «factsPending»:
       * a rejection that was only logged kept «Собираем факты…» on the page for good.
       */
      let built: ProfileBuild | null = null;
      try {
        built = buildProfile({
          fileInfo,
          metadata: metadata ?? null,
          hash: fileHash.hash,
          jpeg,
          frame,
          credentials: { status: credentials.status, data: credentials.data },
          detections,
          ocrResult: ocrResult ?? null,
          plates: plateCandidates,
          qrCodes,
          pii: piiFindings,
          lang
        });
      } catch (err) {
        console.warn('digital-profile', err);
      }
      setProfileEntry({ file: fileInfo, profile: built?.profile ?? null, proData: built?.proData ?? null });
    });
    return () => {
      cancelled = true;
    };
  }, [
    fileInfo,
    metadata,
    detections,
    ocrResult,
    plateCandidates,
    qrCodes,
    piiFindings,
    credentials.data,
    credentials.status,
    metadataFile,
    lang,
    fileHash,
    jpeg,
    frame,
    walking
  ]);

  type NoticeState = { type: 'success' | 'error' | 'info'; message: string };

  // Off by default (owner's decision, 2026-12-04): weakening the sensor trace re-touches every
  // pixel for a threat few readers have. It is a switch in the metadata card and part of «Применить всё».
  const [prnuCleanup, setPrnuCleanup] = useState(false);
  const [blurStrength, setBlurStrength] = useState(blurDefault);
  const [qualityChoice, setQualityChoice] = useState<QualityChoice>('auto');
  // The original filename is itself a leak the profile heuristics flag, so neutral naming is on by default.
  const [renameFile, setRenameFile] = useState(true);
  const [manualMaskMode, setManualMaskMode] = useState(false);
  /** Brush strokes belong to the photo they were drawn on: keyed by the photo of the batch. */
  const [masksByItem, setMasksByItem] = useState<Record<string, ManualMask[]>>({});
  const maskKey = displayedId ?? 'none';
  const manualMasks = masksByItem[maskKey] ?? NO_MASKS;
  const [antiSearchEnabled, setAntiSearchEnabled] = useState(false);
  const [antiSearchLevel, setAntiSearchLevel] = useState(2);
  const [watermarkEnabled, setWatermarkEnabled] = useState(false);
  const [watermarkText, setWatermarkText] = useState('');
  // A blur the reader switched on has nothing to cover until the pixels are read: an export started
  // now would leave without it and still be handed over as a clean copy. The metadata-only export
  // (no blur chosen) never waits.
  const redactionPending = pixelsPending && anyBlur;
  // Text was not read to the end: the run failed, or its reading for scattered words did. The
  // boxes of the first reading are kept and blurred, and section 03 says the reading is not whole:
  // a plate or a label only that reading finds would otherwise leave as «не обнаружено».
  const ocrUnread = ocrError !== null || Boolean(ocrResult?.incomplete);
  /**
   * Cleaned file kept for a second tap when the share sheet needs a fresh user gesture. It is
   * stored with the settings it was made for, so any change simply makes it stale.
   */
  const [shareEntry, setShareEntry] = useState<{ file: File; token: ShareToken } | null>(null);
  const [mirrorEnabled, setMirrorEnabled] = useState(false);
  const [downscaleMax, setDownscaleMax] = useState<number>(0); // 0 = off
  const [outputFormat, setOutputFormat] = useState<OutputFormat>('original');
  const [processing, setProcessing] = useState(false);
  const [notice, setNotice] = useState<NoticeState | null>(null);
  const [previewDataUrl, setPreviewDataUrl] = useState<string | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [estimatedSize, setEstimatedSize] = useState<number | null>(null);
  const [previewDimensions, setPreviewDimensions] = useState<CleanupPreviewDimensions | null>(null);
  const [platformCapped, setPlatformCapped] = useState(false);
  const [verifyResult, setVerifyResult] = useState<VerifyResult | null>(null);
  /** The photo whose «metadata only» copy did not pass its check: it is re-encoded instead (`losslessExport`). */
  const [losslessRefused, setLosslessRefused] = useState<BasicFileInfo | null>(null);
  /** The quality the source JPEG was written with, from its tables; null for other containers or before they are read. */
  const sourceQuality = useMemo(() => (jpeg ? (jpeg.ijgQuality ?? jpeg.estimatedQuality) : null), [jpeg]);
  /*
   * The quality the copy is written with. Until the reader picks one it follows the file: a JPEG
   * written below 90 % is re-encoded at its own quality rather than blown up to 90 %; a screenshot
   * or a PNG has nothing to re-encode for and takes the lossless path (container rewritten, pixels
   * kept), the same as «Только метаданные»; anything else gets «medium». Derived, not stored, so
   * every photo of a batch gets the default its own file calls for. «match» picked by hand means
   * «medium» for a file whose tables say nothing (a PNG, a HEIC).
   */
  const qualityMode: QualityMode =
    qualityChoice === 'auto'
      ? sourceQuality != null && sourceQuality < 90
        ? 'match'
        : screenLike
          ? 'original'
          : 'medium'
      : qualityChoice === 'match' && sourceQuality == null
        ? 'medium'
        : qualityChoice;
  /** The index the copy would have with the current settings: the same arithmetic as the index itself. */
  const predictedLeak = useMemo(
    () =>
      digitalProfile
        ? predictLeakAfter(digitalProfile, { blurFaces, blurText, blurPlates, blurQr, blurDocuments })
        : null,
    [digitalProfile, blurFaces, blurText, blurPlates, blurQr, blurDocuments]
  );
  // The index is arithmetic over everything found in the photo. While the pixels are still being
  // read it is a sum without some of its terms: section 02 says so next to it, the summary and the
  // receipt of an export in section 03 have no such line, so they show no index until it is whole.
  const leakBefore = pixelsPending ? null : (digitalProfile?.leakScore ?? null);
  const leakAfter = pixelsPending ? null : predictedLeak;
  const reduceColor = antiSearchEnabled && antiSearchLevel === 3;
  /**
   * What the watermark draws, null while it is off. The default text is the only thing in the
   * pipeline that depends on the language, and it is resolved here, to a string: `t` itself is
   * a new function after every language switch, and as a dependency of the pipeline it redrew
   * the preview, dropped the line of the last check and threw away a file prepared for the
   * share sheet — for a picture that had not changed. Now the pipeline changes with the
   * language only when the default text is what is drawn.
   */
  const watermarkLabel = watermarkEnabled ? watermarkText.trim() || t('watermarkText') : null;
  /**
   * «Только метаданные» on a JPEG or PNG source: nothing in the settings touches the pixels, so
   * the export keeps the original picture bytes and only rewrites the container (every
   * metadata segment and anything after the end of the image go). Other sources (HEIC,
   * WebP) have no original JPEG/PNG bytes to keep and are re-encoded once instead — and so is
   * a JPEG or PNG whose rewritten copy did not pass its own check (`losslessCopy`: a file cut
   * short, a structure the walk cannot follow): the preview below finds that out and names the
   * photo in `losslessRefused`, so the summary stops promising the original bytes.
   */
  const losslessExport = useMemo(
    () =>
      Boolean(fileInfo) &&
      losslessRefused !== fileInfo &&
      !fileInfo?.wasConverted &&
      (fileInfo?.mimeType === 'image/jpeg' || fileInfo?.mimeType === 'image/png') &&
      !prnuCleanup &&
      !blurFaces &&
      !blurText &&
      !blurPlates &&
      !blurQr &&
      !blurDocuments &&
      manualMasks.length === 0 &&
      !antiSearchEnabled &&
      !mirrorEnabled &&
      downscaleMax === 0 &&
      !watermarkEnabled &&
      qualityMode === 'original' &&
      outputFormat === 'original',
    [
      fileInfo,
      losslessRefused,
      prnuCleanup,
      blurFaces,
      blurText,
      blurPlates,
      blurQr,
      blurDocuments,
      manualMasks.length,
      antiSearchEnabled,
      mirrorEnabled,
      downscaleMax,
      watermarkEnabled,
      qualityMode,
      outputFormat
    ]
  );

  const metadataFieldCount = useMemo(() => countMetadataFields(metadata), [metadata]);

  /** Boxes the «hide faces» option works from: detected faces only; people without a face are covered with the brush. */
  const blurCandidates = useMemo(() => detections.filter((det) => det.label === FACE_LABEL), [detections]);
  /** Perceptual-hash distance the anti-search transform reached on the last preview; shown in the summary. */
  const [antiSearchDistance, setAntiSearchDistance] = useState<number | null>(null);
  /** Regions that will actually be blurred — shown as the count in the cleanup summary. */
  const blurTargetCount = useMemo(() => selectBlurTargets(blurCandidates).length, [blurCandidates]);

  // A fresh random set whenever the toggle or the level changes; nothing to mirror through an effect.
  const antiSearchParams = useMemo<AntiSearchParams | null>(
    () => (antiSearchEnabled ? generateAntiSearchParams({ level: antiSearchLevel }) : null),
    [antiSearchEnabled, antiSearchLevel]
  );
  /**
   * The strength the measured preview settled on, keyed by the seed of the params it started
   * from. The export applies it once instead of measuring again on the full-size canvas.
   */
  const measuredAntiSearchRef = useRef<{ seed: number; params: AntiSearchParams } | null>(null);

  /**
   * Swap the processed-preview blob URL, revoking whatever it replaces.
   * Functional updater so concurrent callers never leak the previous URL.
   */
  const replacePreviewUrl = useCallback((next: string | null) => {
    setPreviewDataUrl((prev) => {
      if (prev && prev !== next && prev.startsWith('blob:')) {
        URL.revokeObjectURL(prev);
      }
      return next;
    });
  }, []);

  const previewUrlRef = useRef<string | null>(null);
  useEffect(() => {
    previewUrlRef.current = previewDataUrl;
  }, [previewDataUrl]);
  useEffect(
    () => () => {
      if (previewUrlRef.current && previewUrlRef.current.startsWith('blob:')) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
    },
    []
  );

  // New file (or none): drop the decoded source and every derived preview artefact. The cache is
  // keyed by the file's URL, so it is cleared only when it holds another file's picture: the QR
  // effect runs before this one and has already primed it for the new file, and nulling it here
  // used to decode every picture twice.
  useEffect(() => {
    if (sourceImageRef.current && sourceImageRef.current.url !== fileInfo?.dataUrl) sourceImageRef.current = null;
    replacePreviewUrl(null);
    setEstimatedSize(null);
    setPreviewDimensions(null);
    setPlatformCapped(false);
    setVerifyResult(null);
  }, [fileInfo, replacePreviewUrl]);

  // Once an upload is accepted, bring what it produced into view and focus: the first results
  // section (01, the scene) for one photo, the strip for a batch. Only a new upload moves the
  // page — opening another photo from the strip, or the export walking through the batch, leaves
  // the reader where they are.
  const previousFileRef = useRef<BasicFileInfo | null>(null);
  const scrollOnOpenRef = useRef(false);
  useEffect(() => {
    const previous = previousFileRef.current;
    previousFileRef.current = fileInfo;
    if (!fileInfo || fileInfo === previous) return;
    if (!scrollOnOpenRef.current) return;
    scrollOnOpenRef.current = false;
    const heading = document.getElementById(isBatch ? 'batch-strip-title' : 'sec-scene');
    if (!heading) return;
    const reduceMotion = reducedMotion;
    heading.tabIndex = -1;
    heading.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' });
    heading.focus({ preventScroll: true });
  }, [fileInfo, reducedMotion, isBatch]);

  // A rejected file (dropped or pasted anywhere on a long page): the message lives in the drop
  // zone at the top — bring it into view. A photo of a batch that would not open says so in the
  // strip, under its own thumbnail, and the page stays where it is.
  useEffect(() => {
    if (!fileError || isBatch) return;
    document
      .getElementById('upload-zone')
      ?.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [fileError, reducedMotion, isBatch]);

  /**
   * The photo asked for last that was not refused: the one displayed, or one whose opening is in
   * flight. When it differs from the displayed photo, an open is pending — and whoever needs the
   * displayed one to stay (a click on it, the export, «Остановить») opens it again, which is what
   * supersedes the pending open in `useImageFile`.
   */
  const lastOpenRef = useRef<string | null>(null);
  /** Opens one photo of the batch in the sections below. A refusal is kept with the photo, for the strip. */
  const openItem = useCallback(
    async (item: BatchItem): Promise<FileOutcome> => {
      setWantedId(item.id);
      const before = lastOpenRef.current;
      lastOpenRef.current = item.id;
      const outcome = await processFile(item.file);
      if (outcome.status === 'refused') {
        setUnopened((current) => ({ ...current, [item.id]: outcome.error }));
        if (lastOpenRef.current === item.id) lastOpenRef.current = before;
      }
      return outcome;
    },
    [processFile]
  );

  /** Bumped by whatever ends a batch export: a new upload, «Остановить». A walk checks it after every await. */
  const walkRunRef = useRef(0);
  /** A batch export is on the page, as of the last render (`handleFiles` reads it before it ends the walk). */
  const walkingRef = useRef(false);
  const [batchResult, setBatchResult] = useState<{ token: object; entries: BatchExportEntry[] } | null>(null);

  /**
   * A new upload: one photo or a batch. Every setting goes back to its default, and the first
   * photo that opens is shown; one that the browser refuses is marked in the strip and the next
   * is tried.
   */
  const handleFiles = useCallback(
    async (files: File[]) => {
      walkRunRef.current += 1;
      // An export in flight may have left on the page a photo the reader never opened. The
      // sections come back the moment the walk ends, and `useImageFile` keeps the current photo
      // while the new one decodes and when it is refused — section 02 would then ask about the
      // place of that photo. So an upload during an export takes the photo off the page first.
      // So does a batch: the photo on the page is not one of its photos, and section 03 would
      // offer «все снимки» of the new batch from a photo outside it — an export with no photo of
      // the reader's to come back to.
      if (walkingRef.current || files.length > 1) clearFile();
      lastOpenRef.current = null;
      setWalk(null);
      setPrnuCleanup(false);
      setBlurFaces(false);
      setBlurStrength(blurDefault);
      setNotice(null);
      setQualityChoice('auto');
      setRenameFile(true);
      setMasksByItem({});
      setManualMaskMode(false);
      setAntiSearchEnabled(false);
      setAntiSearchLevel(2);
      setWatermarkEnabled(false);
      setWatermarkText('');
      setBlurText(false);
      setBlurPlates(false);
      setBlurQr(false);
      setBlurDocuments(false);
      setMirrorEnabled(false);
      setDownscaleMax(0);
      setOutputFormat('original');
      setBatchScope('all');
      setBatchResult(null);
      setUnopened({});
      scrollOnOpenRef.current = true;
      const items = loadBatch(files);
      // A file over the size limit is refused before a byte of it is read (`usePhotoBatch` skips
      // it too); the strip says so at once, not only when the reader clicks it.
      if (items.length > 1) {
        const tooLarge = items.filter((item) => exceedsFileSizeLimit(item.file));
        if (tooLarge.length > 0) {
          const refusal: FileError = { code: 'file-too-large', params: { limit: MAX_FILE_SIZE_MB } };
          setUnopened(Object.fromEntries(tooLarge.map((item) => [item.id, refusal])));
        }
      }
      for (const item of items) {
        const outcome = await openItem(item);
        if (outcome.status !== 'refused') break;
      }
    },
    [loadBatch, openItem, clearFile]
  );

  /** The strip: open another photo of the batch. The settings of section 03 stay as they are. */
  const handleOpenItem = useCallback(
    (id: string) => {
      const item = batchItems.find((entry) => entry.id === id);
      // The displayed photo is opened again only while another one is on its way: the last click wins.
      if (!item || (id === displayedId && lastOpenRef.current === id)) return;
      setNotice(null);
      setManualMaskMode(false);
      void openItem(item);
    },
    [batchItems, displayedId, openItem]
  );

  // A photo the browser could not decode for the strip (HEIC outside Safari) gets the preview
  // made when it was opened.
  useEffect(() => {
    if (isBatch && displayedId && fileInfo?.thumbnailUrl) adoptThumb(displayedId, fileInfo.thumbnailUrl);
  }, [isBatch, displayedId, fileInfo, adoptThumb]);

  // Only the inputs a switched-on option reads may re-run the pipeline: OCR, plates, QR codes and
  // document boxes arrive at different moments, and each used to cost a full preview (a per-pixel
  // PRNU pass, an encode, four sample windows) whether or not anything read them.
  const facesToBlur = useMemo(() => (blurFaces ? blurCandidates : NO_BOXES), [blurFaces, blurCandidates]);
  const textToBlur = useMemo(() => (blurText ? ocrResult : null), [blurText, ocrResult]);
  const platesToBlur = useMemo(() => (blurPlates ? plateCandidates : NO_BOXES), [blurPlates, plateCandidates]);
  const qrToBlur = useMemo(() => (blurQr ? qrCodes : NO_BOXES), [blurQr, qrCodes]);
  const documentsToBlur = useMemo(() => (blurDocuments ? documentBoxes : NO_BOXES), [blurDocuments, documentBoxes]);

  const createProcessedCanvas = useCallback(
    async (options?: { maxDimension?: number }): Promise<ProcessedResult | null> => {
      if (!fileInfo) return null;
      const { width: sourceWidth, height: sourceHeight } = fileInfo;
      const longest = Math.max(sourceWidth, sourceHeight) || 1;

      // Base scale first: resolution preset, then the platform pixel cap, then
      // (preview only) the preview ceiling. Every op below runs on that canvas,
      // so nothing is ever rendered larger than the file that leaves the app.
      const pixelCap = Math.sqrt(MAX_EXPORT_PIXELS / Math.max(1, sourceWidth * sourceHeight));
      let exportScale = 1;
      if (downscaleMax > 0) {
        exportScale = Math.min(exportScale, downscaleMax / longest);
      }
      const platformCapped = pixelCap < exportScale;
      exportScale = Math.min(exportScale, pixelCap);
      const scale = options?.maxDimension ? Math.min(exportScale, options.maxDimension / longest) : exportScale;
      const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
      const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

      const image = await getSourceImage(fileInfo);
      const baseCanvas = document.createElement('canvas');
      baseCanvas.width = targetWidth;
      baseCanvas.height = targetHeight;
      const ctx = baseCanvas.getContext('2d');
      if (!ctx) {
        throw new Error('canvas');
      }
      ctx.drawImage(image, 0, 0, targetWidth, targetHeight);

      const scaledDetections = facesToBlur.map((det) => ({
        ...det,
        x: det.x * scale,
        y: det.y * scale,
        width: det.width * scale,
        height: det.height * scale
      }));

      const scaledMasks = manualMasks.map((mask) => ({
        ...mask,
        points: mask.points.map((pt) => ({ x: pt.x * scale, y: pt.y * scale })),
        radius: mask.radius * scale
      }));

      if (scaledDetections.length > 0) {
        blurDetections(ctx, baseCanvas, scaledDetections, blurStrength);
      }

      if (textToBlur && textToBlur.regions.length > 0) {
        blurOcrRegions(ctx, baseCanvas, textToBlur.regions, blurStrength, scale);
      }

      if (platesToBlur.length > 0) {
        blurPlateRegions(ctx, baseCanvas, platesToBlur, blurStrength, scale);
      }

      if (qrToBlur.length > 0) {
        // A QR box is blurred like a text region: the same padding, the same strength.
        blurBoxes(ctx, baseCanvas, qrToBlur, blurStrength, scale);
      }

      if (documentsToBlur.length > 0) {
        blurBoxes(ctx, baseCanvas, documentsToBlur, blurStrength, scale);
      }

      if (scaledMasks.length > 0) {
        blurManualMasks(ctx, baseCanvas, scaledMasks, blurStrength);
      }

      let workingCanvas = baseCanvas;

      if (prnuCleanup) {
        workingCanvas = applyPrnuCleanup(workingCanvas);
      }

      if (antiSearchEnabled && antiSearchParams) {
        const settled = measuredAntiSearchRef.current;
        if (!options?.maxDimension && settled && settled.seed === antiSearchParams.noiseSeed) {
          // Export: the preview already found the strength that meets the target; apply it once.
          workingCanvas = applyAntiSearch(workingCanvas, settled.params);
        } else {
          // Preview: measured against the perceptual hash of the frame, the field and crop grow
          // until the level's target is met; the result is kept for the export.
          const measured = applyAntiSearchMeasured(
            workingCanvas,
            antiSearchParams,
            antiSearchTargetBits(antiSearchLevel)
          );
          workingCanvas = measured.canvas;
          measuredAntiSearchRef.current = { seed: antiSearchParams.noiseSeed, params: measured.params };
          setAntiSearchDistance(measured.distance);
        }
      } else {
        setAntiSearchDistance(null);
      }

      if (reduceColor) {
        workingCanvas = applyColorReduction(workingCanvas);
      }

      if (mirrorEnabled) {
        workingCanvas = applyMirror(workingCanvas);
      }

      if (watermarkLabel != null) {
        workingCanvas = applyWatermark(workingCanvas, watermarkLabel);
      }

      return { canvas: workingCanvas, scale, exportScale, platformCapped };
    },
    [
      fileInfo,
      getSourceImage,
      facesToBlur,
      textToBlur,
      platesToBlur,
      qrToBlur,
      documentsToBlur,
      blurStrength,
      manualMasks,
      antiSearchEnabled,
      antiSearchParams,
      antiSearchLevel,
      reduceColor,
      mirrorEnabled,
      downscaleMax,
      watermarkLabel,
      prnuCleanup
    ]
  );

  /**
   * Runs the pipeline and returns the verified clean file. Shared by download and share. It
   * changes no state of its own: the caller checks that the photo it started for is still the
   * one on the page before applying `verify` and `platformCapped` — an export of A that finished
   * after B was loaded used to stamp A's «было N полей, осталось 0» under B's preview.
   */
  const exportCleanFile = useCallback(async (): Promise<CleanExport> => {
    if (!fileInfo) {
      throw new Error('no-file');
    }
    if (import.meta.env.DEV) {
      console.info('[pipeline] export:start', { mime: fileInfo.mimeType, qualityMode, outputFormat, losslessExport });
    }
    const { requested, mime: exportMime } = resolveExportMime(outputFormat, fileInfo.mimeType);
    let blob: Blob | null = null;
    let platformCapped = false;
    if (losslessExport) {
      // The original bytes, minus every metadata segment and whatever follows the end of the image.
      // The copy leaves this way only when it was rewritten and re-parses to 0 fields; anything
      // else — a file whose extension lies about its format, a JPEG the walk cannot follow, a
      // copy that still counts a field — is null and takes the re-encode path below. The
      // original itself is never what is downloaded.
      blob = await losslessCopy(fileInfo.originalFile ?? fileInfo.file);
    }
    if (!blob) {
      const result = await createProcessedCanvas();
      if (!result) {
        throw new Error('no-canvas');
      }
      const { canvas } = result;
      platformCapped = result.platformCapped;
      const quality = exportMime === 'image/png' ? undefined : qualityForMode(qualityMode, sourceQuality);
      const encodedBlob: Blob = await new Promise((resolve, reject) => {
        canvas.toBlob(
          (encoded) => {
            if (encoded) resolve(encoded);
            else reject(new Error('export-failed'));
          },
          exportMime,
          quality
        );
      });
      // The browser's encoder adds container metadata of its own (Chrome: an sRGB ICC
      // profile in APP2 / iCCP). Harmless, but "0 fields left" must be literally true.
      blob = await stripContainerMetadata(encodedBlob);
    }
    // Safari answers a WebP request with PNG; trust the blob, not the request.
    const actualMime = blob.type || exportMime;
    const extension = extensionForMime(actualMime);
    const baseName = (fileInfo.originalName ?? fileInfo.file.name).replace(/\.[^/.]+$/, '');
    const fileName = renameFile ? createAnonymisedName(extension) : `${baseName}.cleaned.${extension}`;

    const remaining = await countRemainingMetadata(blob);
    // The perceptual distance to the original tells whether reverse image search still links the copy.
    const originalPhash = proData?.hash?.phash ?? null;
    const exportPhash = originalPhash ? await phashFromBlob(blob) : null;
    const phashDistance = originalPhash && exportPhash ? hammingDistance(originalPhash, exportPhash) : null;
    const verify: VerifyResult = {
      before: metadataFieldCount,
      after: remaining,
      phashDistance,
      trailingBytesBefore: metadata?.samsung?.bytes ?? 0,
      thumbnailBytesBefore: metadata?.thumbnail?.bytes ?? 0,
      leakBefore,
      leakAfter,
      antiSearchApplied: antiSearchEnabled
    };
    if (import.meta.env.DEV) {
      console.info('[pipeline] export:done', { mime: actualMime, remaining, phashDistance });
    }
    return { file: new File([blob], fileName, { type: actualMime }), requested, actualMime, verify, platformCapped };
  }, [
    fileInfo,
    createProcessedCanvas,
    losslessExport,
    qualityMode,
    sourceQuality,
    renameFile,
    outputFormat,
    metadataFieldCount,
    proData?.hash?.phash,
    metadata?.samsung?.bytes,
    metadata?.thumbnail?.bytes,
    leakBefore,
    leakAfter,
    antiSearchEnabled
  ]);

  const triggerDownload = useCallback((file: File) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    document.body.appendChild(link);
    link.click();
    setTimeout(() => {
      URL.revokeObjectURL(link.href);
      document.body.removeChild(link);
    }, 2000);
  }, []);

  const handleDownload = useCallback(async () => {
    if (!fileInfo) {
      return;
    }
    const startedFor = fileInfo;
    setProcessing(true);
    setNotice(null);
    try {
      const { file, requested, actualMime, verify, platformCapped: capped } = await exportCleanFile();
      triggerDownload(file);
      // The photo changed while this ran: the file is what was asked for, the state under B's preview is not.
      if (latestFileRef.current !== startedFor) return;
      setVerifyResult(verify);
      setPlatformCapped(capped);
      const messages = [t('downloadReady')];
      if (actualMime !== requested) {
        messages.push(t('formatFallback', { from: mimeLabel(requested), to: mimeLabel(actualMime) }));
      }
      setNotice({ type: 'success', message: messages.join(' ') });
    } catch (err) {
      console.error(err);
      setNotice({ type: 'error', message: t('cleanupFailed') });
    } finally {
      setProcessing(false);
    }
  }, [fileInfo, exportCleanFile, triggerDownload, t]);

  // The share sheet needs a user gesture and a long export can outlive it: the prepared file
  // is then kept for one more tap instead of being thrown away.
  // A fresh token whenever the pipeline or export settings change; the prepared file is tied to it.
  // The token's identity is the point: a new object whenever any of these changes, and nothing
  // else reads it, which is why the dependency list is longer than the body uses.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shareToken = useMemo<ShareToken>(() => ({}), [createProcessedCanvas, outputFormat, qualityMode, renameFile]);
  const shareReady = shareEntry && shareEntry.token === shareToken ? shareEntry.file : null;
  const setShareReady = useCallback(
    (file: File | null) => setShareEntry(file ? { file, token: shareToken } : null),
    [shareToken]
  );

  const handleShare = useCallback(async () => {
    if (!fileInfo) {
      return;
    }
    setNotice(null);
    let file = shareReady;
    if (!file) {
      const startedFor = fileInfo;
      setProcessing(true);
      try {
        const exported = await exportCleanFile();
        file = exported.file;
        if (latestFileRef.current !== startedFor) return;
        setVerifyResult(exported.verify);
        setPlatformCapped(exported.platformCapped);
      } catch (err) {
        console.error(err);
        setNotice({ type: 'error', message: t('cleanupFailed') });
        return;
      } finally {
        setProcessing(false);
      }
    }
    const outcome = await shareFile(file, file.name);
    switch (outcome) {
      case 'shared':
        setShareReady(null);
        setNotice({ type: 'success', message: t('shareDone') });
        break;
      case 'cancelled':
        setShareReady(file);
        break;
      case 'needs-gesture':
        setShareReady(file);
        setNotice({ type: 'info', message: t('shareTapAgain') });
        break;
      default:
        setShareReady(null);
        triggerDownload(file);
        setNotice({ type: 'info', message: t('shareFallbackDownload') });
    }
  }, [fileInfo, shareReady, setShareReady, exportCleanFile, triggerDownload, t]);

  const shareSupported = useMemo(() => canShareFiles(), []);

  /*
   * ── Batch export ──
   * «Все снимки»: the settings of section 03 are applied to every photo of the batch. The page
   * has one photo open at a time, so the export walks: the open photo first (it is already read),
   * then each of the others — open it, wait until it is read as far as its copy needs, export —
   * and at the end the photo the reader had open comes back. «Read as far as its copy needs» is
   * the tags and the JPEG tables always, and with a blur switched on also everything the blur
   * covers (recognition, OCR, codes): a copy never leaves without the blur that was asked for.
   * While it walks, sections 01–03 are off the page — section 02 would otherwise ask about the
   * place of a photo the reader never opened.
   */
  /** An identity for the reader's settings: copies made under it are handed over again without a new export. */
  const settingsToken = useMemo<object>(
    () => ({}),
    // The token's identity is the point, as with `shareToken`: nothing reads these values from it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      batchItems,
      masksByItem,
      prnuCleanup,
      blurFaces,
      blurText,
      blurPlates,
      blurQr,
      blurDocuments,
      blurStrength,
      qualityChoice,
      renameFile,
      outputFormat,
      downscaleMax,
      mirrorEnabled,
      watermarkLabel,
      antiSearchEnabled,
      antiSearchLevel
    ]
  );
  const batchReady = batchResult && batchResult.token === settingsToken ? batchResult.entries : null;

  /** The blurs that are on over a reading that failed for the open photo; a batch line repeats them per file. */
  const unreadTargets = useMemo(
    () =>
      unreadBlurTargets({
        blurFaces,
        blurText,
        blurPlates,
        blurQr,
        blurDocuments,
        detectionFailed: analysisError !== null,
        detectionUnavailable: modelUnavailable,
        ocrFailed: ocrUnread,
        qrFailed,
        plateCount: plateCandidates.length
      }),
    [
      blurFaces,
      blurText,
      blurPlates,
      blurQr,
      blurDocuments,
      analysisError,
      modelUnavailable,
      ocrUnread,
      qrFailed,
      plateCandidates.length
    ]
  );
  /** The open photo is read as far as an export of it needs (see above). */
  const exportReady = fileInfo !== null && !loading && metadataFile === fileInfo && jpegSettled && !redactionPending;

  const walkStartRef = useRef<string | null>(null);
  const walkPageRef = useRef<WalkSnapshot | null>(null);
  const walkWaitersRef = useRef<Array<() => void>>([]);
  // After every render: the page as it now stands, then whoever was waiting for it to change.
  useEffect(() => {
    walkPageRef.current = { displayedId, ready: exportReady, exportCleanFile, unread: unreadTargets, settingsToken };
    walkingRef.current = walking;
    const waiters = walkWaitersRef.current;
    walkWaitersRef.current = [];
    waiters.forEach((check) => check());
  });

  /** Resolves with the page once it passes `test`, or with null when the walk `run` was ended. */
  const waitForPage = useCallback(
    (run: number, test: (page: WalkSnapshot) => boolean) =>
      new Promise<WalkSnapshot | null>((resolve) => {
        const check = () => {
          if (walkRunRef.current !== run) {
            resolve(null);
            return;
          }
          const page = walkPageRef.current;
          if (page && test(page)) resolve(page);
          else walkWaitersRef.current.push(check);
        };
        check();
      }),
    []
  );

  /**
   * Brings back the photo the reader had open before the walk; the sections stay off the page
   * until it is there. «Still displayed» is not enough to skip this: the walk may have asked for
   * the next photo a moment ago, and that open would land after the sections are back — section
   * 02 would then ask about the place of a photo the reader never opened. Opening the reader's
   * photo again supersedes whatever is in flight (`useImageFile` keeps the newest call only).
   */
  const restoreStart = useCallback(
    async (run: number, start: BatchItem | null): Promise<boolean> => {
      // No photo of the reader's to come back to: whatever the walk left displayed goes.
      if (!start) clearFile();
      if (start && (walkPageRef.current?.displayedId !== start.id || lastOpenRef.current !== start.id)) {
        setWalk((current) => (current ? { ...current, name: start.file.name } : current));
        const outcome = await openItem(start);
        if (walkRunRef.current !== run) return false;
        if (outcome.status === 'opened') await waitForPage(run, (page) => page.displayedId === start.id);
        // The reader's photo would not open again and the export's last one is still displayed:
        // the page is left with no photo open rather than with one the reader did not choose.
        else if (outcome.status === 'refused' && walkPageRef.current?.displayedId !== start.id) clearFile();
      }
      return walkRunRef.current === run;
    },
    [openItem, waitForPage, clearFile]
  );

  const runBatchExport = useCallback(async (): Promise<{ token: object; entries: BatchExportEntry[] } | null> => {
    const run = (walkRunRef.current += 1);
    const startId = walkPageRef.current?.displayedId ?? null;
    const start = batchItems.find((item) => item.id === startId) ?? null;
    const order = start ? [start, ...batchItems.filter((item) => item !== start)] : batchItems;
    walkStartRef.current = startId;
    const entries: BatchExportEntry[] = [];
    const entryFor = (item: BatchItem, rest: Partial<BatchExportEntry>): BatchExportEntry => ({
      id: item.id,
      position: batchItems.indexOf(item) + 1,
      sourceName: item.file.name,
      file: null,
      verify: null,
      failure: null,
      unread: [],
      format: null,
      platformCapped: false,
      ...rest
    });

    for (const [index, item] of order.entries()) {
      setWalk({ done: index, total: order.length, name: item.file.name });
      // «Displayed» is not enough for the photo the walk starts from: a thumbnail the reader
      // clicked a moment ago may still be opening, and once it lands this photo never comes back
      // — the walk would wait for it for ever. Opening it again supersedes that open.
      if (walkPageRef.current?.displayedId !== item.id || lastOpenRef.current !== item.id) {
        if (unopened[item.id]) {
          entries.push(entryFor(item, { failure: 'open' }));
          continue;
        }
        const outcome = await openItem(item);
        if (walkRunRef.current !== run || outcome.status === 'superseded') return null;
        if (outcome.status === 'refused') {
          entries.push(entryFor(item, { failure: 'open' }));
          continue;
        }
      }
      const page = await waitForPage(run, (now) => now.displayedId === item.id && now.ready);
      if (!page) return null;
      try {
        const made = await page.exportCleanFile();
        if (walkRunRef.current !== run) return null;
        entries.push(
          entryFor(item, {
            file: made.file,
            // The index is whole only when the pixels of a photo were read, which a walk does for
            // a blur alone: a batch line says the field counts, the same for every file.
            verify: { ...made.verify, leakBefore: null, leakAfter: null },
            unread: page.unread,
            format: made.actualMime !== made.requested ? { requested: made.requested, actual: made.actualMime } : null,
            platformCapped: made.platformCapped
          })
        );
      } catch (err) {
        console.error('batch-export', err);
        if (walkRunRef.current !== run) return null;
        entries.push(entryFor(item, { failure: 'export' }));
      }
    }

    const token = walkPageRef.current?.settingsToken ?? settingsToken;
    setWalk({ done: order.length, total: order.length, name: start?.file.name ?? '' });
    if (!(await restoreStart(run, start))) return null;
    setWalk(null);
    return { token, entries: entries.sort((a, b) => a.position - b.position) };
  }, [batchItems, unopened, openItem, waitForPage, restoreStart, settingsToken]);

  const stopWalk = useCallback(async () => {
    const run = (walkRunRef.current += 1);
    const start = batchItems.find((item) => item.id === walkStartRef.current) ?? null;
    if (!(await restoreStart(run, start))) return;
    setWalk(null);
    setNotice({ type: 'info', message: t('batchWalkStopped') });
  }, [batchItems, restoreStart, t]);

  /** The copies of the batch: the ones already made under these settings, or a walk that makes them. */
  const prepareBatch = useCallback(async (): Promise<BatchExportEntry[] | null> => {
    // A list with no copy in it (every photo failed) is not kept as the answer: the next tap tries again.
    if (batchReady && batchReady.some((entry) => entry.file !== null)) return batchReady;
    setProcessing(true);
    try {
      const made = await runBatchExport();
      if (!made) return null;
      setBatchResult(made);
      return made.entries;
    } finally {
      setProcessing(false);
    }
  }, [batchReady, runBatchExport]);

  const handleBatchDownload = useCallback(async () => {
    setNotice(null);
    const entries = await prepareBatch();
    if (!entries) return;
    const { files, held } = splitHandover(entries);
    if (files.length === 0) {
      setNotice(
        held > 0
          ? { type: 'info', message: t('batchHeldBack', { count: held }) }
          : { type: 'error', message: t('batchNothingReady') }
      );
      return;
    }
    // One file after another, no archive: a ZIP would be a new dependency. A browser may ask
    // before it takes several downloads from one page; the list has a button per file for that.
    // A new upload in the gap ends it: the files not yet handed over belong to a batch that is gone.
    // The buttons stay busy until the last file is handed over, so a second tap cannot start a
    // second queue of the same copies.
    const run = walkRunRef.current;
    setProcessing(true);
    try {
      for (const [index, file] of files.entries()) {
        if (index > 0) await pause(BATCH_DOWNLOAD_GAP_MS);
        if (walkRunRef.current !== run) return;
        triggerDownload(file);
      }
    } finally {
      setProcessing(false);
    }
    const started = t('batchDownloadStarted', { count: files.length });
    setNotice(
      held > 0
        ? { type: 'info', message: `${started} ${t('batchHeldBack', { count: held })}` }
        : { type: 'success', message: started }
    );
  }, [prepareBatch, triggerDownload, t]);

  const handleBatchShare = useCallback(async () => {
    setNotice(null);
    const entries = await prepareBatch();
    if (!entries) return;
    const { files, held } = splitHandover(entries);
    if (files.length === 0) {
      setNotice(
        held > 0
          ? { type: 'info', message: t('batchHeldBack', { count: held }) }
          : { type: 'error', message: t('batchNothingReady') }
      );
      return;
    }
    const heldNote = held > 0 ? ` ${t('batchHeldBack', { count: held })}` : '';
    // All of them in one sheet where the browser takes this very set; the copies stay in the list
    // either way, so a sheet that needs a fresh tap or refuses the set loses nothing.
    const run = walkRunRef.current;
    const outcome = await shareFiles(files);
    if (walkRunRef.current !== run) return; // the batch was replaced while the sheet was open
    switch (outcome) {
      case 'shared':
        setNotice({
          type: held > 0 ? 'info' : 'success',
          message: `${t('batchShareDone', { count: files.length })}${heldNote}`
        });
        break;
      case 'cancelled':
        if (held > 0) setNotice({ type: 'info', message: t('batchHeldBack', { count: held }) });
        break;
      case 'needs-gesture':
        setNotice({ type: 'info', message: `${t('batchShareTapAgain')}${heldNote}` });
        break;
      default:
        setNotice({ type: 'info', message: `${t('batchShareOneByOne')}${heldNote}` });
    }
  }, [prepareBatch, t]);

  const handleEntryDownload = useCallback(
    (entry: BatchExportEntry) => {
      if (entry.file) triggerDownload(entry.file);
    },
    [triggerDownload]
  );

  const handleEntryShare = useCallback(
    async (entry: BatchExportEntry) => {
      const file = entry.file;
      if (!file) return;
      const outcome = await shareFile(file, file.name);
      if (outcome === 'shared') {
        setNotice({ type: 'success', message: t('shareDone') });
      } else if (outcome === 'unsupported' || outcome === 'failed') {
        triggerDownload(file);
        setNotice({ type: 'info', message: t('shareFallbackDownload') });
      }
    },
    [triggerDownload, t]
  );

  const batchAll = isBatch && batchScope === 'all';
  const clearAllStrokes = useCallback(() => setMasksByItem({}), []);
  const cleanupBatch = useMemo(
    () =>
      isBatch
        ? {
            total: batchItems.length,
            scope: batchScope,
            setScope: setBatchScope,
            results: batchReady,
            onDownloadOne: handleEntryDownload,
            onShareOne: handleEntryShare,
            clearAllStrokes
          }
        : undefined,
    [isBatch, batchItems.length, batchScope, batchReady, handleEntryDownload, handleEntryShare, clearAllStrokes]
  );
  const refusedReasons = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(unopened).map(([id, refusal]) => [id, t(FILE_ERROR_KEYS[refusal.code], refusal.params)])
      ),
    [unopened, t]
  );

  // The walk card when a batch export starts, the list of copies when it ends: both appear far
  // from the button that was pressed, so the page brings them into view.
  useEffect(() => {
    if (!walking) return;
    document
      .getElementById('batch-walk')
      ?.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [walking, reducedMotion]);
  const shownResultRef = useRef<object | null>(null);
  useEffect(() => {
    if (!batchResult || walking || shownResultRef.current === batchResult) return;
    const list = document.getElementById('batch-results');
    if (!list) return;
    shownResultRef.current = batchResult;
    list.scrollIntoView({ block: 'center', behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [batchResult, walking, fileInfo, reducedMotion]);

  /**
   * Bytes per pixel measured where they will apply: `SIZE_SAMPLE_GRID`² windows of the picture,
   * drawn straight from the source at the scale the export will use and encoded with the export
   * settings. The cleanup ops are not applied to the windows — a blurred face costs a little
   * less, the anti-search noise a little more, both far below the error this replaces
   * (see `utils/sizeEstimate.ts`). Returns null when it cannot sample; the caller falls back.
   */
  const sampledExportSize = useCallback(
    async (
      finalWidth: number,
      finalHeight: number,
      exportScale: number,
      mime: string,
      quality: number | undefined
    ): Promise<number | null> => {
      if (!fileInfo || exportScale <= 0) return null;
      const side = Math.min(SIZE_SAMPLE_SIDE, finalWidth, finalHeight);
      if (side < 64) return null;
      const sourceSide = Math.min(fileInfo.width, fileInfo.height, Math.max(1, Math.round(side / exportScale)));
      const image = await getSourceImage(fileInfo);
      const canvas = document.createElement('canvas');
      canvas.width = side;
      canvas.height = side;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      const windows = sampleWindows(fileInfo.width, fileInfo.height, sourceSide, SIZE_SAMPLE_GRID);
      let bytes = 0;
      for (const { sx, sy } of windows) {
        ctx.drawImage(image, sx, sy, sourceSide, sourceSide, 0, 0, side, side);
        const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality));
        if (!blob) return null;
        bytes += blob.size;
      }
      return extrapolateSize(bytes, windows.length * side * side, finalWidth * finalHeight);
    },
    [fileInfo, getSourceImage]
  );

  useEffect(() => {
    // During a batch export section 03 is not on the page: no preview is drawn for the photos it walks through.
    if (!fileInfo || walking) {
      setPreviewLoading(false);
      return;
    }
    let cancelled = false;
    setPreviewLoading(true);
    // A new preview means the settings changed; the last verification no longer describes them.
    setVerifyResult(null);
    const { mime } = resolveExportMime(outputFormat, fileInfo.mimeType);
    const quality = mime === 'image/png' ? undefined : qualityForMode(qualityMode, sourceQuality);

    const fail = (err: unknown) => {
      console.error('cleanup-preview', err);
      if (cancelled) return;
      replacePreviewUrl(null);
      setEstimatedSize(null);
      setPreviewDimensions(null);
      setPreviewLoading(false);
      setNotice({ type: 'error', message: tRef.current('cleanupPreviewFailed') });
    };

    const debounceTimer = setTimeout(() => {
      createProcessedCanvas({ maxDimension: PREVIEW_MAX_DIMENSION })
        .then((result) => {
          if (!result || cancelled) {
            return;
          }
          const { canvas, scale, exportScale } = result;
          // Encode with the export mime so the size estimate tracks the real output.
          canvas.toBlob(
            (blob) => {
              if (cancelled) return;
              if (!blob) {
                fail(new Error('preview-encode'));
                return;
              }
              const ratio = exportScale / scale;
              const finalWidth = Math.max(1, Math.round(canvas.width * ratio));
              const finalHeight = Math.max(1, Math.round(canvas.height * ratio));
              replacePreviewUrl(URL.createObjectURL(blob));
              if (losslessExport) {
                // «Только метаданные» keeps the original bytes: the export is the source's own size
                // whatever the platform cap says, and its byte count is the stripped container's,
                // not the re-encode's. The summary used to promise a downscale that never happened.
                // The copy is made here as the export makes it, check included: its size is the
                // number in the summary, and a file that cannot leave this way is named, which
                // turns `losslessExport` off and draws this preview again as a re-encode.
                setPreviewDimensions({ width: fileInfo.width, height: fileInfo.height });
                setPlatformCapped(false);
                setPreviewLoading(false);
                losslessCopy(fileInfo.originalFile ?? fileInfo.file)
                  .then((copy) => {
                    if (cancelled) return;
                    if (copy) setEstimatedSize(copy.size);
                    else setLosslessRefused(fileInfo);
                  })
                  .catch((err: unknown) => {
                    console.warn('lossless-size', err);
                    if (!cancelled) setLosslessRefused(fileInfo);
                  });
                return;
              }
              setPreviewDimensions({ width: finalWidth, height: finalHeight });
              setPlatformCapped(result.platformCapped);
              setPreviewLoading(false);
              if (ratio <= 1.001) {
                // The preview is the export: its own size is the answer, nothing to extrapolate.
                setEstimatedSize(blob.size);
                return;
              }
              const areaFallback = Math.round(blob.size * ratio * ratio);
              // Put the rough figure up at once. The four sample windows take a moment to encode,
              // and until they answered the row kept showing the number from the previous quality.
              setEstimatedSize(areaFallback);
              sampledExportSize(finalWidth, finalHeight, exportScale, mime, quality)
                .then((size) => {
                  if (!cancelled) setEstimatedSize(size ?? areaFallback);
                })
                .catch((err: unknown) => {
                  console.warn('size-estimate', err);
                  if (!cancelled) setEstimatedSize(areaFallback);
                });
            },
            mime,
            quality
          );
        })
        .catch(fail);
    }, 300);

    return () => {
      cancelled = true;
      clearTimeout(debounceTimer);
    };
  }, [
    fileInfo,
    createProcessedCanvas,
    qualityMode,
    sourceQuality,
    outputFormat,
    losslessExport,
    replacePreviewUrl,
    sampledExportSize,
    walking
  ]);

  const handleManualMaskAdd = useCallback(
    (mask: Omit<ManualMask, 'id'>) => {
      setMasksByItem((current) => {
        const id = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        return { ...current, [maskKey]: [...(current[maskKey] ?? NO_MASKS), { id, ...mask }] };
      });
    },
    [maskKey]
  );

  const handleManualMaskRemove = useCallback(
    (id: string) => {
      setMasksByItem((current) => ({
        ...current,
        [maskKey]: (current[maskKey] ?? NO_MASKS).filter((mask) => mask.id !== id)
      }));
    },
    [maskKey]
  );

  // Section 01 on a screen capture: the detector's «laptop» there is the screen, not a thing in
  // the frame. The level comes from the profile, which is built from the file's tags and pixels
  // and is usually ready before the recognition model has loaded.
  const screenshotLevel = proData?.screenshot.level;
  const sceneDetections = useMemo(
    () => withoutTheScreenItself(detections, screenshotLevel === 'likely' || screenshotLevel === 'certain'),
    [detections, screenshotLevel]
  );
  const sceneDescription = useMemo(() => {
    if (analysisLoading) return t('sceneDescriptionLoading');
    // An unavailable model must never read as "nothing found".
    if (analysisError) return t(DETECTION_ERROR_KEYS[analysisError]);
    if (!fileInfo || sceneDetections.length === 0) return t('sceneDescriptionEmpty');
    return generateSceneNarrative({
      detections: sceneDetections,
      imageWidth: fileInfo.width,
      imageHeight: fileInfo.height,
      lang
    });
  }, [analysisLoading, analysisError, fileInfo, sceneDetections, lang, t]);

  return (
    <>
      <a href="#main" className="skip-link">
        {t('skipToContent')}
      </a>
      <div className="v4-root">
        <SiteHeader />
        <main id="main" className="fy-main">
          <section className="fy-hero" aria-labelledby="hero-title">
            <InfoBlock scenariosActive={!fileInfo} />
            <UploadZone
              loading={loading && !walking}
              onFiles={handleFiles}
              error={fileError && !isBatch ? t(FILE_ERROR_KEYS[fileError.code], fileError.params) : undefined}
              warning={fileWarning ? t(FILE_WARNING_KEYS[fileWarning]) : undefined}
            />
          </section>

          {isBatch ? (
            <ErrorBoundary variant="inline" resetKey={batchItems} labels={inlineErrorLabels}>
              <BatchStrip
                items={batchItems}
                facts={batchFacts}
                thumbs={batchThumbs}
                openId={displayedId}
                openingId={loading ? wantedId : null}
                refused={refusedReasons}
                disabled={walking || processing}
                onOpen={handleOpenItem}
              />
            </ErrorBoundary>
          ) : null}

          {walk ? (
            <section className="fy-card fy-batch-walk" id="batch-walk" aria-labelledby="batch-walk-title">
              <h2 className="v4-h3" id="batch-walk-title">
                {t('batchWalkTitle')}
              </h2>
              <p className="fy-notice" role="status" data-smoke="batch-walk">
                {t('batchWalkProgress', { done: walk.done, total: walk.total, name: walk.name })}
              </p>
              <p className="fy-hint">{t('batchWalkHint')}</p>
              <div className="fy-toolbar-actions">
                <button type="button" className="v4-btn v4-btn--sm" onClick={() => void stopWalk()}>
                  {t('batchWalkStop')}
                </button>
              </div>
            </section>
          ) : null}

          {fileInfo && !walking ? (
            <ErrorBoundary variant="inline" resetKey={fileInfo} labels={inlineErrorLabels}>
              <SceneBlock
                fileInfo={fileInfo}
                detections={sceneDetections}
                sceneDescription={sceneDescription}
                focalLength35mm={metadata?.focalLength35mm}
                detectionProgress={
                  analysisLoading && detectionStatus
                    ? { label: t(DETECTION_STAGE_KEYS[detectionStatus.stage]), value: detectionStatus.progress }
                    : null
                }
              />
            </ErrorBoundary>
          ) : null}

          {fileInfo && !walking ? (
            <ErrorBoundary variant="inline" resetKey={fileInfo} labels={inlineErrorLabels}>
              <StoryBlock
                fileInfo={fileInfo}
                metadata={metadata}
                profile={digitalProfile}
                proData={proData}
                profileFailed={profileFailed}
                detections={detections}
                ocrResult={ocrResult}
                ocrLoading={ocrLoading}
                pixelsPending={pixelsPending}
                ocrError={ocrError ? t(OCR_ERROR_KEYS[ocrError]) : null}
                ocrProgressLabel={ocrProgress ? t(OCR_STAGE_KEYS[ocrProgress.stage]) : null}
                credentials={credentials}
                qrCodes={qrCodes}
                pii={piiFindings}
              />
            </ErrorBoundary>
          ) : null}

          {isBatch ? (
            <ErrorBoundary variant="inline" resetKey={batchItems} labels={inlineErrorLabels}>
              <BatchCommonBlock items={batchItems} facts={batchFacts} />
            </ErrorBoundary>
          ) : null}

          {fileInfo && !walking ? (
            <ErrorBoundary variant="inline" resetKey={fileInfo} labels={inlineErrorLabels}>
              <CleanupDownloadBlock
                batch={cleanupBatch}
                fileInfo={fileInfo}
                prnuCleanup={prnuCleanup}
                screenLike={screenLike}
                blurFaces={blurFaces}
                blurStrength={blurStrength}
                qualityMode={qualityMode}
                renameFile={renameFile}
                manualMaskMode={manualMaskMode}
                manualMasks={manualMasks}
                antiSearchEnabled={antiSearchEnabled}
                previewDimensions={previewDimensions}
                setPrnuCleanup={setPrnuCleanup}
                setBlurFaces={setBlurFaces}
                setBlurStrength={setBlurStrength}
                setQualityMode={setQualityChoice}
                setRenameFile={setRenameFile}
                setManualMaskMode={setManualMaskMode}
                onManualMaskAdd={handleManualMaskAdd}
                onManualMaskRemove={handleManualMaskRemove}
                setAntiSearchEnabled={setAntiSearchEnabled}
                antiSearchLevel={antiSearchLevel}
                setAntiSearchLevel={setAntiSearchLevel}
                watermarkEnabled={watermarkEnabled}
                setWatermarkEnabled={setWatermarkEnabled}
                watermarkText={watermarkText}
                setWatermarkText={setWatermarkText}
                blurText={blurText}
                setBlurText={setBlurText}
                mirrorEnabled={mirrorEnabled}
                setMirrorEnabled={setMirrorEnabled}
                downscaleMax={downscaleMax}
                setDownscaleMax={setDownscaleMax}
                outputFormat={outputFormat}
                setOutputFormat={setOutputFormat}
                ocrRegionCount={ocrResult?.regions.length ?? 0}
                plateCount={plateCandidates.length}
                blurPlates={blurPlates}
                setBlurPlates={setBlurPlates}
                qrCount={qrCodes.length}
                blurQr={blurQr}
                setBlurQr={setBlurQr}
                documentCount={documentBoxes.length}
                blurDocuments={blurDocuments}
                setBlurDocuments={setBlurDocuments}
                shareSupported={shareSupported}
                shareReady={!batchAll && shareReady !== null}
                onShare={batchAll ? handleBatchShare : handleShare}
                onClean={batchAll ? handleBatchDownload : handleDownload}
                processing={processing}
                redactionPending={redactionPending}
                previewDataUrl={previewDataUrl}
                previewLoading={previewLoading}
                estimatedSize={estimatedSize}
                blurTargetCount={blurTargetCount}
                ocrPending={ocrLoading}
                qrPending={qrLoading}
                losslessExport={losslessExport}
                sourceQuality={sourceQuality}
                leakBefore={leakBefore}
                leakAfter={leakAfter}
                antiSearchDistance={antiSearchDistance}
                originalPreviewUrl={fileInfo.thumbnailUrl ?? null}
                platformCapped={platformCapped}
                platformCapMegapixels={MAX_EXPORT_MEGAPIXELS}
                verifyResult={verifyResult}
                detectionUnavailable={modelUnavailable}
                detectionFailed={analysisError !== null}
                ocrFailed={ocrUnread}
                qrFailed={qrFailed}
              />
            </ErrorBoundary>
          ) : null}
          {notice ? (
            <p
              className={`fy-status ${notice.type === 'success' ? 'fy-notice--positive' : notice.type === 'error' ? 'fy-notice--negative' : ''}`}
              role="status"
            >
              {notice.message}
            </p>
          ) : null}
          <SiteContent />
          <VerifyBlock />
        </main>
        <SiteFooter />
      </div>
    </>
  );
};

export default App;
