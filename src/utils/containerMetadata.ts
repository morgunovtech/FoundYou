/**
 * Container-level metadata stripping for files produced by `canvas.toBlob`.
 *
 * Re-encoding through a canvas drops the *source* EXIF/XMP/IPTC, but the browser's
 * own encoder still writes container metadata of its own: Chrome embeds an sRGB
 * ICC profile (APP2) into JPEGs and an `iCCP`/`sRGB` chunk into PNGs, Safari adds
 * a COM segment, and so on. None of that identifies the user, yet a verifier that
 * counts metadata fields (ours included) sees ~20 ICC fields and the promise
 * "0 fields left" becomes untrue. These helpers remove every optional segment the
 * decoder does not need, so the exported file really contains pixels only.
 *
 * Both functions are pure byte-level rewrites: no re-encoding, no quality loss. They also
 * serve the «metadata only» export, which keeps the original picture bytes: there the
 * walk must reach the real end of the image and drop whatever follows it (a Samsung
 * trailer with the SIM country and a Motion Photo video, a PNG with bytes after IEND).
 */

const JPEG_SOI = 0xd8;
const JPEG_EOI = 0xd9;
const JPEG_SOS = 0xda;
/** Markers with no length field (RSTn, SOI, EOI, TEM). */
const isStandalone = (marker: number) =>
  (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === JPEG_SOI || marker === JPEG_EOI;
/**
 * The segments a decoder reads, and the only ones copied — a keep-list, as for PNG. The frame
 * headers of every process (SOF0–SOF15: baseline, extended, progressive, lossless, their
 * differential and arithmetic variants) with the two tables that share their range (DHT 0xC4,
 * DAC 0xCC), then DQT, DNL, DRI, DHP and EXP (0xDB–0xDF). SOS is handled with its scan.
 *
 * Everything else is dropped: APP1 (EXIF/XMP), APP2 (ICC, FlashPix, MPF), APP3–APP13 (Kodak,
 * Ducky, Photoshop/IPTC…), APP15, COM — what the drop-list this used to be already named — and
 * what it did not name: the reserved markers (0x02–0xBF, JPG 0xC8, JPG0–JPG13 0xF0–0xFD), which
 * no decoder reads and which carried any payload through the «metadata only» export. APP0 and
 * APP14 survive only as the fixed block a decoder relies on (`decoderBlock`).
 */
const isDecoderMarker = (marker: number) =>
  (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc8) || (marker >= 0xdb && marker <= 0xdf);

const JPEG_APP0 = 0xe0;
const JPEG_APP14 = 0xee;
/** `JFIF\0`, version (2), units (1), X and Y density (2 + 2), thumbnail width and height (1 + 1). */
const JFIF_FIXED_BYTES = 14;
/** `Adobe`, version (2), flags0 (2), flags1 (2), colour transform (1). */
const ADOBE_FIXED_BYTES = 12;

/**
 * An APP0 or APP14 segment as a decoder needs it, or null when it is not one of the two blocks
 * decoders rely on: a `JFIF` APP0 (pixel density) and an `Adobe` APP14 (the colour transform).
 * Only the fixed part is written back. A JFIF APP0 may carry an uncompressed RGB thumbnail
 * after its 14 bytes — the picture again, in small, like the `JFXX` one — and either block can
 * be made longer than the standard says with anything behind it; a decoder reads the fixed
 * bytes and skips the rest, so the rest does not leave. The thumbnail size is written as 0×0.
 * A block shorter than its fixed part is not one a decoder recognises and is dropped.
 */
function decoderBlock(bytes: Uint8Array, marker: number, payload: number, end: number): Uint8Array | null {
  const startsWith = (text: string) => {
    if (payload + text.length > end) return false;
    for (let i = 0; i < text.length; i++) {
      if (bytes[payload + i] !== text.charCodeAt(i)) return false;
    }
    return true;
  };
  const fixed = (size: number) => {
    if (end - payload < size) return null;
    const out = new Uint8Array(4 + size);
    out[0] = 0xff;
    out[1] = marker;
    out[2] = 0;
    out[3] = size + 2;
    out.set(bytes.subarray(payload, payload + size), 4);
    return out;
  };
  if (marker === JPEG_APP0 && startsWith('JFIF\0')) {
    const out = fixed(JFIF_FIXED_BYTES);
    if (out) out[4 + 12] = out[4 + 13] = 0; // no thumbnail follows
    return out;
  }
  if (marker === JPEG_APP14 && startsWith('Adobe')) return fixed(ADOBE_FIXED_BYTES);
  return null;
}

/**
 * The JPEG without its metadata, or null when the bytes are not a JPEG this walk can follow to
 * the end of the picture: no SOI, a byte that is not a marker where one is expected, a segment
 * longer than the file. Null means nothing was rewritten — it used to hand the input back, and
 * the «metadata only» export then downloaded the original with every field in place. The
 * caller decides what a file it cannot rewrite becomes (`rewriteContainer`).
 */
export function stripJpegMetadata(input: ArrayBuffer): ArrayBuffer | null {
  const bytes = new Uint8Array(input);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== JPEG_SOI) return null;

  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    if (bytes[offset] !== 0xff) {
      // Not a marker where one is expected: the structure is not one this walk understands.
      return null;
    }
    const marker = bytes[offset + 1];
    if (marker === 0xff) {
      // Fill byte; skip.
      offset += 1;
      continue;
    }
    if (isStandalone(marker)) {
      keep.push(bytes.subarray(offset, offset + 2));
      offset += 2;
      if (marker === JPEG_EOI) break;
      continue;
    }
    if (offset + 4 > bytes.length) return null;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    if (length < 2 || offset + 2 + length > bytes.length) return null;
    const end = offset + 2 + length;
    if (marker === JPEG_SOS) {
      // Entropy-coded data follows the SOS header. Inside it 0xFF is always stuffed (0xFF00)
      // or a restart marker, so the next real marker is the first 0xFF followed by anything
      // else; the walk then resumes (a progressive JPEG has several scans and tables between
      // them) and stops at EOI, so a vendor trailer after the image is never copied.
      const scanEnd = findScanEnd(bytes, end);
      keep.push(bytes.subarray(offset, scanEnd));
      offset = scanEnd;
      continue;
    }
    if (isDecoderMarker(marker)) {
      keep.push(bytes.subarray(offset, end));
    } else if (marker === JPEG_APP0 || marker === JPEG_APP14) {
      const block = decoderBlock(bytes, marker, offset + 4, end);
      if (block) keep.push(block);
    }
    offset = end;
  }
  return concat(keep);
}

/** Index of the first marker after entropy-coded data starting at `from` (or the end of the buffer). */
function findScanEnd(bytes: Uint8Array, from: number): number {
  let i = from;
  while (i + 1 < bytes.length) {
    if (bytes[i] === 0xff) {
      const next = bytes[i + 1];
      const stuffed = next === 0x00 || next === 0xff || (next >= 0xd0 && next <= 0xd7);
      if (!stuffed) return i;
    }
    i++;
  }
  return bytes.length;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/**
 * The chunks a PNG needs to be shown: the critical four, the ones that describe how to
 * interpret the pixels (transparency, gamma, colour space, physical size, palette hints)
 * and the animation triplet. Everything else is dropped — this is a keep-list, not a
 * drop-list, because the drop-list it used to be knew `tEXt`, `iCCP` and `eXIf` but not
 * `caBX`, the chunk a Content Credentials manifest travels in, and a Firefly or Photoshop
 * PNG kept its whole manifest through the «metadata only» export while exifr, which does
 * not read `caBX`, reported 0 fields left. A private chunk no one has heard of gets the
 * same treatment: the promise is «pixels only», and a keep-list is the only way to mean it.
 */
const PNG_KEEP_CHUNKS = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'sBIT',
  'bKGD',
  'pHYs',
  'hIST',
  'sPLT',
  'cICP',
  'mDCv',
  'cLLi',
  'acTL',
  'fcTL',
  'fdAT'
]);

/**
 * The PNG without its metadata, or null when the bytes do not start with the PNG signature.
 * Once they do, the input is never handed back: a chunk that runs past the end of the file — a
 * picture cut short inside its `IDAT`, which a browser still decodes and draws as far as it
 * goes — used to return the whole file untouched, text chunks and all, and the export called
 * it clean. The walk now stops there. What there is of the cut chunk is kept when its type is
 * on the keep-list (the rows of the picture that did arrive) and dropped otherwise; whatever
 * follows `IEND`, or is too short to be a chunk, is not part of the picture.
 */
export function stripPngMetadata(input: ArrayBuffer): ArrayBuffer | null {
  const bytes = new Uint8Array(input);
  if (bytes.length < 8 || PNG_SIGNATURE.some((value, index) => bytes[index] !== value)) return null;

  const keep: Uint8Array[] = [bytes.subarray(0, 8)];
  let offset = 8;
  // Length and type are enough to know what a chunk is; its data and CRC may be missing.
  while (offset + 8 <= bytes.length) {
    const length =
      bytes[offset] * 0x1000000 + ((bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]);
    const type = String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]);
    const end = offset + 12 + length; // length + type + data + crc
    if (end > bytes.length) {
      if (PNG_KEEP_CHUNKS.has(type)) keep.push(bytes.subarray(offset));
      break;
    }
    if (PNG_KEEP_CHUNKS.has(type)) {
      keep.push(bytes.subarray(offset, end));
    }
    offset = end;
    if (type === 'IEND') break;
  }
  return concat(keep);
}

/** What the first bytes say the container is; the extension and `blob.type` are only what someone named it. */
export function sniffContainer(bytes: Uint8Array): 'image/jpeg' | 'image/png' | null {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === JPEG_SOI) return 'image/jpeg';
  if (bytes.length >= 8 && PNG_SIGNATURE.every((value, index) => bytes[index] === value)) return 'image/png';
  return null;
}

/**
 * The file rewritten without its container metadata, or null when it was not rewritten: the
 * bytes are neither a JPEG nor a PNG, or they are a JPEG the walk could not follow
 * (`stripJpegMetadata`). The format is read from the bytes, not from `blob.type`: a JPEG saved
 * as `.png` used to reach the PNG stripper, which found no signature and handed the file back
 * with every field in place, and the summary still said «Файл готов».
 *
 * For the «metadata only» export, which has nothing but this rewrite between the original and
 * the download: null there means «re-encode instead», never «send the original».
 */
export async function rewriteContainer(blob: Blob): Promise<Blob | null> {
  const buffer = await blob.arrayBuffer();
  const type = sniffContainer(new Uint8Array(buffer));
  if (!type) return null;
  const stripped = type === 'image/jpeg' ? stripJpegMetadata(buffer) : stripPngMetadata(buffer);
  return stripped ? new Blob([stripped], { type }) : null;
}

/**
 * `rewriteContainer` for a file the browser's own encoder has just written (`canvas.toBlob`):
 * a format this module does not rewrite (WebP) is returned as it is — the encoder put no source
 * metadata in it, and the verification after the export counts whatever it did put.
 */
export async function stripContainerMetadata(blob: Blob): Promise<Blob> {
  return (await rewriteContainer(blob)) ?? blob;
}

function concat(parts: Uint8Array[]): ArrayBuffer {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let position = 0;
  for (const part of parts) {
    out.set(part, position);
    position += part.length;
  }
  return out.buffer;
}
