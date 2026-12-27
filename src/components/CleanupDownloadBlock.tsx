import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BasicFileInfo } from '../types/metadata';
import type {
  BatchExportEntry,
  BatchScope,
  CleanupPreviewDimensions,
  ManualMask,
  OutputFormat,
  QualityMode,
  VerifyResult
} from '../types/cleanup';
import { useI18n, useT } from '../i18n';
import { extensionForMime, formatBytesPrecise } from '../utils/format';
import { buildCleanupSummary } from '../utils/cleanupSummary';
import { ANTI_SEARCH_AVAILABLE, antiSearchTargetBits, canvasBlurMode } from '../utils/cleanup';
import { isHandoverReady } from '../utils/batchCommon';
import { hideTargetList, uncapitalizeWord, unreadBlurTargets } from '../utils/hideTargets';
import { describeVerify } from '../utils/verifyMessage';
import { BatchResults } from './BatchResults';
import { SectionHead } from './SectionHead';

/** Section 03 of a batch: what the export buttons cover and, once copies are made, the line of each. */
export interface CleanupBatch {
  /** Photos in the batch. */
  total: number;
  scope: BatchScope;
  setScope: (scope: BatchScope) => void;
  /** The copies made under the current settings; null before an export and after any setting changes. */
  results: BatchExportEntry[] | null;
  onDownloadOne: (entry: BatchExportEntry) => void;
  onShareOne: (entry: BatchExportEntry) => void;
  /** Removes the brush strokes of every photo of the batch, not only of the open one. */
  clearAllStrokes: () => void;
}

interface CleanupDownloadBlockProps {
  fileInfo: BasicFileInfo | null;
  /** Present when several photos were uploaded; one photo has no batch and the section is as it was. */
  batch?: CleanupBatch;
  /** Sensor-noise (PRNU) softening. Metadata is always stripped by the canvas re-encode. */
  prnuCleanup: boolean;
  /** A screenshot or a PNG: no sensor trace to weaken, so «Применить всё» leaves that pass off. */
  screenLike: boolean;
  blurFaces: boolean;
  blurStrength: number;
  qualityMode: QualityMode;
  renameFile: boolean;
  manualMaskMode: boolean;
  manualMasks: ManualMask[];
  antiSearchEnabled: boolean;
  antiSearchLevel: number;
  watermarkEnabled: boolean;
  previewDimensions: CleanupPreviewDimensions | null;
  setPrnuCleanup: (value: boolean) => void;
  setBlurFaces: (value: boolean) => void;
  setBlurStrength: (value: number) => void;
  setQualityMode: (mode: QualityMode) => void;
  setRenameFile: (value: boolean) => void;
  setManualMaskMode: (value: boolean) => void;
  onManualMaskAdd: (mask: Omit<ManualMask, 'id'>) => void;
  onManualMaskRemove: (id: string) => void;
  setAntiSearchEnabled: (value: boolean) => void;
  setAntiSearchLevel: (value: number) => void;
  setWatermarkEnabled: (value: boolean) => void;
  watermarkText: string;
  setWatermarkText: (value: string) => void;
  blurText: boolean;
  setBlurText: (value: boolean) => void;
  mirrorEnabled: boolean;
  setMirrorEnabled: (value: boolean) => void;
  downscaleMax: number;
  setDownscaleMax: (value: number) => void;
  outputFormat: OutputFormat;
  setOutputFormat: (value: OutputFormat) => void;
  ocrRegionCount: number;
  /** Licence-plate candidates found via OCR (+ vehicle boxes); the toggle shows the count. */
  plateCount: number;
  blurPlates: boolean;
  setBlurPlates: (value: boolean) => void;
  /** Decoded QR codes; the toggle blurs their boxes. */
  qrCount: number;
  blurQr: boolean;
  setBlurQr: (value: boolean) => void;
  /** OCR boxes a card number, passport line, phone or e-mail was read from; the toggle blurs them. */
  documentCount: number;
  blurDocuments: boolean;
  setBlurDocuments: (value: boolean) => void;
  /** Web Share API with files is available here; shows the share button. */
  shareSupported: boolean;
  /** A cleaned file is prepared and waits for one more tap (the activation window closed). */
  shareReady: boolean;
  onShare: () => Promise<void>;
  onClean: () => Promise<void>;
  processing: boolean;
  /** A blur is switched on while the pixels are still being read: an export now would leave without it. */
  redactionPending: boolean;
  previewDataUrl: string | null;
  previewLoading: boolean;
  /** Approximate output size, extrapolated from the preview encode. */
  estimatedSize: number | null;
  /** Number of regions "hide faces" will blur: detected faces plus head-area fallbacks for people without a face. */
  blurTargetCount: number;
  originalPreviewUrl: string | null;
  /** True when the platform canvas limit reduced the export below the chosen resolution. */
  platformCapped?: boolean;
  platformCapMegapixels?: number;
  /** Post-export re-parse of the downloaded file. */
  verifyResult?: VerifyResult | null;
  /** True when the person detector could not run on this device; disables the people toggle. */
  detectionUnavailable?: boolean;
  /**
   * A pass ended in an error rather than an answer: its rows say «прочитать не удалось», never
   * «не обнаружено», and a blur chosen for them is named next to the export buttons.
   */
  detectionFailed?: boolean;
  ocrFailed?: boolean;
  qrFailed?: boolean;
  /** OCR still running: the text row says so instead of «не обнаружено». */
  ocrPending?: boolean;
  /** QR decoding still running: the QR row says so instead of «не обнаружено». */
  qrPending?: boolean;
  /** Hash distance the anti-search transform reached on the last preview. */
  antiSearchDistance?: number | null;
  /** The export keeps the original picture bytes (JPEG/PNG source, nothing touches the pixels). */
  losslessExport?: boolean;
  /** The quality the source JPEG was written with (exact for libjpeg tables, estimated otherwise); null when unknown. */
  sourceQuality?: number | null;
  /** The leak index of the uploaded file and the one predicted for the copy from the current settings. */
  leakBefore?: number | null;
  leakAfter?: number | null;
}

const BRUSH_RADIUS = 18;
const MIN_POINT_DISTANCE = 4;

const QUALITY_PERCENT: Record<Exclude<QualityMode, 'match'>, number> = {
  low: Math.round(0.82 * 100),
  medium: Math.round(0.9 * 100),
  original: Math.round(0.98 * 100)
};

/** The percentage shown for a mode; «match» is the source's own quality, clamped as the encoder clamps it. */
function qualityPercentOf(mode: QualityMode, sourceQuality: number | null): number {
  if (mode === 'match')
    return sourceQuality != null ? Math.min(95, Math.max(50, Math.round(sourceQuality))) : QUALITY_PERCENT.medium;
  return QUALITY_PERCENT[mode];
}

/** Design-system colour token as rgba() for canvas strokes; falls back to the light-theme value. */
function tokenRgba(name: string, alpha: number, fallback: string): string {
  if (typeof document === 'undefined') return fallback;
  const raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const match = /^#([0-9a-f]{6})$/i.exec(raw);
  if (!match) return fallback;
  const n = Number.parseInt(match[1], 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

const CleanupDownloadBlockInner: React.FC<CleanupDownloadBlockProps> = ({
  fileInfo,
  batch,
  prnuCleanup,
  screenLike,
  blurFaces,
  blurStrength,
  qualityMode,
  renameFile,
  manualMaskMode,
  manualMasks,
  antiSearchEnabled,
  antiSearchLevel,
  watermarkEnabled,
  previewDimensions,
  setPrnuCleanup,
  setBlurFaces,
  setBlurStrength,
  setQualityMode,
  setRenameFile,
  setManualMaskMode,
  onManualMaskAdd,
  onManualMaskRemove,
  setAntiSearchEnabled,
  setAntiSearchLevel,
  setWatermarkEnabled,
  watermarkText,
  setWatermarkText,
  blurText,
  setBlurText,
  mirrorEnabled,
  setMirrorEnabled,
  downscaleMax,
  setDownscaleMax,
  outputFormat,
  setOutputFormat,
  ocrRegionCount,
  onClean,
  processing,
  redactionPending,
  previewDataUrl,
  previewLoading,
  estimatedSize,
  blurTargetCount,
  originalPreviewUrl,
  platformCapped = false,
  platformCapMegapixels,
  verifyResult = null,
  ocrPending = false,
  qrPending = false,
  antiSearchDistance = null,
  losslessExport = false,
  sourceQuality = null,
  leakBefore = null,
  leakAfter = null,
  plateCount = 0,
  blurPlates = false,
  qrCount = 0,
  blurQr = false,
  setBlurQr,
  documentCount = 0,
  blurDocuments = false,
  setBlurDocuments,
  setBlurPlates = () => {},
  shareSupported = false,
  shareReady = false,
  onShare = async () => {},
  detectionUnavailable = false,
  detectionFailed = false,
  ocrFailed = false,
  qrFailed = false
}) => {
  const t = useT();
  const { lang } = useI18n();
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [draftStroke, setDraftStroke] = useState<ManualMask | null>(null);
  /** The pointer whose capture we hold, so a stray release never throws. */
  const capturedPointerRef = useRef<number | null>(null);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [overlayRedrawKey, setOverlayRedrawKey] = useState(0);
  const blurMode = useMemo(() => canvasBlurMode(), []);

  /**
   * The targets with nothing found, grouped by what the page can say about them: five rows of
   * «не обнаружено» under one another were noise, one line per state is the same information.
   */
  const emptyTargetLines = useMemo(() => {
    const rows: Array<{ label: string; state: string }> = [];
    // A pass that ended in an error found nothing because it looked at nothing.
    const fromText = ocrPending ? t('hideScanning') : ocrFailed ? t('hideFailed') : t('hideNone');
    if (!(blurTargetCount > 0 && !detectionUnavailable)) {
      rows.push({
        label: t('hideFacesLabel'),
        state: detectionUnavailable ? t('hideUnavailable') : detectionFailed ? t('hideFailed') : t('hideNone')
      });
    }
    if (ocrRegionCount === 0) rows.push({ label: t('hideTextLabel'), state: fromText });
    // A plate is a text token, or a vehicle with text on it: either pass failing leaves it unread.
    if (plateCount === 0) {
      rows.push({ label: t('hidePlatesLabel'), state: ocrFailed || detectionFailed ? t('hideFailed') : t('hideNone') });
    }
    if (qrCount === 0) {
      rows.push({
        label: t('hideQrLabel'),
        state: qrPending ? t('hideScanning') : qrFailed ? t('hideFailed') : t('hideNone')
      });
    }
    if (documentCount === 0) rows.push({ label: t('hideDocumentsLabel'), state: fromText });
    const byState = new Map<string, string[]>();
    for (const row of rows) {
      byState.set(row.state, [...(byState.get(row.state) ?? []), row.label]);
    }
    return Array.from(byState.entries()).map(([state, labels]) => ({
      state,
      // Only the first label keeps its capital; «QR-коды» keeps its own, an acronym is not a word.
      labels: labels.map((label, index) => (index === 0 ? label : uncapitalizeWord(label))).join(', ')
    }));
  }, [
    blurTargetCount,
    detectionUnavailable,
    detectionFailed,
    ocrRegionCount,
    ocrPending,
    ocrFailed,
    plateCount,
    qrCount,
    qrPending,
    qrFailed,
    documentCount,
    t
  ]);

  /**
   * The blurs that are switched on over a pass that failed, by name. The copy can still be taken —
   * its metadata go, what was found is blurred, the brush works — but the reading behind these is
   * not whole, and «nothing found» or a count alone would hide that.
   */
  const unreadBlurs = useMemo(
    () =>
      hideTargetList(
        unreadBlurTargets({
          blurFaces,
          blurText,
          blurPlates,
          blurQr,
          blurDocuments,
          detectionFailed,
          detectionUnavailable,
          ocrFailed,
          qrFailed,
          plateCount
        }),
        t
      ),
    [
      blurFaces,
      blurText,
      blurPlates,
      blurQr,
      blurDocuments,
      detectionFailed,
      detectionUnavailable,
      ocrFailed,
      qrFailed,
      plateCount,
      t
    ]
  );

  /** The copy is written as PNG (asked for, or the source is PNG): no quality knob applies. */
  const outputLossless =
    outputFormat === 'png' ||
    (outputFormat === 'original' && (fileInfo?.originalMimeType ?? fileInfo?.mimeType) === 'image/png');

  const estimatedLabel = useMemo(() => {
    if (estimatedSize != null) {
      return formatBytesPrecise(estimatedSize);
    }
    if (fileInfo) {
      return formatBytesPrecise(fileInfo.originalSizeBytes ?? fileInfo.sizeBytes);
    }
    return t('emptyValue');
  }, [estimatedSize, fileInfo, t]);

  const finalDimensions = useMemo(() => {
    if (previewDimensions) {
      return previewDimensions;
    }
    if (fileInfo) {
      return { width: fileInfo.width, height: fileInfo.height };
    }
    return null;
  }, [previewDimensions, fileInfo]);

  const resolutionSummary = useMemo(() => {
    if (!fileInfo || !finalDimensions) {
      return t('emptyValue');
    }
    // The size of the photo itself: a large HEIC is opened already scaled to what the device can write.
    const width = fileInfo.originalWidth ?? fileInfo.width;
    const height = fileInfo.originalHeight ?? fileInfo.height;
    const before = `${width}×${height}`;
    const after = `${finalDimensions.width}×${finalDimensions.height}`;
    if (width === finalDimensions.width && height === finalDimensions.height) {
      return t('privacyDiffResolutionSame', { value: before });
    }
    return t('privacyDiffResolutionChanged', { before, after });
  }, [fileInfo, finalDimensions, t]);

  const blurSummary = useMemo(() => {
    const parts: string[] = [];
    if (blurFaces && blurTargetCount > 0) parts.push(t('privacyDiffBlurFaces', { count: blurTargetCount }));
    else if (blurFaces) parts.push(t('privacyDiffBlurFacesNoDetections'));
    if (blurPlates && plateCount > 0) parts.push(t('privacyDiffBlurPlates', { count: plateCount }));
    if (blurQr && qrCount > 0) parts.push(t('privacyDiffBlurQr', { count: qrCount }));
    if (blurDocuments && documentCount > 0) parts.push(t('privacyDiffBlurDocuments', { count: documentCount }));
    if (manualMasks.length > 0) parts.push(t('privacyDiffBlurManual', { count: manualMasks.length }));
    return parts.length > 0 ? parts.join(' ') : t('privacyDiffBlurNone');
  }, [
    blurFaces,
    blurPlates,
    plateCount,
    blurQr,
    qrCount,
    blurDocuments,
    documentCount,
    manualMasks.length,
    blurTargetCount,
    t
  ]);

  const renameSummary = useMemo(() => {
    if (!fileInfo) return t('privacyDiffRenameOff', { name: t('emptyValue') });
    const extension = extensionForMime(fileInfo.mimeType);
    const baseName = (fileInfo.originalName ?? fileInfo.file.name).replace(/\.[^/.]+$/, '');
    if (renameFile) {
      return t('privacyDiffRenameOn', { name: `photo-xxxxxx.${extension}` });
    }
    return t('privacyDiffRenameOff', { name: `${baseName}.${extension}` });
  }, [fileInfo, renameFile, t]);

  const blurActive =
    (blurFaces && blurTargetCount > 0) ||
    (blurText && ocrRegionCount > 0) ||
    (blurPlates && plateCount > 0) ||
    (blurQr && qrCount > 0) ||
    (blurDocuments && documentCount > 0) ||
    manualMasks.length > 0;

  const summaryItems = useMemo(
    () =>
      buildCleanupSummary({
        prnuCleanup,
        resolutionSummary,
        blurSummary,
        blurActive,
        blurMode,
        platformCapped,
        platformCapMegapixels,
        antiSearchEnabled,
        antiSearchLevel,
        antiSearchTargetBits: antiSearchTargetBits(antiSearchLevel),
        antiSearchDistance,
        antiSearchAvailable: ANTI_SEARCH_AVAILABLE,
        losslessContainer: losslessExport,
        losslessFormat: outputLossless,
        leakBefore,
        leakAfter,
        renameSummary,
        watermarkEnabled,
        qualityMode,
        qualityPercent: qualityPercentOf(qualityMode, sourceQuality),
        t
      }),
    [
      antiSearchEnabled,
      antiSearchLevel,
      antiSearchDistance,
      losslessExport,
      outputLossless,
      leakBefore,
      leakAfter,
      blurActive,
      blurMode,
      blurSummary,
      platformCapMegapixels,
      platformCapped,
      prnuCleanup,
      qualityMode,
      sourceQuality,
      renameSummary,
      resolutionSummary,
      t,
      watermarkEnabled
    ]
  );

  /**
   * «Только метаданные»: no pixel operation, no resize, the original format. With a JPEG or PNG
   * source the app then keeps the picture bytes as they are and only rewrites the container
   * (see `exportCleanFile`); other sources are re-encoded once at the highest quality.
   */
  const handleMetadataOnly = useCallback(() => {
    setPrnuCleanup(false);
    setBlurFaces(false);
    setBlurText(false);
    setBlurPlates(false);
    setBlurQr(false);
    setBlurDocuments(false);
    setManualMaskMode(false);
    // «No pixel operation» is said for whatever the buttons cover: with «Все снимки» a stroke left
    // on another photo would make its copy a re-encoded, blurred one under a preset that says otherwise.
    if (batch && batch.scope === 'all') batch.clearAllStrokes();
    else manualMasks.forEach((mask) => onManualMaskRemove(mask.id));
    setAntiSearchEnabled(false);
    setWatermarkEnabled(false);
    setMirrorEnabled(false);
    setDownscaleMax(0);
    setQualityMode('original');
    setOutputFormat('original');
  }, [
    batch,
    manualMasks,
    onManualMaskRemove,
    setAntiSearchEnabled,
    setBlurFaces,
    setBlurDocuments,
    setBlurPlates,
    setBlurQr,
    setBlurText,
    setDownscaleMax,
    setManualMaskMode,
    setMirrorEnabled,
    setOutputFormat,
    setPrnuCleanup,
    setQualityMode,
    setWatermarkEnabled
  ]);

  const handleApplyAll = useCallback(() => {
    // A screenshot or a PNG has no sensor noise to weaken: the pass would only add noise to interface pixels.
    setPrnuCleanup(!screenLike);
    setRenameFile(true);
    // The flags are set regardless of what has been found so far: detection, OCR and QR
    // decoding may still be running, and a row with nothing found renders without a toggle.
    if (!detectionUnavailable) setBlurFaces(true);
    setBlurText(true);
    setBlurPlates(true);
    setBlurQr(true);
    setBlurDocuments(true);
    setManualMaskMode(true);
    // Only while the card is shown: a pass the reader cannot see or switch off is not applied for them.
    if (ANTI_SEARCH_AVAILABLE) {
      setAntiSearchEnabled(true);
      setAntiSearchLevel(3);
    }
    // The watermark is the reader's mark on a picture they post, not a privacy measure: someone
    // who presses «apply everything» is asking to be protected, not signed. It stays a manual switch.
    setWatermarkEnabled(false);
    setMirrorEnabled(false); // mirror is destructive, not in "apply all"
    // No downscale either (owner's decision, 2026-09-24): «apply everything» is about hiding
    // what the picture gives away, and a smaller picture hides nothing that the blur and the
    // metadata strip do not. The resolution preset stays manual.
    setDownscaleMax(0);
  }, [
    detectionUnavailable,
    screenLike,
    setAntiSearchEnabled,
    setAntiSearchLevel,
    setBlurDocuments,
    setBlurFaces,
    setBlurPlates,
    setBlurQr,
    setBlurText,
    setDownscaleMax,
    setManualMaskMode,
    setMirrorEnabled,
    setPrnuCleanup,
    setRenameFile,
    setWatermarkEnabled
  ]);

  const toImagePoint = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!fileInfo || !overlayRef.current) return null;
      const rect = overlayRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const x = ((event.clientX - rect.left) / rect.width) * fileInfo.width;
      const y = ((event.clientY - rect.top) / rect.height) * fileInfo.height;
      return { x, y };
    },
    [fileInfo]
  );

  const mapStrokeToOverlay = useCallback(
    (mask: ManualMask) => {
      if (!fileInfo || !overlayRef.current) return null;
      const rect = overlayRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;
      const scaleX = rect.width / fileInfo.width;
      const scaleY = rect.height / fileInfo.height;
      return {
        points: mask.points.map((pt) => ({ x: pt.x * scaleX, y: pt.y * scaleY })),
        radius: mask.radius * ((scaleX + scaleY) / 2)
      };
    },
    [fileInfo]
  );

  const getBrushRadius = useCallback(() => {
    if (!fileInfo) return BRUSH_RADIUS;
    const base = Math.min(fileInfo.width, fileInfo.height) * 0.012;
    return Math.max(12, base);
  }, [fileInfo]);

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!manualMaskMode || !fileInfo || !overlayRef.current) {
        return;
      }
      const imagePoint = toImagePoint(event);
      if (!imagePoint) return;
      /*
       * Capture keeps the stroke alive while the finger wanders off the picture. Safari has
       * been known to refuse it, and a refusal must not cost the stroke — the `pointerup`
       * listener on the window below closes the gesture either way.
       */
      try {
        overlayRef.current.setPointerCapture(event.pointerId);
      } catch (error) {
        console.warn('pointer-capture', error);
      }
      capturedPointerRef.current = event.pointerId;
      setDraftStroke({ id: 'draft', points: [imagePoint], radius: getBrushRadius() });
      lastPointRef.current = imagePoint;
      event.preventDefault();
    },
    [fileInfo, getBrushRadius, manualMaskMode, toImagePoint]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      if (!manualMaskMode || !draftStroke) {
        return;
      }
      const nextPoint = toImagePoint(event);
      if (!nextPoint) return;
      const lastPoint = lastPointRef.current ?? draftStroke.points[draftStroke.points.length - 1];
      const dx = nextPoint.x - lastPoint.x;
      const dy = nextPoint.y - lastPoint.y;
      if (Math.hypot(dx, dy) < MIN_POINT_DISTANCE) {
        return;
      }
      lastPointRef.current = nextPoint;
      setDraftStroke((prev) => (prev ? { ...prev, points: [...prev.points, nextPoint] } : prev));
      event.preventDefault();
    },
    [draftStroke, manualMaskMode, toImagePoint]
  );

  const finalizeMask = useCallback(() => {
    // One point is a dab, not a discard: a finger that presses and lifts sends no pointermove
    // at all, so the old «fewer than two points» rule threw the whole gesture away.
    if (!draftStroke || draftStroke.points.length === 0) {
      setDraftStroke(null);
      lastPointRef.current = null;
      return;
    }
    onManualMaskAdd(draftStroke);
    setDraftStroke(null);
    lastPointRef.current = null;
  }, [draftStroke, onManualMaskAdd]);

  const releaseCapture = useCallback((pointerId: number | null) => {
    const overlay = overlayRef.current;
    if (!overlay || pointerId == null) return;
    try {
      if (overlay.hasPointerCapture(pointerId)) overlay.releasePointerCapture(pointerId);
    } catch (error) {
      console.warn('pointer-release', error);
    }
    capturedPointerRef.current = null;
  }, []);

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      releaseCapture(event.pointerId);
      finalizeMask();
      event.preventDefault();
    },
    [finalizeMask, releaseCapture]
  );

  /*
   * `pointercancel` — the system took the gesture (a scroll, a call, a second finger). What was
   * drawn up to that moment is kept rather than thrown away: losing a stroke the user watched
   * appear is worse than committing a shorter one they can delete.
   *
   * `pointerleave` is deliberately NOT wired to this. While a pointer is captured the browser
   * still emits leave/out — in Chromium it arrives right after `pointerup`, harmlessly, but it
   * is the browser talking, not the finger, and finalising on it is what turns a stroke into a
   * lone dot. The gesture ends on up or cancel, nothing else.
   */
  const handlePointerCancel = useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      releaseCapture(event.pointerId);
      finalizeMask();
    },
    [finalizeMask, releaseCapture]
  );

  /*
   * The safety net. If `setPointerCapture` was refused, or the browser retargeted the gesture,
   * the closing `pointerup` never reaches the overlay and the stroke would hang half-drawn
   * until the next tap. Listening on the window while a stroke is open closes it wherever the
   * finger lifts.
   */
  useEffect(() => {
    if (!draftStroke) return undefined;
    const end = () => {
      releaseCapture(capturedPointerRef.current);
      finalizeMask();
    };
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, [draftStroke, finalizeMask, releaseCapture]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const handleResize = () => {
      clearTimeout(timer);
      timer = setTimeout(() => setOverlayRedrawKey((value) => value + 1), 150);
    };
    window.addEventListener('resize', handleResize);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('resize', handleResize);
    };
  }, []);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    const container = overlayRef.current;
    if (!canvas || !container || !fileInfo) return;
    const { width, height } = container.getBoundingClientRect();
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, width, height);

    const drawStroke = (mask: ManualMask, color: string) => {
      const mapped = mapStrokeToOverlay(mask);
      if (!mapped || mapped.points.length === 0) return;
      if (mapped.points.length === 1) {
        // A dab: what the export paints for a tap, so the preview does not promise something else.
        const centre = mapped.points[0];
        ctx.save();
        ctx.fillStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.beginPath();
        ctx.arc(centre.x, centre.y, Math.max(mapped.radius, 6), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }
      ctx.save();
      // The band is the swept area of the dab: 2·radius wide, exactly what the export blurs
      // (`blurManualMasks` rasterises the same shape). It used to be `radius` wide here and
      // the polygon's fill alone in the export, so neither matched the other.
      ctx.lineWidth = Math.max(mapped.radius, 6) * 2;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = color;
      ctx.fillStyle = color;
      ctx.globalAlpha = 0.5;
      ctx.beginPath();
      ctx.moveTo(mapped.points[0].x, mapped.points[0].y);
      for (let i = 1; i < mapped.points.length; i += 1) {
        const pt = mapped.points[i];
        ctx.lineTo(pt.x, pt.y);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    };

    // Committed masks in ink, the stroke being drawn in the brand accent.
    const inkColor = tokenRgba('--v4-fg', 0.9, 'rgba(20, 17, 13, 0.9)');
    const accent = tokenRgba('--v4-orange', 1, 'rgba(217, 83, 30, 1)');
    manualMasks.forEach((mask) => drawStroke(mask, inkColor));
    if (draftStroke) {
      drawStroke(draftStroke, accent);
    }
  }, [draftStroke, fileInfo, manualMasks, mapStrokeToOverlay, overlayRedrawKey, previewDataUrl]);

  const showBlurStrength = blurFaces || blurText || blurPlates || blurQr || blurDocuments || manualMaskMode;

  /*
   * A batch with «Все снимки»: the buttons cover every photo, each copy has its own line in the
   * list of results, and the five blurs are offered whatever the open photo holds — another photo
   * of the batch may hold what this one does not.
   */
  const batchAll = batch?.scope === 'all';
  const batchResults = batchAll ? (batch?.results ?? null) : null;
  // What the two buttons hand over again: a copy whose blur is incomplete waits for its own button.
  const batchReadyCount = batchResults ? batchResults.filter(isHandoverReady).length : 0;
  const anyBlur = blurFaces || blurText || blurPlates || blurQr || blurDocuments;
  /** What the open photo holds for each blur: a count, or the word for why there is none. */
  const hideStates = useMemo(() => {
    const fromText = ocrPending ? t('hideScanning') : ocrFailed ? t('hideFailed') : t('hideNone');
    const count = (found: number, none: string) => (found > 0 ? String(found) : none);
    return {
      faces: detectionUnavailable
        ? t('hideUnavailable')
        : count(blurTargetCount, detectionFailed ? t('hideFailed') : t('hideNone')),
      text: count(ocrRegionCount, fromText),
      plates: count(plateCount, ocrFailed || detectionFailed ? t('hideFailed') : t('hideNone')),
      qr: count(qrCount, qrPending ? t('hideScanning') : qrFailed ? t('hideFailed') : t('hideNone')),
      documents: count(documentCount, fromText)
    };
  }, [
    blurTargetCount,
    detectionUnavailable,
    detectionFailed,
    ocrRegionCount,
    ocrPending,
    ocrFailed,
    plateCount,
    qrCount,
    qrPending,
    qrFailed,
    documentCount,
    t
  ]);

  const verifyMessage = useMemo(
    () => (verifyResult && !batchAll ? describeVerify(verifyResult, t, lang) : null),
    [t, lang, verifyResult, batchAll]
  );

  /**
   * The download and share buttons with the verification of the last export. Drawn twice: at the
   * start of the section, where the defaults are already a clean copy and one tap takes it, and
   * after the preview. The first one is the page's status region and the smoke test's handle;
   * the repeat is the same text for the eye only.
   */
  const renderActions = (first: boolean) => (
    <div className="fy-export">
      <div className="fy-actions">
        <button
          type="button"
          className="v4-btn v4-btn-primary"
          data-smoke={first ? 'download' : undefined}
          onClick={() => {
            void onClean();
          }}
          disabled={!fileInfo || processing || redactionPending}
        >
          {processing
            ? t('processing')
            : !batchAll
              ? t('downloadClean')
              : batchReadyCount > 0
                ? t('batchDownloadReady', { count: batchReadyCount })
                : t('batchDownloadAll', { count: batch?.total ?? 0 })}
        </button>
        {shareSupported ? (
          <button
            type="button"
            className={shareReady || batchReadyCount > 0 ? 'v4-btn v4-btn-primary' : 'v4-btn'}
            onClick={() => {
              void onShare();
            }}
            disabled={!fileInfo || processing || redactionPending}
          >
            {!batchAll
              ? shareReady
                ? t('shareReady')
                : t('shareClean')
              : batchReadyCount > 0
                ? t('batchShareReady', { count: batchReadyCount })
                : t('batchShareAll', { count: batch?.total ?? 0 })}
          </button>
        ) : null}
        {!fileInfo ? <p className="fy-notice">{t('cleanUnavailable')}</p> : null}
        {redactionPending ? (
          <p className="fy-notice" role={first ? 'status' : undefined}>
            {t('cleanWaitsForPixels')}
          </p>
        ) : unreadBlurs ? (
          <p className="fy-notice" role={first ? 'status' : undefined}>
            {t('cleanBlurUnread', { labels: unreadBlurs })}
          </p>
        ) : null}
      </div>
      {first && shareSupported ? <p className="fy-hint">{t('shareHint')}</p> : null}
      {first && batchAll && anyBlur ? <p className="fy-hint">{t('batchBlurAllNote')}</p> : null}
      {first && batch && batchResults ? (
        <BatchResults
          entries={batchResults}
          platformCapMegapixels={platformCapMegapixels}
          shareSupported={shareSupported}
          busy={processing}
          onDownload={batch.onDownloadOne}
          onShare={batch.onShareOne}
        />
      ) : null}
      {verifyMessage ? (
        <p
          className={`fy-notice ${first ? 'fy-verify' : 'fy-verify-repeat'}${
            verifyMessage.tone === 'positive'
              ? ' fy-notice--positive'
              : verifyMessage.tone === 'negative'
                ? ' fy-notice--negative'
                : ''
          }`}
          role={first ? 'status' : undefined}
          aria-hidden={first ? undefined : true}
        >
          {verifyMessage.text}
        </p>
      ) : null}
      {first
        ? verifyMessage?.extra.map((line) => (
            // `fy-verify-extra`: the lines the verification adds to the field count.
            <p key={line} className="fy-hint fy-verify-extra" role="status">
              {line}
            </p>
          ))
        : null}
    </div>
  );

  return (
    <section className="v4-section" aria-labelledby="sec-cleanup">
      <SectionHead num="03" title={t('cleanupTitle')} id="sec-cleanup" />
      {batch ? (
        // What the export buttons cover, said before any setting: every photo of the batch, or the open one.
        <div className="fy-scope" role="group" aria-labelledby="batch-scope-label">
          <p className="fy-field-label" id="batch-scope-label">
            {t('batchScopeLabel')}
          </p>
          <div className="fy-toolbar-actions">
            <button
              type="button"
              className="v4-btn v4-btn--sm"
              data-smoke="scope-all"
              aria-pressed={batchAll}
              onClick={() => batch.setScope('all')}
            >
              {t('batchScopeAll', { count: batch.total })}
            </button>
            <button
              type="button"
              className="v4-btn v4-btn--sm"
              data-smoke="scope-one"
              aria-pressed={!batchAll}
              onClick={() => batch.setScope('one')}
            >
              {t('batchScopeOne')}
            </button>
          </div>
          <p className="fy-hint">{t(batchAll ? 'batchScopeAllHint' : 'batchScopeOneHint')}</p>
        </div>
      ) : null}
      <div className="fy-toolbar">
        <p className="fy-hint">{t('cleanupHint')}</p>
        <div className="fy-toolbar-actions">
          <button type="button" className="v4-btn v4-btn--sm" onClick={handleApplyAll}>
            {t('cleanupApplyAll')}
          </button>
          <button type="button" className="v4-btn v4-btn--sm" data-smoke="metadata-only" onClick={handleMetadataOnly}>
            {t('cleanupMetadataOnly')}
          </button>
        </div>
      </div>

      <div className="fy-cleanup">
        {renderActions(true)}
        <div className="fy-grid-cards">
          {/* Card 1: quality, resolution, format */}
          <div className="fy-card">
            <h3 className="v4-h3">{t('outputGroupTitle')}</h3>
            <div className="fy-field">
              <label className="fy-field-label" htmlFor="cleanup-quality">
                {t('qualityLabel')}
              </label>
              <span className="fy-select-wrap">
                <select
                  id="cleanup-quality"
                  className="fy-select"
                  value={qualityMode}
                  onChange={(event) => setQualityMode(event.target.value as QualityMode)}
                >
                  <option value="low">{t('qualityMode_low')}</option>
                  <option value="medium">{t('qualityMode_medium')}</option>
                  {/* Re-encode at the source's own quality: a copy at 90 % of an 80 % original was bigger than it. */}
                  {sourceQuality != null ? (
                    <option value="match">
                      {t('qualityMode_match', { percent: qualityPercentOf('match', sourceQuality) })}
                    </option>
                  ) : null}
                  <option value="original">{t('qualityMode_original')}</option>
                </select>
              </span>
            </div>
            <div className="fy-field">
              <label className="fy-field-label" htmlFor="cleanup-resolution">
                {t('resolutionLabel')}
              </label>
              <span className="fy-select-wrap">
                <select
                  id="cleanup-resolution"
                  className="fy-select"
                  value={downscaleMax}
                  onChange={(event) => setDownscaleMax(Number(event.target.value))}
                >
                  <option value={0}>{t('resolutionOriginal')}</option>
                  <option value={1280}>{t('resolutionMessenger')}</option>
                  <option value={1920}>{t('resolutionSocial')}</option>
                  <option value={2560}>{t('resolutionModerate')}</option>
                </select>
              </span>
            </div>
            <div className="fy-field">
              <label className="fy-field-label" htmlFor="cleanup-format">
                {t('formatLabel')}
              </label>
              <span className="fy-select-wrap">
                <select
                  id="cleanup-format"
                  className="fy-select"
                  value={outputFormat}
                  onChange={(event) => setOutputFormat(event.target.value as OutputFormat)}
                >
                  <option value="original">{t('formatOriginal')}</option>
                  <option value="jpeg">JPEG</option>
                  <option value="png">PNG</option>
                  <option value="webp">WebP</option>
                </select>
              </span>
            </div>
            <span className="fy-field-meta">
              {outputLossless
                ? t('sizeLabelLossless', {
                    size: estimatedLabel,
                    original: fileInfo
                      ? formatBytesPrecise(fileInfo.originalSizeBytes ?? fileInfo.sizeBytes)
                      : t('emptyValue')
                  })
                : t('qualityPercentLabel', {
                    percent: qualityPercentOf(qualityMode, sourceQuality),
                    size: estimatedLabel,
                    original: fileInfo
                      ? formatBytesPrecise(fileInfo.originalSizeBytes ?? fileInfo.sizeBytes)
                      : t('emptyValue')
                  })}
            </span>
            <p className="fy-hint">{t('qualityHint')}</p>
          </div>

          {/* Card 2: metadata */}
          <div className="fy-card">
            <h3 className="v4-h3">{t('metadataGroupTitle')}</h3>
            <p className="fy-hint">{t('metadataAlwaysRemoved')}</p>
            <label className="fy-check">
              <input type="checkbox" checked={prnuCleanup} onChange={(event) => setPrnuCleanup(event.target.checked)} />
              <span>{t('prnuToggle')}</span>
            </label>
            <label className="fy-check">
              <input type="checkbox" checked={renameFile} onChange={(event) => setRenameFile(event.target.checked)} />
              <span>{t('renameCheckbox')}</span>
            </label>
          </div>

          {/* Card 3: hide faces, text, plates, manual masks. A row without a find is a plain line, not a dead toggle. */}
          <div className="fy-card">
            <h3 className="v4-h3">{t('hideGroupTitle')}</h3>
            {batchAll ? (
              <>
                <label className="fy-check">
                  <input
                    type="checkbox"
                    checked={blurFaces}
                    disabled={detectionUnavailable}
                    onChange={(event) => setBlurFaces(event.target.checked)}
                  />
                  <span>{t('batchHideRow', { label: t('hideFacesLabel'), state: hideStates.faces })}</span>
                </label>
                <label className="fy-check">
                  <input type="checkbox" checked={blurText} onChange={(event) => setBlurText(event.target.checked)} />
                  <span>{t('batchHideRow', { label: t('hideTextLabel'), state: hideStates.text })}</span>
                </label>
                <label className="fy-check">
                  <input
                    type="checkbox"
                    checked={blurPlates}
                    onChange={(event) => setBlurPlates(event.target.checked)}
                  />
                  <span>{t('batchHideRow', { label: t('hidePlatesLabel'), state: hideStates.plates })}</span>
                </label>
                <label className="fy-check">
                  <input type="checkbox" checked={blurQr} onChange={(event) => setBlurQr(event.target.checked)} />
                  <span>{t('batchHideRow', { label: t('hideQrLabel'), state: hideStates.qr })}</span>
                </label>
                <label className="fy-check">
                  <input
                    type="checkbox"
                    checked={blurDocuments}
                    onChange={(event) => setBlurDocuments(event.target.checked)}
                  />
                  <span>{t('batchHideRow', { label: t('hideDocumentsLabel'), state: hideStates.documents })}</span>
                </label>
                <p className="fy-hint">{t('batchHideHint')}</p>
              </>
            ) : (
              <>
                {blurTargetCount > 0 && !detectionUnavailable ? (
                  <label className="fy-check">
                    <input
                      type="checkbox"
                      checked={blurFaces}
                      onChange={(event) => setBlurFaces(event.target.checked)}
                    />
                    <span>{t('blurFaces', { count: blurTargetCount })}</span>
                  </label>
                ) : null}
                {ocrRegionCount > 0 ? (
                  <label className="fy-check">
                    <input type="checkbox" checked={blurText} onChange={(event) => setBlurText(event.target.checked)} />
                    <span>{t('textWithCount', { count: ocrRegionCount })}</span>
                  </label>
                ) : null}
                {plateCount > 0 ? (
                  <label className="fy-check">
                    <input
                      type="checkbox"
                      checked={blurPlates}
                      onChange={(event) => setBlurPlates(event.target.checked)}
                    />
                    <span>{t('blurPlates', { count: plateCount })}</span>
                  </label>
                ) : null}
                {qrCount > 0 ? (
                  <label className="fy-check">
                    <input type="checkbox" checked={blurQr} onChange={(event) => setBlurQr(event.target.checked)} />
                    <span>{t('blurQr', { count: qrCount })}</span>
                  </label>
                ) : null}
                {documentCount > 0 ? (
                  <label className="fy-check">
                    <input
                      type="checkbox"
                      checked={blurDocuments}
                      onChange={(event) => setBlurDocuments(event.target.checked)}
                    />
                    <span>{t('blurDocuments', { count: documentCount })}</span>
                  </label>
                ) : null}
                {/* One line per state instead of five «не обнаружено» rows under one another. */}
                {emptyTargetLines.map((line) => (
                  <p key={line.state} className="fy-check fy-check--none">
                    <span>{t('hideRowNone', { label: line.labels, state: line.state })}</span>
                  </p>
                ))}
                {emptyTargetLines.length > 0 ? <p className="fy-hint">{t('hideNoneHint')}</p> : null}
              </>
            )}
            <label className="fy-check">
              <input
                type="checkbox"
                checked={manualMaskMode}
                onChange={(event) => setManualMaskMode(event.target.checked)}
              />
              <span>{t('manualMaskToggle')}</span>
            </label>
            {showBlurStrength ? (
              <div className="fy-field">
                <label className="fy-field-label" htmlFor="blur-strength">
                  {t('blurStrengthLabel')}
                </label>
                <input
                  id="blur-strength"
                  className="fy-range"
                  type="range"
                  min="8"
                  max="64"
                  step="1"
                  value={blurStrength}
                  onChange={(event) => setBlurStrength(Number(event.target.value))}
                />
                <span className="fy-field-meta">{t('blurStrengthValue', { value: Math.round(blurStrength) })}</span>
              </div>
            ) : null}
          </div>

          {/* Card 4: anti-search protection — the toggle, its level, the mirror, and what it all does.
              Hidden until the pass is reworked: see `ANTI_SEARCH_AVAILABLE`. */}
          {ANTI_SEARCH_AVAILABLE ? (
            <div className="fy-card">
              <h3 className="v4-h3">{t('searchProtectionTitle')}</h3>
              <label className="fy-check">
                <input
                  type="checkbox"
                  checked={antiSearchEnabled}
                  onChange={(event) => setAntiSearchEnabled(event.target.checked)}
                />
                <span>{t('antiSearchLabel')}</span>
              </label>
              <p className="fy-hint" role="status">
                {antiSearchEnabled
                  ? antiSearchDistance != null
                    ? t('antiSearchActiveMeasured', {
                        bits: antiSearchTargetBits(antiSearchLevel),
                        distance: antiSearchDistance
                      })
                    : t('antiSearchActiveHint', { bits: antiSearchTargetBits(antiSearchLevel) })
                  : t('antiSearchOffHint')}
              </p>
              {antiSearchEnabled ? (
                <div className="fy-field">
                  <label className="fy-field-label" htmlFor="anti-search-level">
                    {t('antiSearchLevelLabel')}
                  </label>
                  <input
                    id="anti-search-level"
                    className="fy-range"
                    type="range"
                    min="1"
                    max="3"
                    step="1"
                    value={antiSearchLevel}
                    onChange={(event) => setAntiSearchLevel(Number(event.target.value))}
                  />
                  <span className="fy-field-meta">{t('antiSearchLevelValue', { value: antiSearchLevel })}</span>
                </div>
              ) : null}
              <label className="fy-check">
                <input
                  type="checkbox"
                  checked={mirrorEnabled}
                  onChange={(event) => setMirrorEnabled(event.target.checked)}
                />
                <span>{t('mirrorLabel')}</span>
              </label>
              <p className="fy-hint">{t('antiSearchWhat')}</p>
            </div>
          ) : null}

          {/* Card 5: the reader's own mark on a picture they post (a listing, a shop). Not a privacy
              measure, so not in the metadata card; an empty field falls back to the service's line. */}
          <div className="fy-card">
            <h3 className="v4-h3">{t('watermarkGroupTitle')}</h3>
            <label className="fy-check">
              <input
                type="checkbox"
                checked={watermarkEnabled}
                onChange={(event) => setWatermarkEnabled(event.target.checked)}
              />
              <span>{t('watermarkToggle')}</span>
            </label>
            {watermarkEnabled ? (
              <input
                type="text"
                className="fy-input"
                aria-label={t('watermarkPlaceholder')}
                placeholder={t('watermarkPlaceholder')}
                value={watermarkText}
                onChange={(event) => setWatermarkText(event.target.value)}
              />
            ) : null}
            <p className="fy-hint">{t('watermarkGroupHint')}</p>
          </div>
        </div>

        {manualMaskMode ? <p className="fy-hint">{t('manualMaskDrawingHint')}</p> : null}

        <div className="fy-diff">
          <figure>
            <figcaption>{t('previewOriginal')}</figcaption>
            {originalPreviewUrl ? (
              <div className="fy-diff-frame">
                <img src={originalPreviewUrl} alt={t('previewOriginalAlt')} />
              </div>
            ) : (
              <p className="fy-notice">{t('cleanupPreviewUnavailable')}</p>
            )}
          </figure>
          <figure>
            <figcaption>{t('previewProcessed')}</figcaption>
            {/* The frame stays mounted while a new preview renders: unmounting it
                would drop pointer capture mid-stroke and lose the mask being drawn. */}
            {previewDataUrl ? (
              <div className="fy-diff-frame" aria-busy={previewLoading || undefined}>
                <img src={previewDataUrl} alt={t('cleanupPreviewAlt')} />
                <div
                  className={`fy-mask-overlay ${manualMaskMode ? 'is-drawing' : ''}`}
                  ref={overlayRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={handlePointerCancel}
                  role={manualMaskMode ? 'application' : 'presentation'}
                  aria-label={manualMaskMode ? t('manualMaskDrawingHint') : undefined}
                  aria-roledescription={manualMaskMode ? t('manualMaskSurfaceRole') : undefined}
                  style={{ pointerEvents: manualMaskMode ? 'auto' : 'none' }}
                >
                  <canvas ref={overlayCanvasRef} />
                </div>
              </div>
            ) : (
              <p className="fy-notice" role="status">
                {previewLoading ? t('cleanupPreviewGenerating') : t('cleanupPreviewUnavailable')}
              </p>
            )}
            {previewDataUrl && previewLoading ? (
              <p className="fy-notice" role="status">
                {t('cleanupPreviewGenerating')}
              </p>
            ) : null}
          </figure>
          <div className="fy-card fy-summary">
            <h3 className="v4-h3">{t('privacyDiffTitle')}</h3>
            <ul className="v4-list">
              {summaryItems.map((item, index) => (
                <li key={`${index}-${item}`}>{item}</li>
              ))}
            </ul>
            <p className="fy-hint">{t('privacyDiffHint')}</p>
          </div>
        </div>

        {manualMasks.length > 0 ? (
          <div className="fy-card fy-masks">
            <h3 className="v4-h3">{t('manualMaskCount', { count: manualMasks.length })}</h3>
            <ul className="fy-rows">
              {manualMasks.map((mask, index) => (
                <li key={mask.id}>
                  <span>{t('manualMaskItem', { index: index + 1 })}</span>
                  <button type="button" className="v4-btn v4-btn--sm" onClick={() => onManualMaskRemove(mask.id)}>
                    {t('manualMaskRemove')}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {/* The same two buttons again after the preview: whoever changed the settings and looked at
            the result should not have to scroll back to the top of the section to take the copy. */}
        {renderActions(false)}
      </div>
    </section>
  );
};

export const CleanupDownloadBlock = React.memo(CleanupDownloadBlockInner);
CleanupDownloadBlock.displayName = 'CleanupDownloadBlock';
