export interface ManualMaskPoint {
  x: number;
  y: number;
}

export interface ManualMask {
  id: string;
  points: ManualMaskPoint[];
  radius: number;
}

export interface AntiSearchParams {
  crop: {
    top: number;
    right: number;
    bottom: number;
    left: number;
  };
  rotation: number;
  noiseSeed: number;
  noiseAmplitude: number;
  brightnessShift: number;
  contrastShift: number;
  warpStrength: number;
  /** Crop per side as a fraction of the picture (on top of the pixel `crop`): shifts the content on the hash grid. */
  cropPercent: number;
  /** Amplitude of the smooth luminance field (fraction of 255): moves the low-frequency bits the perceptual hash reads. */
  fieldAmplitude: number;
}

/** `match` re-encodes at the quality the source was written with, so the copy is not bigger than the original. */
export type QualityMode = 'low' | 'medium' | 'original' | 'match';

export interface CleanupPreviewDimensions {
  width: number;
  height: number;
}

export type OutputFormat = 'original' | 'jpeg' | 'png' | 'webp';

/** Result of re-parsing the exported blob with exifr after download. */
export interface VerifyResult {
  /** Metadata fields found in the uploaded file (EXIF + XMP + IPTC + ICC). */
  before: number;
  /** Fields still present in the exported file; null when the format could not be parsed (e.g. WebP). */
  after: number | null;
  /**
   * Hamming distance (0–64) between the perceptual hashes of the original and the export;
   * null when either could not be computed. Reverse-image search stops matching past ~10.
   */
  phashDistance?: number | null;
  /** Bytes after the end of the image in the original (Samsung trailer, Motion Photo); the export has none. */
  trailingBytesBefore?: number;
  /** Size of the embedded thumbnail in the original; the canvas export carries none. */
  thumbnailBytesBefore?: number;
  /** The leak index of the uploaded file and the one predicted for the copy from the settings used. */
  leakBefore?: number | null;
  leakAfter?: number | null;
  /** Whether the anti-search pass was on: the fingerprint line is a result only then, a neutral fact otherwise. */
  antiSearchApplied?: boolean;
}

/** What the export buttons of section 03 produce in a batch: a copy of every photo, or of the open one only. */
export type BatchScope = 'all' | 'one';

/** One photo's line in the result of a batch export. */
export interface BatchExportEntry {
  id: string;
  /** 1-based position in the batch, the number its thumbnail carries. */
  position: number;
  /** The name of the uploaded file. */
  sourceName: string;
  /** The clean copy; null when it could not be made. */
  file: File | null;
  /** The re-parse of this very copy: «было N полей, осталось 0» is said per file, never for the batch. */
  verify: VerifyResult | null;
  /** `open`: the photo could not be opened here at all; `export`: the copy could not be made. */
  failure: 'open' | 'export' | null;
  /** Blurs that were on over a reading that failed for this photo (`utils/hideTargets.ts`). */
  unread: Array<'faces' | 'text' | 'plates' | 'qr' | 'documents'>;
  /** The browser wrote another format than the one asked for (Safari answers WebP with PNG). */
  format: { requested: string; actual: string } | null;
  /** The platform's canvas limit made this copy smaller than the settings asked for. */
  platformCapped: boolean;
}
