// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BasicFileInfo } from '../../types/metadata';

/*
 * The order of the readings, without a canvas or a worker: the tilt is whatever the test says, the
 * rotation hands back something with `toBlob`, and each recognition answers from the test's script.
 */
const tilt = vi.hoisted(() => ({ coarse: 0, fine: 0 }));
vi.mock('../../utils/ocrDeskew', async (original) => ({
  ...(await original<typeof import('../../utils/ocrDeskew')>()),
  detectSkew: (_source: unknown, options?: object) => ({ angle: options ? tilt.fine : tilt.coarse }),
  rotateInPlace: () => ({ toBlob: (done: (blob: Blob | null) => void) => done(new Blob(['rotated'])) })
}));

import {
  runOCR,
  SPARSE_PASS_BELOW_WORDS,
  type OCRLayout,
  type OCRRunIO,
  type RecognizedPage,
  type WordInfo
} from '../../hooks/useOCR';

const FILE = { file: new Blob(['photo']), width: 2000, height: 1500 } as unknown as BasicFileInfo;
const PRE = new Blob(['pre']);

const word = (text: string, confidence: number, x0: number, y0: number): WordInfo => ({
  text,
  confidence,
  bbox: { x0, y0, x1: x0 + 20 * text.length, y1: y0 + 40 }
});
const page = (...lines: WordInfo[][]) =>
  ({
    blocks: [
      {
        paragraphs: [
          { lines: lines.map((words) => ({ confidence: Math.min(...words.map((w) => w.confidence)), words })) }
        ]
      }
    ]
  }) as unknown as RecognizedPage;
const EMPTY = page();
const SIGN = page([word('улица', 96, 300, 300), word('Навои', 95, 420, 300)]);
const DOCUMENT = page(
  ...Array.from({ length: SPARSE_PASS_BELOW_WORDS }, (_, i) => [word(`слово${i}`, 92, 100, 100 + i * 60)])
);

/** Plays the recognitions in order and records which picture each one read, and how. */
function script(...answers: (RecognizedPage | null)[]) {
  const calls: { straightened: boolean; layout: OCRLayout | undefined }[] = [];
  const io: OCRRunIO = {
    preprocess: async () => ({ blob: PRE, width: 2000, height: 1500, canvas: {} as never }),
    recognize: async (image, _sink, _cancelled, layout) => {
      calls.push({ straightened: image !== PRE, layout });
      return answers[calls.length - 1] ?? null;
    }
  };
  return { io, calls };
}

async function run(io: OCRRunIO) {
  const setResult = vi.fn();
  await runOCR(
    FILE,
    { cancelled: false, started: true },
    { setProgress() {}, setResult, setError() {}, setLoading() {} },
    io
  );
  return setResult.mock.calls[0]?.[0] as {
    fullText: string;
    regions: { text: string; x: number }[];
    incomplete?: boolean;
  };
}

describe('runOCR — which readings a picture gets', () => {
  afterEach(() => {
    tilt.coarse = 0;
    tilt.fine = 0;
  });

  it('reads a page of text once', async () => {
    const { io, calls } = script(DOCUMENT);
    const result = await run(io);
    expect(calls).toEqual([{ straightened: false, layout: 'page' }]);
    expect(result.regions).toHaveLength(SPARSE_PASS_BELOW_WORDS);
  });

  it('gives a level photo with few words the sparse reading and takes its words', async () => {
    const { io, calls } = script(EMPTY, SIGN);
    const result = await run(io);
    expect(calls).toEqual([
      { straightened: false, layout: 'page' },
      { straightened: false, layout: 'sparse' }
    ]);
    expect(result.fullText).toBe('улица Навои');
  });

  it('asks the small-print look when the default one says «straight», and reads the straightened page', async () => {
    tilt.fine = -11;
    const { io, calls } = script(EMPTY, DOCUMENT);
    const result = await run(io);
    expect(calls).toEqual([
      { straightened: false, layout: 'page' },
      { straightened: true, layout: 'page' }
    ]);
    expect(result.regions).toHaveLength(SPARSE_PASS_BELOW_WORDS);
  });

  it('with a tilt and no page words, reads both frames sparsely and keeps the surer', async () => {
    tilt.coarse = -15;
    const misread = page([word('на', 91, 300, 300), word('boy', 62, 420, 300), word('chag', 61, 520, 300)]);
    const { io, calls } = script(EMPTY, EMPTY, SIGN, misread);
    const result = await run(io);
    expect(calls).toEqual([
      { straightened: false, layout: 'page' },
      { straightened: true, layout: 'page' },
      { straightened: true, layout: 'sparse' },
      { straightened: false, layout: 'sparse' }
    ]);
    expect(result.fullText).toBe('улица Навои');
    // Read on the straightened copy, reported where the words sit in the photo as shot.
    expect(result.regions[0].x).not.toBe(300);
  });

  it('keeps the frame as shot when the measured tilt was not the writing’s', async () => {
    tilt.coarse = 7;
    const { io } = script(EMPTY, EMPTY, EMPTY, SIGN);
    const result = await run(io);
    expect(result.fullText).toBe('улица Навои');
    expect(result.regions[0].x).toBe(300);
  });

  it('marks the answer incomplete when the sparse reading threw: «no text» is then unproven', async () => {
    const { io } = script(EMPTY);
    const recognize = io.recognize;
    io.recognize = async (image, sink, cancelled, layout) => {
      if (layout === 'sparse') throw new Error('worker gone');
      return recognize(image, sink, cancelled, layout);
    };
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const result = await run(io);
    warn.mockRestore();
    expect(result.regions).toHaveLength(0);
    expect(result.incomplete).toBe(true);
  });

  it('leaves a completed answer unmarked', async () => {
    const { io } = script(EMPTY, EMPTY);
    expect((await run(io)).incomplete).toBeUndefined();
  });
});
