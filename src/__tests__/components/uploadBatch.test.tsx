// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { UploadZone } from '../../components/UploadZone';
import { I18nProvider, formatMessage, useI18n } from '../../i18n';
import { MAX_BATCH_FILES } from '../../utils/batchCommon';

/*
 * The picker and the drop zone take up to five photos. More than five: the first five go on, and
 * the page says how many it took and how many it left out. A selection is never silently cut.
 */

const image = (name: string, type = 'image/jpeg') =>
  new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type });
const photos = (count: number) => Array.from({ length: count }, (_, index) => image(`IMG_000${index + 1}.jpg`));

function renderZone() {
  const onFiles = vi.fn<(files: File[]) => void>();
  const view = render(
    <I18nProvider>
      <UploadZone loading={false} onFiles={onFiles} />
    </I18nProvider>
  );
  const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
  /** What the picker does: the chosen files appear on the input and `change` fires. */
  const choose = (files: File[]) => {
    Object.defineProperty(input, 'files', { configurable: true, value: files });
    fireEvent.change(input);
  };
  return { onFiles, input, choose, ...view };
}

const hints = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-smoke="batch-hint"]')).map((node) => node.textContent);

describe('UploadZone with several files', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });
  afterEach(cleanup);

  it('lets the picker choose several files and says how many at a time', () => {
    const { input } = renderZone();
    expect(input.multiple).toBe(true);
    expect(screen.getByText(formatMessage('ru', 'uploadBatchLimit', { max: MAX_BATCH_FILES }))).toBeTruthy();
  });

  it('one file goes on alone and nothing is said about a batch', () => {
    const { onFiles, choose, container } = renderZone();
    const [one] = photos(1);
    choose([one]);
    expect(onFiles).toHaveBeenCalledWith([one]);
    expect(hints(container)).toEqual([]);
  });

  it('five files go on whole, in the order chosen, with no line about a limit', () => {
    const { onFiles, choose, container } = renderZone();
    const five = photos(5);
    choose(five);
    expect(onFiles).toHaveBeenCalledTimes(1);
    expect(onFiles.mock.calls[0][0]).toEqual(five);
    expect(hints(container)).toEqual([]);
  });

  it('seven files: the first five are taken and the page says five taken, two left out', () => {
    const { onFiles, choose, container } = renderZone();
    const seven = photos(7);
    choose(seven);
    expect(onFiles.mock.calls[0][0]).toEqual(seven.slice(0, 5));
    const line = formatMessage('ru', 'batchOverLimit', { chosen: 7, taken: 5, skipped: 2, max: 5 });
    expect(hints(container)).toEqual([line]);
    expect(line).toContain('7');
    expect(line).toContain('2');
    expect(container.querySelector('[data-smoke="batch-hint"]')?.getAttribute('role')).toBe('status');
  });

  it('files that are not images are left out and counted in their own line', () => {
    const { onFiles, choose, container } = renderZone();
    const [first, second] = photos(2);
    const notes = new File(['hello'], 'notes.txt', { type: 'text/plain' });
    choose([first, notes, second]);
    expect(onFiles.mock.calls[0][0]).toEqual([first, second]);
    expect(hints(container)).toEqual([formatMessage('ru', 'batchNotImages', { count: 1 })]);
  });

  it('a HEIC the browser gave no type to is an image by its name', () => {
    const { onFiles, choose } = renderZone();
    const heic = image('IMG_0101.HEIC', '');
    choose([heic, ...photos(1)]);
    expect(onFiles.mock.calls[0][0][0]).toBe(heic);
  });

  it('a selection with no image in it is refused here and nothing goes on', () => {
    const { onFiles, choose, container } = renderZone();
    choose([new File(['a'], 'a.pdf', { type: 'application/pdf' }), new File(['b'], 'b.txt', { type: 'text/plain' })]);
    expect(onFiles).not.toHaveBeenCalled();
    expect(container.textContent).toContain(formatMessage('ru', 'unsupportedFormat'));
    expect(hints(container)).toEqual([]);
  });

  it('a drop of seven is cut the same way as a pick of seven', () => {
    const { onFiles, container } = renderZone();
    const seven = photos(7);
    fireEvent.drop(container.querySelector('.fy-drop') as HTMLElement, { dataTransfer: { files: seven } });
    expect(onFiles.mock.calls[0][0]).toEqual(seven.slice(0, 5));
    expect(hints(container)).toHaveLength(1);
  });

  it('the next selection replaces the line about the previous one', () => {
    const { choose, container } = renderZone();
    choose(photos(7));
    expect(hints(container)).toHaveLength(1);
    choose(photos(2));
    expect(hints(container)).toEqual([]);
  });

  it('the line about what was left out follows the language when the reader switches it', () => {
    const onFiles = vi.fn<(files: File[]) => void>();
    const Switch = () => {
      const { setLanguage } = useI18n();
      return (
        <button type="button" onClick={() => setLanguage('en')}>
          to-english
        </button>
      );
    };
    const view = render(
      <I18nProvider>
        <UploadZone loading={false} onFiles={onFiles} />
        <Switch />
      </I18nProvider>
    );
    const input = view.container.querySelector('input[type="file"]') as HTMLInputElement;
    Object.defineProperty(input, 'files', { configurable: true, value: photos(7) });
    fireEvent.change(input);
    const params = { chosen: 7, taken: 5, skipped: 2, max: MAX_BATCH_FILES };
    expect(hints(view.container)).toEqual([formatMessage('ru', 'batchOverLimit', params)]);

    fireEvent.click(screen.getByText('to-english'));
    expect(hints(view.container)).toEqual([formatMessage('en', 'batchOverLimit', params)]);
  });
});
