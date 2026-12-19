/*
 * What an exported copy still carries, counted from the file itself — the «осталось N» of the
 * line under an export — and the one gate the «metadata only» copy passes before it leaves.
 */
import exifr from 'exifr';
import { rewriteContainer, sniffContainer } from './containerMetadata';
import { readPngTextChunks } from './heic';
import { PNG_HEADER_FIELDS } from './metadataFields';

/**
 * The fields in what exifr parsed out of a file (`mergeOutput: false`: one object per segment),
 * with the text chunks of a PNG read by the page's own reader.
 *
 * exifr has no segment for PNG text: it files every `tEXt` keyword — and the name of an `iCCP`
 * profile — under `ihdr`, next to the seven fields of the image header. The whole segment
 * used to be skipped as «structure», so a PNG that left with `Author` and `Comment` in place
 * counted 0. Only the header fields are structure (`PNG_HEADER_FIELDS`); the rest of `ihdr`
 * is counted, together with `pngText` — `zTXt` and `iTXt`, which exifr does not read at all.
 * This is the set `extractMetadataFromOriginal` puts in the `png` group and
 * `countMetadataFields` counts before the export, so «было» and «осталось» are one measure.
 */
export function countParsedFields(parsed: unknown, pngText: Record<string, unknown> = {}): number {
  const png = new Set(Object.keys(pngText));
  let count = 0;
  if (parsed && typeof parsed === 'object') {
    for (const [segment, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const keys = Object.keys(value as Record<string, unknown>);
      if (segment === 'ihdr') {
        for (const key of keys) {
          if (!PNG_HEADER_FIELDS.has(key)) png.add(key);
        }
      } else {
        count += keys.length;
      }
    }
  }
  return count + png.size;
}

/**
 * Re-parses an exported file and counts what survived. `null` means the file could not be read
 * at all (exifr has no WebP reader), not that fields remain: the caller says «проверить нельзя».
 */
export async function countRemainingMetadata(blob: Blob): Promise<number | null> {
  let pngText: Record<string, unknown> = {};
  try {
    const head = new Uint8Array(await blob.slice(0, 8).arrayBuffer());
    if (sniffContainer(head) === 'image/png') pngText = await readPngTextChunks(blob);
  } catch (err) {
    console.warn('verify-png-text', err);
  }
  try {
    const parsed: unknown = await exifr.parse(blob, {
      tiff: true,
      xmp: true,
      iptc: true,
      icc: true,
      ihdr: true,
      mergeOutput: false
    });
    return countParsedFields(parsed, pngText);
  } catch (err) {
    console.warn('verify-metadata', err);
    // Text chunks the page's own reader found are fields whatever exifr made of the rest.
    const seen = Object.keys(pngText).length;
    return seen > 0 ? seen : null;
  }
}

/**
 * The «metadata only» copy of a JPEG or PNG — the original picture bytes in a rewritten
 * container — or null when the file has to be re-encoded instead. Nothing but this rewrite
 * stands between the original and the download on that path, so the copy leaves only when
 * both hold: the container was rewritten (`rewriteContainer`: the bytes are a JPEG or a PNG and
 * the walk reached the end of the picture) and its re-parse counts exactly 0 fields. A count
 * above 0 and a file that cannot be re-parsed are the same answer here: not this way.
 */
export async function losslessCopy(source: Blob): Promise<Blob | null> {
  const copy = await rewriteContainer(source);
  if (!copy) return null;
  return (await countRemainingMetadata(copy)) === 0 ? copy : null;
}
