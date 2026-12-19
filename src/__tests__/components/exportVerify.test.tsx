// @vitest-environment happy-dom
import { deflateSync } from 'node:zlib';
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messages } from '../../i18n/messages';
import type { VerifyResult } from '../../types/cleanup';
import type { BasicFileInfo, StructuredMetadata } from '../../types/metadata';

/*
 * The export on the real App, to the bytes that are downloaded and the line said under them.
 * «Только метаданные» keeps the original picture bytes, so nothing but the container rewrite
 * stands between the original and the download: a file the rewrite could not handle used to be
 * downloaded as it was, under «осталось 0». These tests hold the three ways out — the rewritten
 * copy, the re-encode when the copy does not pass its check, and «проверить нельзя» — and that
 * the line of the check stays when only the language changes.
 *
 * happy-dom draws nothing: the picture loader and the canvas are stand-ins, and the «encoder»
 * answers with the bytes a test gives it.
 */

/* ── files ─────────────────────────────────────────────────── */

const ascii = (text: string) => Array.from(text, (c) => c.charCodeAt(0));
const u32 = (n: number) => [(n >>> 24) & 0xff, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
/** The CRC is not what is under test: neither the stripper nor exifr checks it. */
const chunk = (type: string, data: number[]) => [...u32(data.length), ...ascii(type), ...data, 0, 0, 0, 0];
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const IHDR = chunk('IHDR', [...u32(4), ...u32(4), 8, 2, 0, 0, 0]);
const IDAT = chunk('IDAT', Array.from(deflateSync(new Uint8Array(4 * 13))));
const IEND = chunk('IEND', []);
const AUTHOR = chunk('tEXt', ascii('Author\0Jane Doe'));
const COMMENT = chunk('tEXt', ascii('Comment\0Shot at 12 Example Street'));
const png = (...chunks: number[][]) => new Uint8Array([...PNG_SIGNATURE, ...chunks.flat()]);

const segment = (marker: number, payload: number[]) => {
  const length = payload.length + 2;
  return [0xff, marker, (length >> 8) & 0xff, length & 0xff, ...payload];
};
const JFIF = segment(0xe0, [...ascii('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0]);
const COM = segment(0xfe, ascii('Jane Doe, 12 Example Street'));
const DQT = segment(0xdb, [0, ...new Array(64).fill(1)]);
const SOF = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 0x11, 0]);
const SOS = segment(0xda, [1, 1, 0, 0, 63, 0]);
const SCAN = [0x12, 0x34, 0xff, 0x00, 0x56, 0xff, 0xd9];
const jpeg = (...parts: number[][]) => new Uint8Array([0xff, 0xd8, ...parts.flat()]);

const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]);

/* ── stand-ins ─────────────────────────────────────────────── */

const state = vi.hoisted(() => ({
  upload: [] as File[],
  /** What the canvas «encoder» answers with. */
  encoded: null as Blob | null,
  /** The type each encode was asked for. */
  encodes: [] as string[]
}));
const EMPTY = vi.hoisted(() => ({ detections: [] as never[], codes: [] as never[] }));

/** Two fields before the export: the «было» of the line. */
const METADATA = {
  groups: { exif: {}, xmp: {}, iptc: {}, icc: {}, png: { Author: 'Jane Doe', Comment: 'Shot at 12 Example Street' } },
  completeness: 0
} as unknown as StructuredMetadata;

vi.mock('../../hooks/useImageFile', async () => {
  const { useCallback, useState } = await import('react');
  return {
    MAX_FILE_SIZE_MB: 40,
    exceedsFileSizeLimit: () => false,
    useImageFile: () => {
      const [fileInfo, setFileInfo] = useState<BasicFileInfo | null>(null);
      const processFile = useCallback(async (file: File) => {
        await Promise.resolve();
        setFileInfo({
          file,
          dataUrl: `blob:test/${file.name}`,
          thumbnailUrl: `blob:test/thumb/${file.name}`,
          width: 4,
          height: 4,
          aspectRatio: 1,
          sizeBytes: file.size,
          mimeType: file.type
        });
        return { status: 'opened' };
      }, []);
      const clearFile = useCallback(() => setFileInfo(null), []);
      return { fileInfo, error: null, warning: null, loading: false, processFile, clearFile };
    }
  };
});
vi.mock('../../hooks/useExifMetadata', async (original) => {
  const actual = await original<typeof import('../../hooks/useExifMetadata')>();
  return {
    ...actual,
    useExifMetadata: (fileInfo: BasicFileInfo | null) => ({
      metadata: fileInfo ? METADATA : null,
      loading: false,
      error: null,
      settledFile: fileInfo
    })
  };
});
vi.mock('../../utils/heuristics/hashAnalyzer', () => ({
  generateFileHash: () => Promise.resolve({ sha256: '0123456789abcdef'.repeat(4), phash: null })
}));
vi.mock('../../hooks/useContentCredentials', () => {
  const none = { status: 'none', data: null };
  return { useContentCredentials: () => none };
});
vi.mock('../../hooks/useImageAnalysis', () => ({
  useImageAnalysis: (fileInfo: BasicFileInfo | null) => ({
    loading: false,
    error: null,
    detectionStatus: null,
    detections: EMPTY.detections,
    modelUnavailable: false,
    settledFile: fileInfo
  })
}));
vi.mock('../../hooks/useOCR', () => {
  const settled = { loading: false, error: null, result: null, progress: null };
  return { useOCR: () => settled };
});
vi.mock('../../hooks/useQrCodes', () => ({ useQrCodes: () => ({ codes: EMPTY.codes, loading: false }) }));
vi.mock('../../hooks/useContainerSignals', () => {
  const read = { signals: null, settled: true };
  return { useContainerRead: () => read };
});
vi.mock('../../hooks/useFrameStats', () => ({ useFrameStats: () => null }));

vi.mock('../../components/SceneBlock', () => ({ SceneBlock: () => <p data-testid="scene" /> }));
vi.mock('../../components/StoryBlock', () => ({ StoryBlock: () => null }));
// Section 03 as the page hands it its state: the result of the check, whether the summary may
// promise the original bytes, and the three controls the tests press.
vi.mock('../../components/CleanupDownloadBlock', () => ({
  CleanupDownloadBlock: (props: {
    verifyResult: VerifyResult | null;
    losslessExport: boolean;
    estimatedSize: number | null;
    onClean: () => void;
    setQualityMode: (mode: 'original') => void;
    setWatermarkEnabled: (on: boolean) => void;
  }) => (
    <div>
      <p data-testid="verify">
        {props.verifyResult ? `${props.verifyResult.before}:${String(props.verifyResult.after)}` : 'none'}
      </p>
      <p data-testid="lossless">{String(props.losslessExport)}</p>
      <p data-testid="size">{String(props.estimatedSize)}</p>
      <button type="button" onClick={props.onClean}>
        clean
      </button>
      <button type="button" onClick={() => props.setQualityMode('original')}>
        keep-bytes
      </button>
      <button type="button" onClick={() => props.setWatermarkEnabled(true)}>
        watermark
      </button>
    </div>
  )
}));
vi.mock('../../components/UploadZone', () => ({
  UploadZone: ({ onFiles }: { onFiles: (files: File[]) => void }) => (
    <button type="button" onClick={() => onFiles(state.upload)}>
      upload
    </button>
  )
}));
vi.mock('../../components/SiteContent', () => ({ SiteContent: () => null }));
vi.mock('../../components/VerifyBlock', () => ({ VerifyBlock: () => null }));
vi.mock('../../components/InfoBlock', () => ({ InfoBlock: () => null }));
vi.mock('../../components/SiteFooter', () => ({ SiteFooter: () => null }));
// The language menu, as far as this test needs it: the switch the real one makes.
vi.mock('../../components/SiteHeader', async () => {
  const { useI18n } = await import('../../i18n');
  return {
    SiteHeader: () => {
      const { setLanguage } = useI18n();
      return (
        <button type="button" onClick={() => setLanguage('en')}>
          english
        </button>
      );
    }
  };
});

import App from '../../App';
import { I18nProvider } from '../../i18n';

const ru = messages.ru;
const en = messages.en;

/** A picture that «loads» at once: what is drawn is not under test, where the bytes go is. */
class LoadedImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onload?.());
  }
}

/** A 2D context that takes any call and any setting. */
const anyContext = new Proxy(
  {},
  {
    get: (_target, key) => (key === 'measureText' ? () => ({ width: 10 }) : () => undefined),
    set: () => true
  }
);

/** Every file handed to the browser as a download, in order. */
let downloads: File[] = [];

const bytesOf = async (file: Blob) => new Uint8Array(await file.arrayBuffer());
const textOf = async (file: Blob) => String.fromCharCode(...(await bytesOf(file)));
const shown = (id: string) => screen.getByTestId(id).textContent;

async function open(file: File) {
  state.upload = [file];
  render(
    <I18nProvider>
      <App />
    </I18nProvider>
  );
  await act(async () => {
    fireEvent.click(screen.getByText('upload'));
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.getByTestId('scene')).toBeTruthy());
}

async function press(label: string) {
  await act(async () => {
    fireEvent.click(screen.getByText(label));
    await Promise.resolve();
  });
}

/** The preview is drawn 300 ms after the settings last changed; then whatever it started settles. */
const previewSettles = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 450));
  });

describe('the export, its bytes and the line of its check', () => {
  beforeEach(() => {
    state.upload = [];
    state.encoded = new Blob([png(IHDR, IDAT, IEND)], { type: 'image/png' });
    state.encodes = [];
    downloads = [];
    vi.stubGlobal('Image', LoadedImage);
    window.history.replaceState(null, '', '/');
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(anyContext as never);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => {
      state.encodes.push(type ?? '');
      callback(state.encoded);
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      if (blob instanceof File) downloads.push(blob);
      return 'blob:test/made';
    });
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('a PNG cut inside IDAT leaves without its text chunks — not as the original under «осталось 0»', async () => {
    const whole = png(IHDR, AUTHOR, COMMENT, IDAT, IEND);
    const cut = whole.slice(0, whole.length - IEND.length - 10);
    await open(new File([cut], 'shot.png', { type: 'image/png' }));
    await previewSettles();
    // A PNG is exported as its own bytes by default, and this one can be: the summary may say so.
    expect(shown('lossless')).toBe('true');
    expect(shown('size')).toBe(String(cut.length - AUTHOR.length - COMMENT.length));

    await press('clean');
    await waitFor(() => expect(downloads).toHaveLength(1));
    const text = await textOf(downloads[0]);
    expect(text).not.toContain('Jane Doe');
    expect(text).not.toContain('Example Street');
    expect(downloads[0].size).toBe(cut.length - AUTHOR.length - COMMENT.length);
    await waitFor(() => expect(shown('verify')).toBe('2:0'));
  });

  it('a JPEG the rewrite cannot follow is re-encoded: the original is never what is downloaded', async () => {
    // A stray byte between two segments, a comment before it: the walk stops, nothing is rewritten.
    const broken = jpeg(JFIF, COM, [0x00], DQT, SOF, SOS, SCAN);
    state.encoded = new Blob([jpeg(JFIF, DQT, SOF, SOS, SCAN)], { type: 'image/jpeg' });
    await open(new File([broken], 'IMG_0042.jpg', { type: 'image/jpeg' }));
    await press('keep-bytes');
    await waitFor(() => expect(shown('lossless')).toBe('true'));

    // Pressed before the preview has checked the copy: the export has its own gate.
    state.encodes = [];
    await press('clean');
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(state.encodes).toEqual(['image/jpeg']);
    expect(await bytesOf(downloads[0])).toEqual(jpeg(JFIF, DQT, SOF, SOS, SCAN));
    expect(await textOf(downloads[0])).not.toContain('Jane Doe');

    // And the preview, once it has made the same check, takes the promise of the original bytes back.
    await previewSettles();
    await waitFor(() => expect(shown('lossless')).toBe('false'));
  });

  it('what the encoder leaves in the copy is counted, and a copy that cannot be read is not «осталось 0»', async () => {
    const broken = jpeg(JFIF, COM, [0x00], DQT, SOF, SOS, SCAN);
    await open(new File([broken], 'IMG_0042.jpg', { type: 'image/jpeg' }));
    await press('keep-bytes');
    // A format the page cannot re-parse (exifr reads no WebP): the count is unknown, not zero.
    state.encoded = new Blob([WEBP], { type: 'image/webp' });
    await press('clean');
    await waitFor(() => expect(downloads).toHaveLength(1));
    await waitFor(() => expect(shown('verify')).toBe('2:null'));
    expect(await bytesOf(downloads[0])).toEqual(WEBP);
  });

  it('the line of the check stays when the language changes', async () => {
    await open(new File([png(IHDR, AUTHOR, COMMENT, IDAT, IEND)], 'shot.png', { type: 'image/png' }));
    await previewSettles();
    await press('clean');
    await waitFor(() => expect(shown('verify')).toBe('2:0'));
    expect(screen.getByText(ru.downloadReady)).toBeTruthy();
    state.encodes = [];

    await press('english');
    // `t` is a new function now. As a dependency of the pipeline it drew the preview again,
    // and a new preview takes the line away: the picture had not changed.
    await previewSettles();
    expect(document.documentElement.lang).toBe('en');
    expect(shown('verify')).toBe('2:0');
    expect(state.encodes).toEqual([]);
  });

  it('with the watermark drawn the line stays too: its default text is resolved to a string, not to `t`', async () => {
    // One text in the three languages today; were they to differ, the switch would be a new picture.
    expect([en.watermarkText, messages.uz.watermarkText]).toEqual([ru.watermarkText, ru.watermarkText]);
    await open(new File([png(IHDR, AUTHOR, COMMENT, IDAT, IEND)], 'shot.png', { type: 'image/png' }));
    await press('watermark');
    await previewSettles();
    expect(shown('lossless')).toBe('false');
    await press('clean');
    await waitFor(() => expect(shown('verify')).toBe('2:0'));
    state.encodes = [];

    await press('english');
    await previewSettles();
    expect(shown('verify')).toBe('2:0');
    expect(state.encodes).toEqual([]);
  });
});
