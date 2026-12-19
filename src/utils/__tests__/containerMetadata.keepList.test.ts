import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { sniffContainer, stripContainerMetadata, stripJpegMetadata, stripPngMetadata } from '../containerMetadata';

/** The rewritten file; a test that expects a rewrite fails here when there was none. */
function rewritten(output: ArrayBuffer | null): ArrayBuffer {
  if (!output) throw new Error('the container was not rewritten');
  return output;
}
const stripJpeg = (input: ArrayBuffer) => rewritten(stripJpegMetadata(input));
const stripPng = (input: ArrayBuffer) => rewritten(stripPngMetadata(input));

/* ── builders ─────────────────────────────────────────────── */

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
}

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));

function jpeg(...segments: number[][]): ArrayBuffer {
  return new Uint8Array([0xff, 0xd8, ...segments.flat()]).buffer;
}

/**
 * Every marker of a JPEG with the bytes it owns, scans included — a walk of its own, so the
 * tests below do not check the stripper with the stripper. `[marker, bytes]` per segment; a
 * scan is the SOS header with the entropy-coded data up to the next real marker.
 */
function jpegSegments(buffer: ArrayBuffer): Array<[number, Uint8Array]> {
  const bytes = new Uint8Array(buffer);
  const out: Array<[number, Uint8Array]> = [];
  let offset = 2;
  while (offset + 2 <= bytes.length) {
    const marker = bytes[offset + 1];
    if (marker === 0xd9) {
      out.push([marker, bytes.subarray(offset, offset + 2)]);
      break;
    }
    let end = offset + 2 + ((bytes[offset + 2] << 8) | bytes[offset + 3]);
    if (marker === 0xda) {
      while (end + 1 < bytes.length) {
        const next = bytes[end + 1];
        if (bytes[end] === 0xff && next !== 0x00 && !(next >= 0xd0 && next <= 0xd7)) break;
        end++;
      }
    }
    out.push([marker, bytes.subarray(offset, end)]);
    offset = end;
  }
  return out;
}

function jpegMarkers(buffer: ArrayBuffer): number[] {
  const bytes = new Uint8Array(buffer);
  const found: number[] = [];
  let offset = 2;
  while (offset + 4 <= bytes.length) {
    const marker = bytes[offset + 1];
    found.push(marker);
    if (marker === 0xda) break;
    const length = (bytes[offset + 2] << 8) | bytes[offset + 3];
    offset += 2 + length;
  }
  return found;
}

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function chunk(type: string, data: number[]): number[] {
  const length = data.length;
  return [
    (length >>> 24) & 0xff,
    (length >> 16) & 0xff,
    (length >> 8) & 0xff,
    length & 0xff,
    ...ascii(type),
    ...data,
    0,
    0,
    0,
    0
  ];
}

function png(...chunks: number[][]): ArrayBuffer {
  return new Uint8Array([...PNG_SIGNATURE, ...chunks.flat()]).buffer;
}

function pngChunkTypes(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);
  const types: string[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    types.push(String.fromCharCode(bytes[offset + 4], bytes[offset + 5], bytes[offset + 6], bytes[offset + 7]));
    offset += 12 + length;
  }
  return types;
}

/* ── JPEG: only the two decoder blocks survive under APP0 / APP14 ── */

describe('stripJpegMetadata keeps APP0 and APP14 only when they are the decoder blocks', () => {
  const jfif = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const jfxx = segment(0xe0, [...ascii('JFXX'), 0, 0x10, 0xff, 0xd8, 0xff, 0xd9]);
  const vendorApp0 = segment(0xe0, [...ascii('AVI1'), 0, 0, 0]);
  const adobe = segment(0xee, [...ascii('Adobe'), 0, 100, 0, 0, 0, 0, 1]);
  const vendorApp14 = segment(0xee, [...ascii('Foo'), 0, 1, 2, 3]);
  const dqt = segment(0xdb, [0, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];

  it('drops a JFXX thumbnail — the picture again, in small — and a vendor APP0', () => {
    const output = stripJpeg(jpeg(jfif, jfxx, vendorApp0, dqt, sof, sos, scan));
    expect(jpegMarkers(output)).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
    // The surviving APP0 is the JFIF one.
    const bytes = new Uint8Array(output);
    expect(String.fromCharCode(...bytes.subarray(6, 10))).toBe('JFIF');
  });

  it('keeps the Adobe APP14 (the colour transform flag) and drops any other APP14', () => {
    const output = stripJpeg(jpeg(jfif, dqt, vendorApp14, adobe, sof, sos, scan));
    expect(jpegMarkers(output)).toEqual([0xe0, 0xdb, 0xee, 0xc0, 0xda]);
    const bytes = new Uint8Array(output);
    const app14 = bytes.indexOf(0xee, 2);
    expect(String.fromCharCode(...bytes.subarray(app14 + 3, app14 + 8))).toBe('Adobe');
  });
});

/* ── JPEG: a keep-list too ─────────────────────────────────── */

describe('stripJpegMetadata copies only what a decoder reads', () => {
  const jfif = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const dqt = segment(0xdb, [0, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
  const dht = segment(0xc4, [0, ...new Array(16).fill(0)]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];

  it('a JFIF thumbnail does not survive: APP0 is cut to its fixed part and says 0×0', () => {
    /*
     * JFIF 1.02 lets APP0 carry an uncompressed RGB thumbnail after its 14 fixed bytes — the
     * picture again, in small, as the JFXX one. The block was kept whole by its identifier.
     */
    const thumbnail = ascii('SECRETSECRET'); // 2×2 pixels, 3 bytes each
    const withThumbnail = segment(0xe0, [...ascii('JFIF'), 0, 1, 2, 1, 0, 72, 0, 72, 2, 2, ...thumbnail]);
    const output = new Uint8Array(stripJpeg(jpeg(withThumbnail, dqt, sof, dht, sos, scan)));
    const app0 = jpegSegments(output.buffer)[0][1];
    // Version, units and density as they were; the thumbnail size is zero and nothing follows it.
    expect(Array.from(app0)).toEqual([0xff, 0xe0, 0, 16, ...ascii('JFIF'), 0, 1, 2, 1, 0, 72, 0, 72, 0, 0]);
    expect(String.fromCharCode(...output)).not.toContain('SECRET');
    expect(output.length).toBe(new Uint8Array(jpeg(jfif, dqt, sof, dht, sos, scan)).length);
    // Padding after the fixed part goes the same way, whatever the size fields say.
    const padded = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0, ...ascii('hidden note')]);
    expect(new Uint8Array(stripJpeg(jpeg(padded, dqt, sof, dht, sos, scan)))).toEqual(
      new Uint8Array(jpeg(jfif, dqt, sof, dht, sos, scan))
    );
    // A «JFIF» block shorter than the standard's fixed part is not one a decoder recognises.
    const short = segment(0xe0, [...ascii('JFIF'), 0, 1, 1]);
    expect(jpegMarkers(stripJpeg(jpeg(short, dqt, sof, dht, sos, scan)))).toEqual([0xdb, 0xc0, 0xc4, 0xda]);
  });

  it('an Adobe APP14 is cut to its 12 fixed bytes, the colour transform among them', () => {
    const adobe = segment(0xee, [...ascii('Adobe'), 0, 100, 0x80, 0, 0, 0, 2, ...ascii('extra')]);
    const output = stripJpeg(jpeg(jfif, adobe, dqt, sof, dht, sos, scan));
    const app14 = jpegSegments(output).find(([marker]) => marker === 0xee)![1];
    expect(Array.from(app14)).toEqual([0xff, 0xee, 0, 14, ...ascii('Adobe'), 0, 100, 0x80, 0, 0, 0, 2]);
  });

  it('reserved and unknown segments do not survive, whatever they carry', () => {
    // The drop-list named COM and APP1–APP13, APP15; these went through with their payload.
    const payload = ascii('Jane Doe, 12 Example Street');
    const unknown = [0x02, 0x4f, 0xbf, 0xc8, 0xf0, 0xf7, 0xfd].map((marker) => segment(marker, payload));
    const named = [0xe1, 0xe2, 0xe3, 0xec, 0xed, 0xef, 0xfe].map((marker) => segment(marker, payload));
    const output = new Uint8Array(stripJpeg(jpeg(jfif, ...unknown, dqt, ...named, sof, dht, sos, scan)));
    expect(output).toEqual(new Uint8Array(jpeg(jfif, dqt, sof, dht, sos, scan)));
    expect(String.fromCharCode(...output)).not.toContain('Jane');
  });

  it('keeps every segment a decoder may need, of every JPEG process', () => {
    // SOF0–SOF15 without the reserved 0xC8 (the range holds DHT 0xC4 and DAC 0xCC), then
    // DQT, DNL, DRI, DHP, EXP; TEM and the restart markers stand alone.
    const frames = [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf];
    const tables = [0xc4, 0xcc, 0xdb, 0xdc, 0xdd, 0xde, 0xdf];
    const input = jpeg(
      ...[...frames, ...tables].map((marker) => segment(marker, [1, 2, 3, 4])),
      [0xff, 0x01],
      sos,
      [0x11, 0xff, 0xd0, 0x22, 0xff, 0xd7, 0x33, 0xff, 0x00, 0xff, 0xd9]
    );
    expect(new Uint8Array(stripJpeg(input))).toEqual(new Uint8Array(input));
  });

  it('a real photo: every scan byte is the same before and after, and only metadata is gone', () => {
    // The sample photo of the page: EXIF in APP1, an ICC profile in APP2, a restart interval.
    const file = readFileSync(path.resolve(__dirname, '../../../public/images/demo.jpg'));
    const input = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
    const before = jpegSegments(input);
    const after = jpegSegments(stripJpeg(input));
    expect(before.map(([marker]) => marker)).toEqual(expect.arrayContaining([0xe1, 0xe2, 0xdd, 0xda]));
    const isMetadata = (marker: number) => marker === 0xfe || (marker >= 0xe1 && marker <= 0xef && marker !== 0xee);
    const expected = before.filter(([marker]) => !isMetadata(marker));
    expect(after.map(([marker]) => marker)).toEqual(expected.map(([marker]) => marker));
    after.forEach(([, bytes], index) => {
      expect(Buffer.compare(bytes, expected[index][1])).toBe(0);
    });
    const scans = after.filter(([marker]) => marker === 0xda);
    expect(scans).toHaveLength(1);
    expect(scans[0][1].length).toBeGreaterThan(400_000);
  });

  it('a progressive JPEG survives: SOF2, ten scans and the tables between them, byte for byte', () => {
    /*
     * 24×16, written by Pillow with `progressive=True`, an EXIF block (ImageDescription and
     * Model) and a comment. A progressive file is the one where a keep-list can break the
     * picture: its Huffman tables sit between the scans, after the first SOS.
     */
    const input = Uint8Array.from(atob(PROGRESSIVE_JPEG), (c) => c.charCodeAt(0)).buffer;
    const before = jpegSegments(input);
    const markers = before.map(([marker]) => marker);
    expect(markers).toContain(0xc2);
    expect(markers.filter((marker) => marker === 0xda)).toHaveLength(10);
    expect(markers.indexOf(0xc4, markers.indexOf(0xda))).toBeGreaterThan(0);
    const output = stripJpeg(input);
    const expected = before.filter(([marker]) => marker !== 0xe1 && marker !== 0xfe);
    expect(expected).toHaveLength(before.length - 2);
    expect(new Uint8Array(output)).toEqual(
      new Uint8Array([0xff, 0xd8, ...expected.flatMap(([, bytes]) => Array.from(bytes))])
    );
    const text = String.fromCharCode(...new Uint8Array(output));
    expect(text).not.toContain('Jane Doe');
    expect(text).not.toContain('made by hand');
  });
});

const PROGRESSIVE_JPEG =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/4QBYRXhpZgAATU0AKgAAAAgAAgEOAAIAAAAeAAAAJgEQAAIAAAAMAAAARAAAAABKYW5lIERvZSBhdCAxMiBFeGFtcGxlIFN0cmVldABUZXN0IENhbWVyYQD//gAObWFkZSBieSBoYW5k/9sAQwAGBAUGBQQGBgUGBwcGCAoQCgoJCQoUDg8MEBcUGBgXFBYWGh0lHxobIxwWFiAsICMmJykqKRkfLTAtKDAlKCko/9sAQwEHBwcKCAoTCgoTKBoWGigoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgo/8IAEQgAEAAYAwEiAAIRAQMRAf/EABYAAQEBAAAAAAAAAAAAAAAAAAUABv/EABYBAQEBAAAAAAAAAAAAAAAAAAQBBv/aAAwDAQACEAMQAAABxKj6lIBbKTpP/8QAGBAAAwEBAAAAAAAAAAAAAAAAAAMEAhH/2gAIAQEAAQUCXOLnFzi5xc5ifh//xAAZEQACAwEAAAAAAAAAAAAAAAAAAQIDBQT/2gAIAQMBAT8B5NIp0G4n/8QAGhEAAgIDAAAAAAAAAAAAAAAAAQMAAgQhgf/aAAgBAgEBPwFTIctS9XsB2f/EABQQAQAAAAAAAAAAAAAAAAAAACD/2gAIAQEABj8CX//EABgQAAMBAQAAAAAAAAAAAAAAAAABYREh/9oACAEBAAE/IYkSJEiKTWuH/9oADAMBAAIAAwAAABAf/wD/xAAYEQACAwAAAAAAAAAAAAAAAAAAAREhMf/aAAgBAwEBPxDKxIhn/8QAGBEBAQADAAAAAAAAAAAAAAAAAQARUbH/2gAIAQIBAT8QjGrHYOt//8QAGBAAAwEBAAAAAAAAAAAAAAAAADHBARH/2gAIAQEAAT8QXIuRci5FycDsw94f/9k=';

/* ── PNG: a keep-list, not a drop-list ──────────────────────── */

describe('stripPngMetadata keeps only what a decoder needs', () => {
  const ihdr = chunk('IHDR', [0, 0, 0, 1, 0, 0, 0, 1, 8, 2, 0, 0, 0]);
  const idat = chunk('IDAT', [1, 2, 3]);
  const iend = chunk('IEND', []);

  it('drops a Content Credentials manifest (caBX) and a private chunk nobody has heard of', () => {
    /*
     * The drop-list it used to be knew tEXt, iCCP and eXIf but not caBX, so a Firefly or
     * Photoshop PNG kept its whole manifest through the «metadata only» export while exifr,
     * which does not read caBX, reported 0 fields left.
     */
    const input = png(
      ihdr,
      chunk('caBX', ascii('jumb...manifest')),
      chunk('prVW', [9, 9]),
      chunk('tEXt', ascii('parameters\0a prompt')),
      idat,
      iend
    );
    expect(pngChunkTypes(stripPng(input))).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('a PNG cut inside IDAT loses its text chunks and keeps the rows that arrived', () => {
    /*
     * A browser decodes such a file and draws it as far as it goes; the stripper met the chunk
     * that runs past the end and handed the whole input back, and the export downloaded the
     * original — `Author`, `Comment` and all — under «осталось 0».
     */
    const whole = new Uint8Array(
      png(
        ihdr,
        chunk('tEXt', ascii('Author\0Jane Doe')),
        chunk('iTXt', ascii('Comment\0\0\0\0\x0012 Example Street')),
        chunk('zTXt', ascii('Note\0\0abc')),
        chunk('eXIf', [0x49, 0x49, 0x2a, 0]),
        chunk('IDAT', new Array(64).fill(7)),
        iend
      )
    );
    const cut = whole.slice(0, whole.length - iend.length - 20); // inside IDAT: no CRC, no IEND
    const output = new Uint8Array(stripPng(cut.buffer));
    const text = String.fromCharCode(...output);
    expect(text).not.toContain('Jane Doe');
    expect(text).not.toContain('Example Street');
    expect(text).not.toContain('tEXt');
    // The header and what there is of IDAT, to the last byte of the file.
    const idatAt = text.indexOf('IDAT') - 4;
    expect(Array.from(output.subarray(0, idatAt))).toEqual([...PNG_SIGNATURE, ...ihdr]);
    expect(Array.from(output.subarray(idatAt))).toEqual(Array.from(cut.subarray(cut.length - (64 - 16 + 8))));
  });

  it('keeps the rendering chunks: transparency, gamma, colour space, physical size, animation', () => {
    const input = png(
      ihdr,
      chunk('gAMA', [0, 1, 0, 0]),
      chunk('cHRM', new Array(32).fill(0)),
      chunk('sRGB', [0]),
      chunk('pHYs', [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]),
      chunk('tRNS', [0, 0]),
      chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]),
      chunk('iCCP', ascii('profile\0')),
      idat,
      iend
    );
    expect(pngChunkTypes(stripPng(input))).toEqual([
      'IHDR',
      'gAMA',
      'cHRM',
      'sRGB',
      'pHYs',
      'tRNS',
      'acTL',
      'IDAT',
      'IEND'
    ]);
  });
});

/* ── the container is what the bytes say ──────────────────── */

describe('stripContainerMetadata reads the format from the bytes', () => {
  it('a JPEG saved as .png is still stripped as a JPEG', async () => {
    const exif = segment(0xe1, [...ascii('Exif'), 0, 0, 0x49, 0x49, 0x2a, 0]);
    const dqt = segment(0xdb, [0, ...new Array(64).fill(1)]);
    const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
    const input = jpeg(exif, dqt, sos, [0x12, 0xff, 0xd9]);
    const out = await stripContainerMetadata(new Blob([input], { type: 'image/png' }));
    expect(out.type).toBe('image/jpeg');
    expect(jpegMarkers(await out.arrayBuffer())).toEqual([0xdb, 0xda]);
  });

  it('a file that is neither is returned untouched', async () => {
    const webp = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])], {
      type: 'image/jpeg'
    });
    expect(await stripContainerMetadata(webp)).toBe(webp);
    expect(sniffContainer(new Uint8Array([0x52, 0x49, 0x46, 0x46]))).toBeNull();
    expect(sniffContainer(new Uint8Array([0xff, 0xd8, 0xff]))).toBe('image/jpeg');
    expect(sniffContainer(new Uint8Array(PNG_SIGNATURE))).toBe('image/png');
  });
});
