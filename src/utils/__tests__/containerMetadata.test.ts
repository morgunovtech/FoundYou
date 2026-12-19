import { describe, expect, it } from 'vitest';
import { rewriteContainer, stripContainerMetadata, stripJpegMetadata, stripPngMetadata } from '../containerMetadata';

/** The rewritten file; a test that expects a rewrite fails here when there was none. */
function rewritten(output: ArrayBuffer | null): ArrayBuffer {
  if (!output) throw new Error('the container was not rewritten');
  return output;
}
const stripJpeg = (input: ArrayBuffer) => rewritten(stripJpegMetadata(input));
const stripPng = (input: ArrayBuffer) => rewritten(stripPngMetadata(input));

function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
}

function jpeg(...segments: number[][]): ArrayBuffer {
  return new Uint8Array([0xff, 0xd8, ...segments.flat()]).buffer;
}

function markers(buffer: ArrayBuffer): number[] {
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

describe('stripJpegMetadata', () => {
  const app0 = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const app1Exif = segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0]);
  const app2Icc = segment(0xe2, [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0, 1, 1, 9, 9]);
  const app13Iptc = segment(0xed, [0x50, 0x68, 0x6f, 0x74, 0x6f, 0x73, 0x68, 0x6f, 0x70]);
  const app14Adobe = segment(0xee, [0x41, 0x64, 0x6f, 0x62, 0x65, 0, 100, 0, 0, 0, 0, 1]);
  const com = segment(0xfe, [0x68, 0x69]);
  const dqt = segment(0xdb, [0, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];

  it('drops EXIF, ICC, IPTC and COM segments but keeps JFIF, Adobe, tables and the scan', () => {
    const input = jpeg(app0, app1Exif, app2Icc, app13Iptc, com, dqt, app14Adobe, sof, sos, scan);
    const output = stripJpeg(input);
    expect(markers(output)).toEqual([0xe0, 0xdb, 0xee, 0xc0, 0xda]);
    // Scan bytes (including the stuffed 0xFF00 and EOI) survive verbatim.
    const bytes = new Uint8Array(output);
    expect(Array.from(bytes.subarray(bytes.length - scan.length))).toEqual(scan);
  });

  it('drops a vendor trailer after EOI and keeps tables between the scans of a progressive file', () => {
    const trailer = [0x53, 0x45, 0x46, 0x48, 1, 2, 3, 0x53, 0x45, 0x46, 0x54];
    const withTrailer = jpeg(app0, dqt, sof, sos, scan, trailer);
    const bytes = new Uint8Array(stripJpeg(withTrailer));
    expect(Array.from(bytes.subarray(bytes.length - scan.length))).toEqual(scan);
    expect(bytes.length).toBe(new Uint8Array(jpeg(app0, dqt, sof, sos, scan)).length);
    // Progressive: scan, a DHT between scans (0xFF 0xC4 is a real marker, not stuffing), a second scan, EOI.
    const dht = segment(0xc4, [0, 1, 2, 3]);
    const firstScan = [0x12, 0xff, 0x00, 0xff, 0xd0, 0x34];
    const progressive = jpeg(app0, dqt, sof, sos, firstScan, dht, sos, [0x56, 0xff, 0xd9], trailer);
    const out = new Uint8Array(stripJpeg(progressive));
    expect(Array.from(out)).toEqual(
      Array.from(new Uint8Array(jpeg(app0, dqt, sof, sos, firstScan, dht, sos, [0x56, 0xff, 0xd9])))
    );
  });

  it('is idempotent and leaves a clean file byte-identical', () => {
    const clean = jpeg(app0, dqt, sof, sos, scan);
    const once = stripJpeg(clean);
    expect(new Uint8Array(once)).toEqual(new Uint8Array(clean));
    expect(new Uint8Array(stripJpeg(once))).toEqual(new Uint8Array(clean));
  });

  it('answers null — never the input — for what is not a JPEG or cannot be walked to the end', () => {
    // The input used to come back untouched, and the «metadata only» export downloaded it as clean.
    const notJpeg = new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer;
    expect(stripJpegMetadata(notJpeg)).toBeNull();
    // A segment longer than the file.
    const truncated = new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0x10, 0x00, 1, 2]).buffer;
    expect(stripJpegMetadata(truncated)).toBeNull();
    // A byte that is not a marker where one is expected, with EXIF before it.
    const stray = new Uint8Array([0xff, 0xd8, ...app1Exif, 0x00, ...dqt, ...sof, ...sos, ...scan]).buffer;
    expect(stripJpegMetadata(stray)).toBeNull();
    // A length field below 2, and a marker with no room for its length.
    expect(stripJpegMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xdb, 0x00, 0x01, 0, 0]).buffer)).toBeNull();
    expect(stripJpegMetadata(new Uint8Array([0xff, 0xd8, ...app0, 0xff, 0xdb, 0x00]).buffer)).toBeNull();
  });

  it('a JPEG cut short inside its scan is still rewritten: the metadata goes, the scan stays as far as it came', () => {
    const cutScan = [0x12, 0x34, 0xff, 0x00];
    const output = new Uint8Array(stripJpeg(jpeg(app0, app1Exif, com, dqt, sof, sos, cutScan)));
    expect(output).toEqual(new Uint8Array(jpeg(app0, dqt, sof, sos, cutScan)));
  });

  it('progressive JPEG: scans stay verbatim, a metadata segment between two scans is dropped', () => {
    const scan1 = [0x11, 0x22, 0xff, 0x00, 0x33];
    const sos2 = segment(0xda, [1, 1, 0, 1, 5, 0]);
    const scan2 = [0x44, 0x55, 0xff, 0xd9];
    // Inside entropy-coded data 0xFF is always stuffed, so an 0xFF 0xE1 pair after a scan is a
    // real APP1 segment between scans (where an editor may leave one) and is stripped like any other.
    const input = jpeg(app0, app1Exif, dqt, sof, [...sos, ...scan1, ...app1Exif, ...sos2, ...scan2]);

    const output = new Uint8Array(stripJpeg(input));
    expect(output).toEqual(new Uint8Array([0xff, 0xd8, ...app0, ...dqt, ...sof, ...sos, ...scan1, ...sos2, ...scan2]));
    expect(markers(output.buffer)).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
  });

  it('skips 0xFF fill bytes between segments', () => {
    const input = new Uint8Array([0xff, 0xd8, 0xff, ...app0, 0xff, 0xff, ...dqt, ...sof, ...sos, ...scan]).buffer;
    const output = stripJpeg(input);
    expect(markers(output)).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
    expect(output.byteLength).toBe(input.byteLength - 3);
  });

  it('a file that ends without SOS keeps its remaining segments', () => {
    const headerOnly = jpeg(app0, app1Exif, dqt, sof);
    expect(markers(stripJpeg(headerOnly))).toEqual([0xe0, 0xdb, 0xc0]);
  });
});

function chunk(type: string, data: number[]): number[] {
  const length = data.length;
  return [
    (length >>> 24) & 0xff,
    (length >>> 16) & 0xff,
    (length >>> 8) & 0xff,
    length & 0xff,
    ...Array.from(type, (c) => c.charCodeAt(0)),
    ...data,
    0,
    0,
    0,
    0 // crc placeholder: the stripper copies chunks verbatim and never validates it
  ];
}

function pngTypes(buffer: ArrayBuffer): string[] {
  const bytes = new Uint8Array(buffer);
  const types: string[] = [];
  let offset = 8;
  while (offset + 12 <= bytes.length) {
    const length = (bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3];
    types.push(String.fromCharCode(...bytes.subarray(offset + 4, offset + 8)));
    offset += 12 + length;
  }
  return types;
}

describe('stripPngMetadata', () => {
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  it('drops iCCP, text and eXIf chunks and keeps rendering chunks in order', () => {
    const input = new Uint8Array([
      ...signature,
      ...chunk('IHDR', new Array(13).fill(0)),
      ...chunk('iCCP', [0x73, 0, 0, 1, 2, 3]),
      ...chunk('sRGB', [0]),
      ...chunk('tEXt', [0x70, 0x61, 0x72, 0x61, 0x6d, 0x73, 0, 0x41]),
      ...chunk('iTXt', [0x43, 0, 0, 0, 0, 0x42]),
      ...chunk('pHYs', [0, 0, 0x0b, 0x13, 0, 0, 0x0b, 0x13, 1]),
      ...chunk('eXIf', [0x49, 0x49, 0x2a, 0]),
      ...chunk('IDAT', [1, 2, 3, 4]),
      ...chunk('tIME', [7, 0xe6, 6, 14, 18, 30, 12]),
      ...chunk('IEND', [])
    ]).buffer;
    const output = stripPng(input);
    expect(pngTypes(output)).toEqual(['IHDR', 'sRGB', 'pHYs', 'IDAT', 'IEND']);
  });

  it('answers null for what does not start with the PNG signature', () => {
    expect(stripPngMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]).buffer)).toBeNull();
    expect(stripPngMetadata(new Uint8Array(signature.slice(0, 7)).buffer)).toBeNull();
  });

  it('handles zero-length chunks: empty metadata is dropped, empty rendering chunks are kept', () => {
    const input = new Uint8Array([
      ...signature,
      ...chunk('IHDR', new Array(13).fill(0)),
      ...chunk('tEXt', []),
      ...chunk('IDAT', []),
      ...chunk('tIME', []),
      ...chunk('IDAT', [9]),
      ...chunk('IEND', [])
    ]).buffer;
    const output = stripPng(input);
    expect(pngTypes(output)).toEqual(['IHDR', 'IDAT', 'IDAT', 'IEND']);
    // Two empty chunks removed: 12 header/crc bytes each.
    expect(output.byteLength).toBe(input.byteLength - 2 * 12);
  });

  it('never hands the input back once the signature matched: a chunk that overruns the file ends the walk', () => {
    const ihdr = chunk('IHDR', new Array(13).fill(0));
    const text = chunk('tEXt', [0x41, 0x75, 0x74, 0x68, 0x6f, 0x72, 0, 0x4a, 0x61, 0x6e, 0x65]);
    const ascii = (value: string) => Array.from(value, (c) => c.charCodeAt(0));
    // Cut inside IDAT — a browser draws the rows that arrived. The whole file, text included,
    // used to be returned as it was; now the text goes and the part of IDAT that is there stays.
    const cutIdat = [0, 0, 1, 0, ...ascii('IDAT'), 1, 2, 3, 4];
    const input = new Uint8Array([...signature, ...ihdr, ...text, ...cutIdat]).buffer;
    const output = stripPng(input);
    expect(output).not.toBe(input);
    expect(new Uint8Array(output)).toEqual(new Uint8Array([...signature, ...ihdr, ...cutIdat]));
    // Cut inside a chunk that is not on the keep-list: what there is of it is dropped too.
    const cutText = [0, 0, 1, 0, ...ascii('tEXt'), 0x41, 0x75, 0x74, 0x68];
    expect(new Uint8Array(stripPng(new Uint8Array([...signature, ...ihdr, ...cutText]).buffer))).toEqual(
      new Uint8Array([...signature, ...ihdr])
    );
    // A length with the top bit set is a length past the end of any file, not a negative number.
    const huge = [0xff, 0xff, 0xff, 0xff, ...ascii('zTXt'), 1, 2, 3];
    expect(new Uint8Array(stripPng(new Uint8Array([...signature, ...ihdr, ...huge]).buffer))).toEqual(
      new Uint8Array([...signature, ...ihdr])
    );
  });

  it('stops at IEND and drops whatever follows it', () => {
    const trailer = [0xde, 0xad, 0xbe, 0xef];
    const clean = [...signature, ...chunk('IHDR', new Array(13).fill(0)), ...chunk('IEND', [])];
    const input = new Uint8Array([...clean, ...trailer]).buffer;
    expect(new Uint8Array(stripPng(input))).toEqual(new Uint8Array(clean));
    // A tail too short to name a chunk is not part of the picture: it used to be kept.
    const ihdrOnly = [...signature, ...chunk('IHDR', new Array(13).fill(0))];
    const cut = new Uint8Array([...ihdrOnly, 1, 2, 3]).buffer;
    expect(new Uint8Array(stripPng(cut))).toEqual(new Uint8Array(ihdrOnly));
  });
});

describe('stripContainerMetadata', () => {
  const app0 = segment(0xe0, [0x4a, 0x46, 0x49, 0x46, 0x00, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
  const app1Exif = segment(0xe1, [0x45, 0x78, 0x69, 0x66, 0, 0, 0x49, 0x49, 0x2a, 0]);
  const app2Icc = segment(0xe2, [0x49, 0x43, 0x43, 0x5f, 0x50, 0x52, 0x4f, 0x46, 0x49, 0x4c, 0x45, 0, 1, 1, 9, 9]);
  const dqt = segment(0xdb, [0, ...new Array(64).fill(1)]);
  const sof = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
  const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
  const scan = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];
  const signature = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

  it('returns the same Blob instance for image/webp and other types it does not rewrite', async () => {
    const webp = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])], {
      type: 'image/webp'
    });
    expect(await stripContainerMetadata(webp)).toBe(webp);
    const gif = new Blob([new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39, 0x61])], { type: 'image/gif' });
    expect(await stripContainerMetadata(gif)).toBe(gif);
    // The container is read from the bytes: a JPEG with no declared type is still a JPEG.
    const untyped = new Blob([new Uint8Array([0xff, 0xd8, ...app0])]);
    const output = await stripContainerMetadata(untyped);
    expect(output.type).toBe('image/jpeg');
    expect(output.size).toBe(untyped.size);
  });

  it('rewriteContainer answers null where stripContainerMetadata hands the file back', async () => {
    const webp = new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])]);
    expect(await rewriteContainer(webp)).toBeNull();
    // A JPEG the walk cannot follow: null for the «metadata only» export, which re-encodes instead.
    const broken = new Blob([new Uint8Array([0xff, 0xd8, ...app1Exif, 0x00, ...dqt, ...sof, ...sos, ...scan])]);
    expect(await rewriteContainer(broken)).toBeNull();
    expect(await stripContainerMetadata(broken)).toBe(broken);
    const whole = await rewriteContainer(new Blob([jpeg(app0, app1Exif, dqt, sof, sos, scan)]));
    expect(whole?.type).toBe('image/jpeg');
    expect(markers(await whole!.arrayBuffer())).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
  });

  it('rewrites a JPEG blob without its metadata segments and keeps the type', async () => {
    const blob = new Blob([jpeg(app0, app1Exif, app2Icc, dqt, sof, sos, scan)], { type: 'image/jpeg' });
    const output = await stripContainerMetadata(blob);
    expect(output).not.toBe(blob);
    expect(output.type).toBe('image/jpeg');
    expect(output.size).toBe(blob.size - app1Exif.length - app2Icc.length);
    expect(markers(await output.arrayBuffer())).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
  });

  it('rewrites a PNG blob without its metadata chunks', async () => {
    const blob = new Blob(
      [
        new Uint8Array([
          ...signature,
          ...chunk('IHDR', new Array(13).fill(0)),
          ...chunk('iCCP', [1, 2, 3]),
          ...chunk('IDAT', [1]),
          ...chunk('IEND', [])
        ])
      ],
      { type: 'image/png' }
    );
    const output = await stripContainerMetadata(blob);
    expect(output).not.toBe(blob);
    expect(output.type).toBe('image/png');
    expect(pngTypes(await output.arrayBuffer())).toEqual(['IHDR', 'IDAT', 'IEND']);
  });

  it('trusts the bytes over the declared container', async () => {
    /*
     * A JPEG saved as `.png` used to reach the PNG stripper, which found no signature and handed
     * the file back with every field in place while the summary said «Файл готов».
     */
    const mislabeled = new Blob([new Uint8Array(signature)], { type: 'image/jpeg' });
    expect((await stripContainerMetadata(mislabeled)).type).toBe('image/png');
    const alsoMislabeled = new Blob([jpeg(app0, app1Exif, dqt, sof, sos, scan)], { type: 'image/png' });
    const output = await stripContainerMetadata(alsoMislabeled);
    expect(output.type).toBe('image/jpeg');
    expect(markers(await output.arrayBuffer())).toEqual([0xe0, 0xdb, 0xc0, 0xda]);
  });
});
