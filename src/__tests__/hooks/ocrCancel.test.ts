// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BasicFileInfo } from '../../types/metadata';

/*
 * The straightened pass is driven without a canvas: the skew is "found", the rotation hands back
 * something with `toBlob`, and what the second recognition does is the test's own.
 */
vi.mock('../../utils/ocrDeskew', async (original) => ({
  ...(await original<typeof import('../../utils/ocrDeskew')>()),
  detectSkew: () => ({ angle: 12 }),
  rotateInPlace: () => ({ toBlob: (done: (blob: Blob | null) => void) => done(new Blob(['rotated'])) })
}));

import { runOCR, type OCRRunIO, type OCRSession, type RecognizedPage } from '../../hooks/useOCR';

const EMPTY_PAGE = { blocks: [], words: [] } as unknown as RecognizedPage;
const FILE = { file: new Blob(['photo']), width: 2000, height: 1500 } as unknown as BasicFileInfo;

function setters() {
  return { setProgress: vi.fn(), setResult: vi.fn(), setError: vi.fn(), setLoading: vi.fn() };
}

/** The first recognition finds nothing, so the run goes on to the straightened pass, which `second` plays. */
function io(second: () => Promise<RecognizedPage | null>): OCRRunIO {
  const recognize = vi.fn<OCRRunIO['recognize']>().mockResolvedValueOnce(EMPTY_PAGE).mockImplementationOnce(second);
  return {
    preprocess: async () => ({ blob: new Blob(['pre']), width: 2000, height: 1500, canvas: {} as never }),
    recognize
  };
}

describe('runOCR — the straightened pass fails', () => {
  afterEach(() => vi.restoreAllMocks());

  it('keeps the first answer when the photo is still the one on the page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session: OCRSession = { cancelled: false, started: true };
    const set = setters();

    await runOCR(
      FILE,
      session,
      set,
      io(async () => {
        throw new Error('worker died');
      })
    );

    expect(set.setResult).toHaveBeenCalledTimes(1);
    expect(set.setResult).toHaveBeenCalledWith({ fullText: '', regions: [], meanConfidence: 0 });
    expect(set.setError).not.toHaveBeenCalled();
    expect(set.setLoading).toHaveBeenCalledWith(false);
  });

  it('publishes nothing when the reader has already opened another photo', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const session: OCRSession = { cancelled: false, started: true };
    const set = setters();

    await runOCR(
      FILE,
      session,
      set,
      io(async () => {
        // The next photo's effect has run: this session is over, and its state belongs to that photo.
        session.cancelled = true;
        throw new Error('worker died');
      })
    );

    expect(set.setResult).not.toHaveBeenCalled();
    expect(set.setError).not.toHaveBeenCalled();
    expect(set.setLoading).not.toHaveBeenCalled();
  });
});
