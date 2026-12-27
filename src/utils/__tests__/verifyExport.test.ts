// @vitest-environment happy-dom
import { deflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { stripPngMetadata } from '../containerMetadata';
import { extractMetadataFromOriginal } from '../heic';
import { countMetadataFields } from '../metadataFields';
import type { StructuredMetadata } from '../../types/metadata';
import { countParsedFields, countRemainingMetadata, losslessCopy } from '../verifyExport';

/* ── builders: files a decoder and exifr both read ─────────── */

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: number[]): number {
  let c = 0xffffffff;
  for (const byte of bytes) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];

function chunk(type: string, data: number[]): number[] {
  const body = [...ascii(type), ...data];
  return [...u32(data.length), ...body, ...u32(crc32(body))];
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** 4×4, 8-bit RGB. */
const IHDR = chunk('IHDR', [...u32(4), ...u32(4), 8, 2, 0, 0, 0]);
/** Four rows: a filter byte and four black pixels each. */
const IDAT = chunk('IDAT', Array.from(deflateSync(new Uint8Array(4 * (1 + 4 * 3)))));
const IEND = chunk('IEND', []);

const png = (...chunks: number[][]) => new Uint8Array([...PNG_SIGNATURE, ...chunks.flat()]);
const pngFile = (bytes: Uint8Array<ArrayBuffer>) => new File([bytes], 'shot.png', { type: 'image/png' });

const AUTHOR = chunk('tEXt', ascii('Author\0Jane Doe'));
const COMMENT = chunk('tEXt', ascii('Comment\0Shot at 12 Example Street'));
/** keyword \0 compression flag, method, language \0 translated keyword \0 text. */
const ITXT = chunk('iTXt', [...ascii('Title'), 0, 0, 0, 0, 0, ...ascii('A walk')]);
/** keyword \0 method, deflated text. */
const ZTXT = chunk('zTXt', [...ascii('Note'), 0, 0, ...Array.from(deflateSync(new Uint8Array(ascii('compressed'))))]);

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
}
const JFIF = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const DQT = segment(0xdb, [0, ...new Array(64).fill(1)]);
const SOF = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
const SOS = segment(0xda, [1, 1, 0, 0, 63, 0]);
const SCAN = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];
/** APP1 with a little-endian TIFF: IFD0 holds a 4-byte Make and the Orientation given. */
const exifWithOrientation = (orientation: number) =>
  segment(0xe1, [
    ...ascii('Exif\0\0'),
    ...ascii('II'),
    0x2a,
    0,
    8,
    0,
    0,
    0,
    2,
    0,
    ...[0x0f, 0x01, 2, 0, 4, 0, 0, 0, ...ascii('Abc'), 0],
    ...[0x12, 0x01, 3, 0, 1, 0, 0, 0, orientation, 0, 0, 0],
    0,
    0,
    0,
    0
  ]);
const EXIF = exifWithOrientation(1);
const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat()]);

/* ── the count ─────────────────────────────────────────────── */

describe('countParsedFields', () => {
  const header = { ImageWidth: 4, ImageHeight: 4, BitDepth: 8, ColorType: 2, Compression: 0, Filter: 0, Interlace: 0 };

  it('the seven fields of the PNG header are structure; everything else under ihdr is a field', () => {
    expect(countParsedFields({ ihdr: header })).toBe(0);
    // exifr files tEXt keywords and the name of an iCCP profile under `ihdr`; the segment
    // used to be skipped whole, and a PNG that kept its text read «осталось 0».
    expect(countParsedFields({ ihdr: { ...header, Author: 'Jane Doe', Comment: 'x', ProfileName: 'sRGB' } })).toBe(3);
  });

  it('adds the text chunks exifr does not read, once each', () => {
    expect(countParsedFields({ ihdr: header }, { Title: 'A walk', Note: 'compressed' })).toBe(2);
    // A tEXt keyword both readers saw is one field, as in the count before the export.
    expect(
      countParsedFields({ ihdr: { ...header, Author: 'Jane Doe' } }, { Author: 'Jane Doe', Title: 'A walk' })
    ).toBe(2);
  });

  it('counts the other segments key by key and takes nothing for no answer', () => {
    expect(countParsedFields({ ifd0: { Make: 'A', Model: 'B' }, exif: { ISO: 100 }, ihdr: header })).toBe(3);
    expect(countParsedFields(undefined)).toBe(0);
    expect(countParsedFields(null, { Author: 'x' })).toBe(1);
  });
});

describe('countRemainingMetadata', () => {
  it('a PNG that still holds tEXt, iTXt or zTXt counts above 0', async () => {
    expect(await countRemainingMetadata(pngFile(png(IHDR, AUTHOR, COMMENT, IDAT, IEND)))).toBe(2);
    // exifr reads neither of these two; the page's own reader does.
    expect(await countRemainingMetadata(pngFile(png(IHDR, ITXT, IDAT, IEND)))).toBe(1);
    expect(await countRemainingMetadata(pngFile(png(IHDR, ZTXT, IDAT, IEND)))).toBe(1);
    expect(await countRemainingMetadata(pngFile(png(IHDR, AUTHOR, ITXT, ZTXT, IDAT, IEND)))).toBe(3);
  });

  it('a PNG cut inside IDAT with its text in place counts above 0 — and 0 once stripped', async () => {
    const whole = png(IHDR, AUTHOR, COMMENT, IDAT, IEND);
    const cut = whole.slice(0, whole.length - IEND.length - 10);
    expect(await countRemainingMetadata(pngFile(cut))).toBe(2);
    const stripped = new Uint8Array(stripPngMetadata(cut.buffer)!);
    expect(await countRemainingMetadata(pngFile(stripped))).toBe(0);
  });

  it('a clean PNG and a clean JPEG count 0; a JPEG with EXIF counts its tags', async () => {
    expect(await countRemainingMetadata(pngFile(png(IHDR, IDAT, IEND)))).toBe(0);
    expect(await countRemainingMetadata(new Blob([jpeg(JFIF, DQT, SOF, SOS, SCAN)]))).toBe(0);
    expect(await countRemainingMetadata(new Blob([jpeg(JFIF, EXIF, DQT, SOF, SOS, SCAN)]))).toBe(2);
  });

  it('a file it cannot read is null — «проверить нельзя», never 0', async () => {
    const webp = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])]);
    expect(await countRemainingMetadata(webp)).toBeNull();
  });

  it('«было» and «осталось» are one measure: an untouched PNG counts after what it counted before', async () => {
    // Privacy invariant 4: the seven header fields are left out of both, the text is in both.
    const file = pngFile(png(IHDR, AUTHOR, COMMENT, ITXT, ZTXT, IDAT, IEND));
    const { pngData } = await extractMetadataFromOriginal(file);
    // `useExifMetadata` puts `pngData` into the `png` group as it is.
    const before = countMetadataFields({ groups: { png: pngData } } as unknown as StructuredMetadata);
    expect(before).toBe(4);
    expect(await countRemainingMetadata(file)).toBe(before);
  });
});

/* ── the gate of the «metadata only» copy ───────────────────── */

describe('losslessCopy', () => {
  it('a whole PNG and a whole JPEG leave as their own bytes without the metadata', async () => {
    const copy = await losslessCopy(pngFile(png(IHDR, AUTHOR, ITXT, IDAT, IEND)));
    expect(copy?.type).toBe('image/png');
    expect(new Uint8Array(await copy!.arrayBuffer())).toEqual(png(IHDR, IDAT, IEND));
    const photo = await losslessCopy(new Blob([jpeg(JFIF, EXIF, DQT, SOF, SOS, SCAN)]));
    expect(new Uint8Array(await photo!.arrayBuffer())).toEqual(jpeg(JFIF, DQT, SOF, SOS, SCAN));
  });

  it('a PNG cut inside IDAT leaves without its text, not as the original', async () => {
    const whole = png(IHDR, AUTHOR, COMMENT, IDAT, IEND);
    const cut = whole.slice(0, whole.length - IEND.length - 10);
    const copy = await losslessCopy(pngFile(cut));
    const bytes = new Uint8Array(await copy!.arrayBuffer());
    expect(String.fromCharCode(...bytes)).not.toContain('Jane Doe');
    expect(bytes.length).toBe(cut.length - AUTHOR.length - COMMENT.length);
  });

  it('a JPEG stored turned or mirrored is not copied: without its Orientation it would lie on its side', async () => {
    for (const orientation of [2, 3, 4, 5, 6, 7, 8]) {
      const photo = new Blob([jpeg(JFIF, exifWithOrientation(orientation), DQT, SOF, SOS, SCAN)]);
      expect(await losslessCopy(photo), `Orientation ${orientation}`).toBeNull();
    }
  });

  it('an Orientation the specification does not define turns nothing: the copy keeps its bytes', async () => {
    for (const orientation of [0, 9]) {
      const photo = new Blob([jpeg(JFIF, exifWithOrientation(orientation), DQT, SOF, SOS, SCAN)]);
      expect(await losslessCopy(photo), `Orientation ${orientation}`).not.toBeNull();
    }
  });

  it('answers null — re-encode instead — for what was not rewritten', async () => {
    // Neither a JPEG nor a PNG.
    expect(await losslessCopy(new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0])]))).toBeNull();
    // A JPEG the walk cannot follow: a stray byte between two segments, EXIF before it.
    expect(await losslessCopy(new Blob([jpeg(JFIF, EXIF, [0x00], DQT, SOF, SOS, SCAN)]))).toBeNull();
    // A JPEG cut inside a segment.
    const whole = jpeg(JFIF, EXIF, DQT, SOF, SOS, SCAN);
    expect(await losslessCopy(new Blob([whole.slice(0, JFIF.length + EXIF.length + 20)]))).toBeNull();
  });
});
