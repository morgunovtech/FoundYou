// @vitest-environment happy-dom
import React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { CleanupDownloadBlock } from '../../components/CleanupDownloadBlock';
import { I18nProvider } from '../../i18n';
import { messages } from '../../i18n/messages';
import type { BasicFileInfo } from '../../types/metadata';

/*
 * The export buttons stand at the start of section 03, before the preview. A blur that is switched
 * on must not leave the page unapplied without a word: while the photo is still being read the
 * buttons wait, and a pass that ended in an error is named — «не обнаружено» is an answer, a
 * failure is not (review of PR #112).
 */

const FILE: BasicFileInfo = {
  file: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], 'IMG_0042.jpg', { type: 'image/jpeg' }),
  dataUrl: 'blob:test/source',
  thumbnailUrl: 'blob:test/thumb',
  width: 4032,
  height: 3024,
  aspectRatio: 4 / 3,
  sizeBytes: 4,
  mimeType: 'image/jpeg'
};

const noop = () => {};
type Props = React.ComponentProps<typeof CleanupDownloadBlock>;

function renderBlock(over: Partial<Props>) {
  const props: Props = {
    fileInfo: FILE,
    prnuCleanup: false,
    screenLike: false,
    blurFaces: false,
    blurStrength: 0.5,
    qualityMode: 'medium',
    renameFile: false,
    manualMaskMode: false,
    manualMasks: [],
    antiSearchEnabled: false,
    antiSearchLevel: 1,
    watermarkEnabled: false,
    previewDimensions: null,
    setPrnuCleanup: noop,
    setBlurFaces: noop,
    setBlurStrength: noop,
    setQualityMode: noop,
    setRenameFile: noop,
    setManualMaskMode: noop,
    onManualMaskAdd: noop,
    onManualMaskRemove: noop,
    setAntiSearchEnabled: noop,
    setAntiSearchLevel: noop,
    setWatermarkEnabled: noop,
    watermarkText: '',
    setWatermarkText: noop,
    blurText: false,
    setBlurText: noop,
    mirrorEnabled: false,
    setMirrorEnabled: noop,
    downscaleMax: 0,
    setDownscaleMax: noop,
    outputFormat: 'original',
    setOutputFormat: noop,
    ocrRegionCount: 0,
    plateCount: 0,
    blurPlates: false,
    setBlurPlates: noop,
    qrCount: 0,
    blurQr: false,
    setBlurQr: noop,
    documentCount: 0,
    blurDocuments: false,
    setBlurDocuments: noop,
    shareSupported: false,
    shareReady: false,
    onShare: async () => {},
    onClean: async () => {},
    processing: false,
    redactionPending: false,
    previewDataUrl: null,
    previewLoading: false,
    estimatedSize: null,
    blurTargetCount: 0,
    originalPreviewUrl: null,
    ...over
  };
  return render(
    <I18nProvider>
      <CleanupDownloadBlock {...props} />
    </I18nProvider>
  );
}

const ru = messages.ru;
const downloads = () => screen.getAllByRole('button', { name: ru.downloadClean }) as HTMLButtonElement[];

afterEach(cleanup);

describe('the export buttons and a blur the page could not apply', () => {
  it('wait while a chosen blur has nothing to cover yet, and say why', () => {
    renderBlock({ blurText: true, redactionPending: true, ocrPending: true });
    expect(downloads().every((button) => button.disabled)).toBe(true);
    expect(screen.getAllByText(ru.cleanWaitsForPixels).length).toBeGreaterThan(0);
  });

  it('do not wait when no blur is chosen: the metadata-only copy needs no reading', () => {
    renderBlock({ ocrPending: true });
    expect(downloads().every((button) => !button.disabled)).toBe(true);
    expect(screen.queryByText(ru.cleanWaitsForPixels)).toBeNull();
  });

  it('name a failed reading under a chosen blur instead of unlocking in silence', () => {
    renderBlock({ blurText: true, blurPlates: true, blurDocuments: true, ocrFailed: true });
    // No dead end: the copy without metadata and the brush are still there.
    expect(downloads().every((button) => !button.disabled)).toBe(true);
    const notice = ru.cleanBlurUnread.replace('{labels}', 'текст, номера машин, документы и контакты');
    expect(screen.getAllByText(notice).length).toBeGreaterThan(0);
  });

  it('say «прочитать не удалось», not «не обнаружено», in the rows of a pass that failed', () => {
    const { container } = renderBlock({ ocrFailed: true, qrFailed: true, detectionFailed: true });
    const rows = Array.from(container.querySelectorAll('.fy-check--none')).map((row) => row.textContent);
    expect(rows).toEqual([`Лица, текст, номера машин, QR-коды, документы и контакты: ${ru.hideFailed}`]);
    // Nothing is switched on, so there is nothing to warn about next to the buttons.
    expect(container.textContent).not.toContain('Размыто будет только найденное');
  });

  it('count a plate as unread when the vehicle search failed, and not once a plate is found', () => {
    const unread = renderBlock({ blurPlates: true, detectionFailed: true });
    const notice = ru.cleanBlurUnread.replace('{labels}', 'номера машин');
    expect(screen.getAllByText(notice).length).toBeGreaterThan(0);
    const rows = Array.from(unread.container.querySelectorAll('.fy-check--none')).map((row) => row.textContent);
    expect(rows).toContain(`Лица, номера машин: ${ru.hideFailed}`);
    cleanup();
    const found = renderBlock({ blurPlates: true, detectionFailed: true, plateCount: 1 });
    expect(found.container.textContent).not.toContain('Размыто будет только найденное');
  });

  it('name the text blur when the reading was not whole, even with boxes found', () => {
    renderBlock({ blurText: true, blurPlates: true, ocrFailed: true, ocrRegionCount: 3, plateCount: 1 });
    const notice = ru.cleanBlurUnread.replace('{labels}', 'текст, номера машин');
    expect(screen.getAllByText(notice).length).toBeGreaterThan(0);
    expect(downloads().every((button) => !button.disabled)).toBe(true);
  });

  it('keep «не обнаружено» for a pass that answered', () => {
    const { container } = renderBlock({ ocrFailed: true });
    const rows = Array.from(container.querySelectorAll('.fy-check--none')).map((row) => row.textContent);
    expect(rows).toEqual([
      `Лица, QR-коды: ${ru.hideNone}`,
      `Текст, номера машин, документы и контакты: ${ru.hideFailed}`
    ]);
  });
});
