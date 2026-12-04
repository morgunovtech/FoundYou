// @vitest-environment happy-dom
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { messages } from '../../i18n/messages';
import type { ManualMask } from '../../types/cleanup';
import type { BasicFileInfo, StructuredMetadata } from '../../types/metadata';
import type { PhotoFacts } from '../../utils/batchCommon';

/*
 * A batch on the real App: the list of photos, the one of them the sections show, and what is
 * kept per photo. The hooks that need a browser engine are replaced by settled answers, as in
 * profileFailure.test.tsx; `useImageFile` is a small stand-in that «opens» whatever it is given,
 * so the test can see which file each section was handed and in what order photos were opened.
 */

const jpeg = (name: string) => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type: 'image/jpeg' });

const state = vi.hoisted(() => ({
  /** Every file handed to `processFile`, in order. */
  opened: [] as string[],
  /** What the upload zone hands over when its stand-in button is pressed. */
  upload: [] as File[],
  /** Every file whose tags were read for the strip. */
  factsRead: [] as string[],
  /** A file whose opening waits until the test lets it go, and the way to let it go. */
  holdName: null as string | null,
  release: null as (() => void) | null,
  /** The newest `processFile` call wins, as in the real hook. */
  generation: 0,
  /** A file the opener refuses from now on, though it may have opened before. */
  refuseName: null as string | null,
  /** While set, a tag read waits for it. */
  factsGate: null as Promise<void> | null,
  /** A file whose text reading stays under way until the test ends it, and the way to end it: as a silent engine does. */
  ocrHoldName: null as string | null,
  ocrGiveUp: null as (() => void) | null
}));
const EMPTY = vi.hoisted(() => ({ detections: [] as never[], codes: [] as never[] }));

const METADATA: StructuredMetadata = {
  groups: { exif: { Make: 'Apple', Model: 'iPhone 15 Pro' }, xmp: {}, iptc: {}, icc: {} },
  cameraMake: 'Apple',
  cameraModel: 'iPhone 15 Pro',
  shotDate: '2024-06-15T02:30:00.000Z',
  shotDateLocal: '2024-06-15T02:30:00',
  completeness: 0.5
};

vi.mock('../../hooks/useImageFile', async () => {
  const { useCallback, useState } = await import('react');
  return {
    MAX_FILE_SIZE_MB: 40,
    exceedsFileSizeLimit: (file: File) => file.name.startsWith('huge'),
    useImageFile: () => {
      const [fileInfo, setFileInfo] = useState<BasicFileInfo | null>(null);
      const processFile = useCallback(async (file: File) => {
        const generation = (state.generation += 1);
        state.opened.push(file.name);
        await Promise.resolve();
        if (state.holdName === file.name) {
          await new Promise<void>((resolve) => {
            state.release = resolve;
          });
        }
        if (generation !== state.generation) return { status: 'superseded' };
        if (file.name.startsWith('broken') || file.name === state.refuseName) {
          return { status: 'refused', error: { code: 'unsupported-format' } };
        }
        if (file.name.startsWith('huge')) {
          return { status: 'refused', error: { code: 'file-too-large', params: { limit: 40 } } };
        }
        setFileInfo({
          file,
          dataUrl: `blob:test/${file.name}`,
          thumbnailUrl: `data:image/jpeg;base64,${file.name}`,
          width: 4032,
          height: 3024,
          aspectRatio: 4 / 3,
          sizeBytes: file.size,
          mimeType: 'image/jpeg'
        });
        return { status: 'opened' };
      }, []);
      const clearFile = useCallback(() => {
        state.generation += 1;
        setFileInfo(null);
      }, []);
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
vi.mock('../../utils/photoFacts', () => ({
  readPhotoFacts: async (file: File): Promise<PhotoFacts> => {
    state.factsRead.push(file.name);
    if (state.factsGate) await state.factsGate;
    return file.name.startsWith('unreadable')
      ? Promise.reject(new Error('no tags'))
      : Promise.resolve({
          make: 'Apple',
          model: 'iPhone 15 Pro',
          serial: null,
          gps: file.name.includes('gps') ? { lat: 41.3111, lon: 69.2797 } : null,
          shotLocal: null,
          utcOffset: null
        });
  }
}));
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
vi.mock('../../hooks/useOCR', async () => {
  const { useEffect, useState } = await import('react');
  const settled = { loading: false, error: null, result: null, progress: null };
  return {
    useOCR: (fileInfo: BasicFileInfo | null) => {
      const [gaveUp, setGaveUp] = useState<BasicFileInfo | null>(null);
      const held = fileInfo !== null && fileInfo.file.name === state.ocrHoldName;
      useEffect(() => {
        if (!held) return undefined;
        state.ocrGiveUp = () => setGaveUp(fileInfo);
        return () => {
          state.ocrGiveUp = null;
        };
      }, [held, fileInfo]);
      if (!held) return settled;
      return gaveUp === fileInfo ? { ...settled, error: 'ocr-timeout' } : { ...settled, loading: true };
    }
  };
});
vi.mock('../../hooks/useQrCodes', () => ({ useQrCodes: () => ({ codes: EMPTY.codes, loading: false }) }));
vi.mock('../../hooks/useContainerSignals', () => {
  const read = { signals: null, settled: true };
  return { useContainerRead: () => read };
});
vi.mock('../../hooks/useFrameStats', () => ({ useFrameStats: () => null }));

// The sections say which photo they were handed; the rest of the page is not under test.
vi.mock('../../components/SceneBlock', () => ({
  SceneBlock: ({ fileInfo }: { fileInfo: BasicFileInfo }) => <p data-testid="scene">{fileInfo.file.name}</p>
}));
vi.mock('../../components/StoryBlock', () => ({
  StoryBlock: ({ fileInfo }: { fileInfo: BasicFileInfo }) => <p data-testid="story">{fileInfo.file.name}</p>
}));
vi.mock('../../components/CleanupDownloadBlock', () => ({
  CleanupDownloadBlock: (props: {
    fileInfo: BasicFileInfo;
    batch?: { total: number; scope: string; setScope: (scope: 'all' | 'one') => void; clearAllStrokes: () => void };
    manualMasks: ManualMask[];
    onManualMaskAdd: (mask: ManualMask) => void;
    blurText: boolean;
    setBlurText: (value: boolean) => void;
    onClean: () => void;
  }) => (
    <div data-testid="cleanup">
      <p data-testid="cleanup-file">{props.fileInfo.file.name}</p>
      <p data-testid="cleanup-batch">{props.batch ? `${props.batch.scope}:${props.batch.total}` : 'single'}</p>
      <p data-testid="cleanup-masks">{props.manualMasks.length}</p>
      <p data-testid="cleanup-blur-text">{String(props.blurText)}</p>
      <button type="button" onClick={() => props.onManualMaskAdd({ id: `m-${Date.now()}` } as ManualMask)}>
        add-mask
      </button>
      <button type="button" onClick={() => props.setBlurText(true)}>
        blur-text
      </button>
      <button type="button" onClick={() => props.batch?.setScope('one')}>
        scope-one
      </button>
      <button type="button" onClick={() => props.batch?.clearAllStrokes()}>
        clear-all-strokes
      </button>
      <button type="button" onClick={props.onClean}>
        clean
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
vi.mock('../../components/SiteHeader', () => ({ SiteHeader: () => null }));
vi.mock('../../components/SiteFooter', () => ({ SiteFooter: () => null }));

import App from '../../App';
import { I18nProvider } from '../../i18n';

const ru = messages.ru;

/** happy-dom never decodes a picture: answer every load with an error, as a broken image would. */
class FailingImage {
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;
  set src(_value: string) {
    queueMicrotask(() => this.onerror?.());
  }
}

async function upload(files: File[]) {
  state.upload = files;
  await act(async () => {
    fireEvent.click(screen.getByText('upload'));
    await Promise.resolve();
  });
  await waitFor(() => expect(screen.getByTestId('scene')).toBeTruthy());
}

const strip = () => Array.from(document.querySelectorAll<HTMLButtonElement>('[data-smoke="batch-item"]'));
const current = () => strip().map((button) => button.getAttribute('aria-current'));
const text = (id: string) => screen.getByTestId(id).textContent;

async function open(index: number) {
  await act(async () => {
    fireEvent.click(strip()[index]);
    await Promise.resolve();
  });
}

describe('a batch of photos on the page', () => {
  beforeEach(() => {
    state.opened = [];
    state.upload = [];
    state.factsRead = [];
    state.holdName = null;
    state.release = null;
    state.refuseName = null;
    state.factsGate = null;
    state.ocrHoldName = null;
    state.ocrGiveUp = null;
    vi.stubGlobal('Image', FailingImage);
    window.history.replaceState(null, '', '/');
    Element.prototype.scrollIntoView = vi.fn();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('one photo: no strip, no «Общее в пакете», section 03 has no batch — the page is as it was', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('alone.jpg')]);

    expect(strip()).toHaveLength(0);
    expect(screen.queryByText(ru.batchCommonTitle)).toBeNull();
    expect(text('scene')).toBe('alone.jpg');
    expect(text('cleanup-batch')).toBe('single');
    expect(state.opened).toEqual(['alone.jpg']);
  });

  it('three photos: a strip of three, the first is open and only it was opened', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one-gps.jpg'), jpeg('two.jpg'), jpeg('three.jpg')]);

    expect(strip()).toHaveLength(3);
    expect(current()).toEqual(['true', null, null]);
    expect(text('scene')).toBe('one-gps.jpg');
    expect(text('story')).toBe('one-gps.jpg');
    expect(text('cleanup-file')).toBe('one-gps.jpg');
    // The other two are in the strip by their tags alone; nothing opened or decoded them.
    expect(state.opened).toEqual(['one-gps.jpg']);
    expect(text('cleanup-batch')).toBe('all:3');
    await waitFor(() => expect(strip()[0].textContent).toContain(ru.batchFactGps));
    expect(strip()[1].textContent).not.toContain(ru.batchFactGps);
  });

  it('a click on a thumbnail hands that photo to sections 01, 02 and 03', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg'), jpeg('three.jpg')]);

    await open(2);
    await waitFor(() => expect(text('scene')).toBe('three.jpg'));
    expect(text('story')).toBe('three.jpg');
    expect(text('cleanup-file')).toBe('three.jpg');
    expect(current()).toEqual([null, null, 'true']);

    await open(0);
    await waitFor(() => expect(text('scene')).toBe('one.jpg'));
    expect(current()).toEqual(['true', null, null]);
    expect(state.opened).toEqual(['one.jpg', 'three.jpg', 'one.jpg']);
  });

  it('a click on the open photo opens nothing again', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    await open(0);
    expect(state.opened).toEqual(['one.jpg']);
  });

  it('the settings stay when the photo changes; the brush strokes belong to the photo they were drawn on', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);

    fireEvent.click(screen.getByText('add-mask'));
    fireEvent.click(screen.getByText('blur-text'));
    fireEvent.click(screen.getByText('scope-one'));
    expect(text('cleanup-masks')).toBe('1');

    await open(1);
    await waitFor(() => expect(text('cleanup-file')).toBe('two.jpg'));
    expect(text('cleanup-masks')).toBe('0');
    expect(text('cleanup-blur-text')).toBe('true');
    expect(text('cleanup-batch')).toBe('one:2');

    await open(0);
    await waitFor(() => expect(text('cleanup-file')).toBe('one.jpg'));
    expect(text('cleanup-masks')).toBe('1');
  });

  it('the strokes of every photo can be removed at once, as «Только метаданные» for the whole batch needs', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    fireEvent.click(screen.getByText('add-mask'));
    await open(1);
    await waitFor(() => expect(text('cleanup-file')).toBe('two.jpg'));
    fireEvent.click(screen.getByText('add-mask'));
    expect(text('cleanup-masks')).toBe('1');

    fireEvent.click(screen.getByText('clear-all-strokes'));
    expect(text('cleanup-masks')).toBe('0');
    await open(0);
    await waitFor(() => expect(text('cleanup-file')).toBe('one.jpg'));
    expect(text('cleanup-masks')).toBe('0');
  });

  it('«Общее в пакете» is on the page for a batch and counts what the files share', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg'), jpeg('unreadable.jpg')]);

    expect(screen.getByText(ru.batchCommonTitle)).toBeTruthy();
    await waitFor(() => expect(screen.getByText(ru.batchCommonDevice)).toBeTruthy());
    expect(screen.getByText('Apple iPhone 15 Pro — в снимках 1, 2')).toBeTruthy();
    // The file whose tags could not be read is named, not counted as «has nothing».
    expect(screen.getByText('Метаданные не прочитаны в снимках: 3. В сравнение они не вошли.')).toBeTruthy();
  });

  it('a photo the browser refuses is marked in the strip and the next one is opened', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('broken.jpg'), jpeg('two.jpg')]);

    expect(state.opened).toEqual(['broken.jpg', 'two.jpg']);
    expect(text('scene')).toBe('two.jpg');
    expect(current()).toEqual([null, 'true']);
    expect(strip()[0].disabled).toBe(true);
    expect(strip()[0].textContent).toContain(ru.batchItemRefused.split('{')[0]);
  });

  it('a new upload replaces the batch: the strip, the strokes and the scope start over', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    fireEvent.click(screen.getByText('add-mask'));
    fireEvent.click(screen.getByText('scope-one'));

    await upload([jpeg('next-1.jpg'), jpeg('next-2.jpg'), jpeg('next-3.jpg')]);
    await waitFor(() => expect(text('scene')).toBe('next-1.jpg'));
    expect(strip()).toHaveLength(3);
    expect(text('cleanup-masks')).toBe('0');
    expect(text('cleanup-batch')).toBe('all:3');

    await upload([jpeg('alone.jpg')]);
    await waitFor(() => expect(text('scene')).toBe('alone.jpg'));
    expect(strip()).toHaveLength(0);
    expect(text('cleanup-batch')).toBe('single');
  });

  it('«Все снимки»: the export walks the open photo first, then the others, and comes back to the open one', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg'), jpeg('three.jpg')]);
    await open(1);
    await waitFor(() => expect(text('scene')).toBe('two.jpg'));
    state.opened = [];

    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    // happy-dom cannot draw a copy, so every export fails — the walk itself is what is checked:
    // it ends, the sections come back with the photo the reader had open, and the page says so.
    await waitFor(() => expect(screen.getByText(ru.batchNothingReady)).toBeTruthy(), { timeout: 4000 });
    expect(state.opened).toEqual(['one.jpg', 'three.jpg', 'two.jpg']);
    expect(text('scene')).toBe('two.jpg');
    expect(current()).toEqual([null, 'true', null]);
    expect(document.getElementById('batch-walk')).toBeNull();
    expect(strip().every((button) => !button.disabled)).toBe(true);
  });

  it('with a blur on, the export waits for a photo’s text reading and goes on once the reading is given up', async () => {
    state.ocrHoldName = 'two.jpg';
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg'), jpeg('three.jpg')]);
    fireEvent.click(screen.getByText('blur-text'));
    state.opened = [];

    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    // The walk stands on the photo whose text is still being read: a copy never leaves without
    // the blur that was asked for. Before the reading had a time limit, a worker that hung kept
    // it here until «Остановить».
    await waitFor(() => expect(state.opened).toEqual(['two.jpg']));
    await waitFor(() => expect(state.ocrGiveUp).not.toBeNull());
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 60));
    });
    expect(state.opened).toEqual(['two.jpg']);
    expect(document.getElementById('batch-walk')).not.toBeNull();

    // The engine went silent and the hook gave the reading up (`ocr-timeout`): the walk goes on
    // to the next photo and ends.
    await act(async () => {
      state.ocrGiveUp?.();
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText(ru.batchNothingReady)).toBeTruthy(), { timeout: 4000 });
    expect(state.opened).toEqual(['two.jpg', 'three.jpg', 'one.jpg']);
    expect(text('scene')).toBe('one.jpg');
    expect(document.getElementById('batch-walk')).toBeNull();
  });

  it('«Остановить» while the walk is opening the next photo: that photo never reaches the sections', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    state.opened = [];
    state.holdName = 'two.jpg';

    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    // The walk has asked for the second photo and its opening is in flight; the first is still displayed.
    await waitFor(() => expect(state.release).not.toBeNull(), { timeout: 4000 });
    expect(document.getElementById('batch-walk')).not.toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByText(ru.batchWalkStop));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText(ru.batchWalkStopped)).toBeTruthy());
    // The reader's photo was opened again, which is what takes the pending one's place.
    expect(state.opened).toEqual(['two.jpg', 'one.jpg']);

    await act(async () => {
      state.release?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(text('scene')).toBe('one.jpg');
    expect(text('story')).toBe('one.jpg');
    expect(current()).toEqual(['true', null]);
  });

  it('a click on the displayed photo while another one is opening: the last click wins', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    state.opened = [];
    state.holdName = 'two.jpg';

    await open(1);
    await waitFor(() => expect(state.release).not.toBeNull());
    await open(0);
    // The displayed photo was opened again: that is what takes the pending one's place.
    expect(state.opened).toEqual(['two.jpg', 'one.jpg']);

    await act(async () => {
      state.release?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(text('scene')).toBe('one.jpg');
    expect(current()).toEqual(['true', null]);
  });

  it('an export started while a thumbnail is opening begins by opening its own first photo', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    state.opened = [];
    state.holdName = 'two.jpg';
    await open(1);
    await waitFor(() => expect(state.release).not.toBeNull());
    const releasePending = state.release;
    state.holdName = null;

    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    await waitFor(() => expect(screen.getByText(ru.batchNothingReady)).toBeTruthy(), { timeout: 4000 });
    // The pending click, then the walk: its first photo opened again (not merely «still displayed»,
    // which the pending open would have ended), the second, and back to the first.
    expect(state.opened).toEqual(['two.jpg', 'one.jpg', 'two.jpg', 'one.jpg']);

    await act(async () => {
      releasePending?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(text('scene')).toBe('one.jpg');
    expect(document.getElementById('batch-walk')).toBeNull();
  });

  it('an upload during an export: the photo the export opened is off the page while the new one opens', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    // The walk comes back to the first photo at its end; held there, it leaves the second displayed.
    state.holdName = 'one.jpg';
    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    await waitFor(() => expect(state.release).not.toBeNull(), { timeout: 4000 });
    const releaseRestore = state.release;
    expect(document.getElementById('batch-walk')).not.toBeNull();

    state.holdName = 'next.jpg';
    state.upload = [jpeg('next.jpg')];
    await act(async () => {
      fireEvent.click(screen.getByText('upload'));
      await Promise.resolve();
    });
    await waitFor(() => expect(state.release).not.toBe(releaseRestore));
    // The walk is over and the new photo is not there yet: no section shows «two.jpg», which
    // only the export opened — section 02 would have asked about its place.
    expect(document.getElementById('batch-walk')).toBeNull();
    expect(screen.queryByTestId('scene')).toBeNull();
    expect(screen.queryByTestId('story')).toBeNull();

    await act(async () => {
      releaseRestore?.();
      state.release?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(text('story')).toBe('next.jpg'));
  });

  it('an upload during an export that the browser refuses leaves no photo in the sections', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    state.holdName = 'one.jpg';
    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    await waitFor(() => expect(state.release).not.toBeNull(), { timeout: 4000 });

    state.upload = [jpeg('broken.jpg')];
    await act(async () => {
      fireEvent.click(screen.getByText('upload'));
      await Promise.resolve();
      await Promise.resolve();
    });
    await act(async () => {
      state.release?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.getElementById('batch-walk')).toBeNull();
    expect(screen.queryByTestId('scene')).toBeNull();
    expect(screen.queryByTestId('story')).toBeNull();
  });

  it('the photo the reader had open will not open again after an export: no photo is left in the sections', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg')]);
    state.refuseName = 'one.jpg';

    await act(async () => {
      fireEvent.click(screen.getByText('clean'));
      await Promise.resolve();
    });
    await waitFor(() => expect(document.getElementById('batch-walk')).toBeNull(), { timeout: 4000 });
    // «two.jpg» was opened by the export alone; it does not stay as if the reader had chosen it.
    expect(screen.queryByTestId('scene')).toBeNull();
    expect(screen.queryByTestId('story')).toBeNull();
    expect(strip()[0].disabled).toBe(true);
    expect(strip()[1].disabled).toBe(false);
  });

  it('a new batch takes the previous photo off the page while its first photo opens, and when none opens', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('alone.jpg')]);

    // The first photo of the new batch is on its way: no section shows «alone.jpg» under the new
    // strip, so «все снимки» cannot be started from a photo that is not in the batch.
    state.holdName = 'next-1.jpg';
    state.upload = [jpeg('next-1.jpg'), jpeg('next-2.jpg')];
    await act(async () => {
      fireEvent.click(screen.getByText('upload'));
      await Promise.resolve();
    });
    await waitFor(() => expect(state.release).not.toBeNull());
    expect(strip()).toHaveLength(2);
    expect(screen.queryByTestId('scene')).toBeNull();
    expect(screen.queryByTestId('cleanup')).toBeNull();
    await act(async () => {
      state.release?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(text('story')).toBe('next-1.jpg'));

    // A batch the browser refuses whole: the strip says so, and no photo is in the sections.
    state.holdName = null;
    state.upload = [jpeg('broken-1.jpg'), jpeg('broken-2.jpg')];
    await act(async () => {
      fireEvent.click(screen.getByText('upload'));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(strip().every((button) => button.disabled)).toBe(true));
    expect(screen.queryByTestId('scene')).toBeNull();
    expect(screen.queryByTestId('cleanup')).toBeNull();
  });

  it('tags are read one file at a time, and a replaced batch reads no further', async () => {
    let openGate: () => void = () => undefined;
    state.factsGate = new Promise<void>((resolve) => {
      openGate = resolve;
    });
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('two.jpg'), jpeg('three.jpg')]);
    expect(state.factsRead).toEqual(['one.jpg']);

    state.factsGate = null;
    await upload([jpeg('next-1.jpg'), jpeg('next-2.jpg')]);
    await waitFor(() => expect(text('scene')).toBe('next-1.jpg'));
    await act(async () => {
      openGate();
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(state.factsRead).toEqual(['one.jpg', 'next-1.jpg', 'next-2.jpg']));
  });

  it('a file over the size limit is not read for the strip and is marked at once', async () => {
    render(
      <I18nProvider>
        <App />
      </I18nProvider>
    );
    await upload([jpeg('one.jpg'), jpeg('huge.jpg'), jpeg('three.jpg')]);

    await waitFor(() => expect(state.factsRead.sort()).toEqual(['one.jpg', 'three.jpg']));
    // Marked before anybody clicked it, with the reason; it was never handed to the opener.
    expect(strip()[1].disabled).toBe(true);
    expect(strip()[1].textContent).toContain(ru.batchItemRefused.split('{')[0]);
    expect(state.opened).toEqual(['one.jpg']);
    await waitFor(() => expect(strip()[1].textContent).toContain(ru.batchFactsFailed));
  });
});
