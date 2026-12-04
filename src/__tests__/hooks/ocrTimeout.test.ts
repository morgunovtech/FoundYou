// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BasicFileInfo } from '../../types/metadata';
import type { OCRResult, RecognizedPage } from '../../hooks/useOCR';

/*
 * A reading that never comes back. The run is the real one — its queue, its singleton worker, its
 * passes — and only the engine is the test's: `tesseract.js` hands out workers whose `recognize`
 * answers from a script, and one answer of the script is a promise that never settles.
 */
const engine = vi.hoisted(() => {
  type Say = (message: { status: string; progress: number }) => void;
  type Answer = (say: Say) => Promise<{ data: unknown }>;
  return {
    /** What each `recognize` call answers, in order; past the end, an empty page. */
    answers: [] as Answer[],
    created: [] as { recognize: ReturnType<typeof vi.fn>; terminate: ReturnType<typeof vi.fn> }[],
    recognized: 0
  };
});

vi.mock('tesseract.js', () => ({
  createWorker: async (
    _langs: string,
    _oem: number,
    options: { logger: (message: { status: string; progress: number }) => void }
  ) => {
    const worker = {
      setParameters: async () => undefined,
      recognize: vi.fn(() => {
        const answer = engine.answers[engine.recognized];
        engine.recognized += 1;
        return answer ? answer(options.logger) : Promise.resolve({ data: { blocks: [] } });
      }),
      terminate: vi.fn(async () => undefined)
    };
    engine.created.push(worker);
    return worker;
  }
}));

const never = () => new Promise<never>(() => undefined);
/** Says nothing for `ms`, then answers. */
const after = (ms: number, data: unknown) => () =>
  new Promise<{ data: unknown }>((resolve) => setTimeout(() => resolve({ data }), ms));
/**
 * Reads for `ms` and reports its progress every `every` ms, as the engine does on a long page;
 * then puts the answer together for `tail` ms without a word — or never answers.
 */
const reading =
  (ms: number, every: number, data: unknown, tail = 0) =>
  (say: (message: { status: string; progress: number }) => void) =>
    new Promise<{ data: unknown }>((resolve) => {
      let spent = 0;
      const timer = setInterval(() => {
        spent += every;
        say({ status: 'recognizing text', progress: Math.min(1, spent / ms) });
        if (spent < ms) return;
        clearInterval(timer);
        if (tail === 0) resolve({ data });
        else if (Number.isFinite(tail)) setTimeout(() => resolve({ data }), tail);
      }, every);
    });

const word = (text: string, x0: number, y0: number) => ({
  text,
  confidence: 95,
  bbox: { x0, y0, x1: x0 + 20 * text.length, y1: y0 + 40 }
});
/** A page of text: enough words that the run stops after the first reading. */
const DOCUMENT = {
  blocks: [
    {
      paragraphs: [
        {
          lines: Array.from({ length: 12 }, (_, i) => ({
            confidence: 95,
            words: [word(`слово${i}`, 100, 100 + i * 60)]
          }))
        }
      ]
    }
  ]
} as unknown as RecognizedPage;
const SIGN = {
  blocks: [{ paragraphs: [{ lines: [{ confidence: 95, words: [word('улица', 300, 300), word('Навои', 420, 300)] }] }] }]
} as unknown as RecognizedPage;

const photo = (name: string) =>
  ({ file: new File(['photo'], name), width: 2000, height: 1500 }) as unknown as BasicFileInfo;

/** Node has no decoder: every picture «loads» at once, and with no canvas the run reads the file itself. */
class LoadedImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  naturalWidth = 2000;
  naturalHeight = 1500;
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

function setters() {
  return {
    setProgress: vi.fn(),
    setResult: vi.fn<(result: OCRResult | null) => void>(),
    setError: vi.fn(),
    setLoading: vi.fn()
  };
}

describe('runOCR — a reading that never comes back', () => {
  beforeEach(() => {
    // The worker and the queue are one per module: each case starts with its own.
    vi.resetModules();
    engine.answers = [];
    engine.created = [];
    engine.recognized = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance'] });
    vi.stubGlobal('Image', LoadedImage);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('ends the run with `ocr-timeout` and terminates the worker', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [never];
    const set = setters();

    void runOCR(photo('hung.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS - 5_000);
    expect(set.setLoading).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(10_000);
    expect(set.setError).toHaveBeenCalledWith('ocr-timeout');
    expect(set.setLoading).toHaveBeenCalledWith(false);
    expect(set.setResult).not.toHaveBeenCalled();
    expect(engine.created).toHaveLength(1);
    expect(engine.created[0].terminate).toHaveBeenCalledTimes(1);
  });

  it('lets the next photo be read, by a fresh worker', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [never, async () => ({ data: DOCUMENT })];
    const hung = setters();
    const next = setters();

    // As a batch export does it: the photo with the hung reading leaves the page, the next is opened.
    const first = { cancelled: false, started: true };
    void runOCR(photo('hung.jpg'), first, hung);
    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS + 5_000);
    first.cancelled = true;
    void runOCR(photo('next.jpg'), { cancelled: false, started: true }, next);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(engine.created).toHaveLength(2);
    expect(engine.created[1].recognize).toHaveBeenCalledTimes(1);
    expect(next.setResult.mock.calls[0]?.[0]?.regions).toHaveLength(12);
    expect(next.setError).not.toHaveBeenCalled();
    expect(next.setLoading).toHaveBeenCalledWith(false);
  });

  it('a photo opened while the reading hangs is read once the limit has passed', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [never, async () => ({ data: DOCUMENT })];
    const hung = setters();
    const next = setters();

    const first = { cancelled: false, started: true };
    void runOCR(photo('hung.jpg'), first, hung);
    await vi.advanceTimersByTimeAsync(5_000);
    // The reader opens another photo: its reading waits in the queue behind the hung one.
    first.cancelled = true;
    void runOCR(photo('next.jpg'), { cancelled: false, started: true }, next);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(next.setResult).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS);
    expect(next.setResult.mock.calls[0]?.[0]?.regions).toHaveLength(12);
    // The photo that is no longer on the page writes nothing.
    expect(hung.setError).not.toHaveBeenCalled();
    expect(hung.setLoading).not.toHaveBeenCalled();
  });

  it('does not cut a reading many times longer than the limit while the engine reports progress', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    // A dense page on a slow phone: ten limits long, a message every third of a limit.
    engine.answers = [reading(10 * RECOGNIZE_SILENCE_LIMIT_MS, RECOGNIZE_SILENCE_LIMIT_MS / 3, DOCUMENT)];
    const set = setters();

    void runOCR(photo('dense.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(10 * RECOGNIZE_SILENCE_LIMIT_MS + 5_000);

    expect(set.setResult.mock.calls[0]?.[0]?.regions).toHaveLength(12);
    expect(set.setError).not.toHaveBeenCalled();
    expect(engine.created).toHaveLength(1);
    expect(engine.created[0].terminate).not.toHaveBeenCalled();
  });

  it('lets a reading that ran for long put its answer together in silence for as long again', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    // A dense page on a slow phone: four limits of reading, then three limits without a message.
    const ran = 4 * RECOGNIZE_SILENCE_LIMIT_MS;
    engine.answers = [reading(ran, RECOGNIZE_SILENCE_LIMIT_MS / 3, DOCUMENT, 3 * RECOGNIZE_SILENCE_LIMIT_MS)];
    const set = setters();

    void runOCR(photo('dense.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(7 * RECOGNIZE_SILENCE_LIMIT_MS + 5_000);

    expect(set.setResult.mock.calls[0]?.[0]?.regions).toHaveLength(12);
    expect(set.setError).not.toHaveBeenCalled();
    expect(engine.created[0].terminate).not.toHaveBeenCalled();
  });

  it('gives up a reading that ran for long and then hung, once it was silent for as long as it ran', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    const ran = 4 * RECOGNIZE_SILENCE_LIMIT_MS;
    engine.answers = [reading(ran, RECOGNIZE_SILENCE_LIMIT_MS / 3, DOCUMENT, Infinity)];
    const set = setters();

    void runOCR(photo('dense.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(2 * ran - 10_000);
    expect(set.setLoading).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(20_000);
    expect(set.setError).toHaveBeenCalledWith('ocr-timeout');
    expect(engine.created[0].terminate).toHaveBeenCalledTimes(1);
  });

  it('gives up a reading that reported progress and then went silent', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [
      async (say) => {
        say({ status: 'recognizing text', progress: 0.4 });
        return never();
      }
    ];
    const set = setters();

    void runOCR(photo('stuck.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS + 5_000);

    expect(set.setError).toHaveBeenCalledWith('ocr-timeout');
    expect(engine.created[0].terminate).toHaveBeenCalledTimes(1);
  });

  it('does not cut a silent reading that is still inside the limit', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [after(RECOGNIZE_SILENCE_LIMIT_MS - 5_000, DOCUMENT)];
    const set = setters();

    void runOCR(photo('slow.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS + 5_000);

    expect(set.setResult.mock.calls[0]?.[0]?.regions).toHaveLength(12);
    expect(set.setError).not.toHaveBeenCalled();
    expect(engine.created[0].terminate).not.toHaveBeenCalled();
  });

  it('gives every reading of one photo its own limit', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    // Two slow readings, each inside the limit and together well past it.
    const slow = RECOGNIZE_SILENCE_LIMIT_MS - 5_000;
    engine.answers = [after(slow, { blocks: [] }), after(slow, SIGN)];
    const set = setters();

    void runOCR(photo('sign.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(2 * RECOGNIZE_SILENCE_LIMIT_MS);

    expect(set.setResult.mock.calls[0]?.[0]?.fullText).toBe('улица Навои');
    expect(set.setResult.mock.calls[0]?.[0]?.incomplete).toBeUndefined();
    expect(set.setError).not.toHaveBeenCalled();
  });

  it('keeps the first reading and marks it incomplete when a later reading hangs', async () => {
    const { runOCR, RECOGNIZE_SILENCE_LIMIT_MS } = await import('../../hooks/useOCR');
    engine.answers = [async () => ({ data: SIGN }), never];
    const set = setters();

    void runOCR(photo('sign.jpg'), { cancelled: false, started: true }, set);
    await vi.advanceTimersByTimeAsync(RECOGNIZE_SILENCE_LIMIT_MS + 5_000);

    expect(set.setResult).toHaveBeenCalledTimes(1);
    expect(set.setResult.mock.calls[0]?.[0]?.fullText).toBe('улица Навои');
    expect(set.setResult.mock.calls[0]?.[0]?.incomplete).toBe(true);
    expect(set.setError).not.toHaveBeenCalled();
    expect(set.setLoading).toHaveBeenCalledWith(false);
    expect(engine.created[0].terminate).toHaveBeenCalledTimes(1);
    // No third reading on a fresh worker: it could wait as long again.
    expect(engine.recognized).toBe(2);
    expect(engine.created).toHaveLength(1);
  });
});
