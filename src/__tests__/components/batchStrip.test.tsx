// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BatchStrip } from '../../components/BatchStrip';
import type { BatchFactsState, BatchItem } from '../../hooks/usePhotoBatch';
import { I18nProvider } from '../../i18n';
import { messages } from '../../i18n/messages';
import { EMPTY_FACTS } from '../../utils/batchCommon';

/*
 * The strip of a batch: one button per photo, up to two facts from the file under each, the open
 * photo marked by `aria-current` and a word. Data only — nothing on it grades a photo.
 */

const ru = messages.ru;
const photo = (id: string, name: string): BatchItem => ({
  id,
  file: new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], name, { type: 'image/jpeg' })
});

const ITEMS = [
  photo('a', 'IMG_0001.jpg'),
  photo('b', 'IMG_0002.jpg'),
  photo('c', 'scan.png'),
  photo('d', 'IMG_0004.heic')
];
const FACTS: Record<string, BatchFactsState> = {
  a: {
    status: 'ready',
    facts: {
      ...EMPTY_FACTS,
      make: 'Apple',
      model: 'iPhone 15 Pro',
      gps: { lat: 41.3111, lon: 69.2797 },
      shotLocal: '2026-06-15T10:30:00'
    }
  },
  b: { status: 'ready', facts: EMPTY_FACTS },
  c: { status: 'failed' }
  // d: still being read
};

type Props = React.ComponentProps<typeof BatchStrip>;

function renderStrip(over: Partial<Props> = {}) {
  const onOpen = vi.fn();
  const props: Props = {
    items: ITEMS,
    facts: FACTS,
    thumbs: { a: 'blob:test/a' },
    openId: 'a',
    openingId: null,
    refused: {},
    onOpen,
    ...over
  };
  const view = render(
    <I18nProvider>
      <BatchStrip {...props} />
    </I18nProvider>
  );
  return { onOpen, ...view };
}

const buttons = () => screen.getAllByRole('button');

describe('BatchStrip', () => {
  beforeEach(() => {
    window.history.replaceState(null, '', '/');
  });
  afterEach(cleanup);

  it('is a list of buttons, one per photo, under a title that counts them', () => {
    renderStrip();
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Снимки в пакете: 4');
    expect(buttons()).toHaveLength(4);
    expect(buttons().every((button) => button.getAttribute('type') === 'button')).toBe(true);
    expect(buttons()[1].textContent).toContain('IMG_0002.jpg');
  });

  it('shows two facts from the file at most: coordinates first, then the device', () => {
    renderStrip();
    const first = buttons()[0];
    expect(first.textContent).toContain(ru.batchFactGps);
    expect(first.textContent).toContain('Apple iPhone 15 Pro');
    // The date is the third fact and does not fit.
    expect(first.querySelectorAll('.fy-batch-fact')).toHaveLength(2);
  });

  it('says so when a file carries none of them, when it is still being read and when it could not be read', () => {
    renderStrip();
    expect(buttons()[1].textContent).toContain(ru.batchFactNone);
    expect(buttons()[2].textContent).toContain(ru.batchFactsFailed);
    expect(buttons()[3].textContent).toContain(ru.batchFactsPending);
  });

  it('marks the open photo by aria-current and a word, and no other', () => {
    renderStrip({ openId: 'b' });
    expect(buttons().map((button) => button.getAttribute('aria-current'))).toEqual([null, 'true', null, null]);
    expect(buttons()[1].textContent).toContain(ru.batchItemOpen);
    expect(buttons()[0].textContent).not.toContain(ru.batchItemOpen);
  });

  it('names the photo being opened while the sections still show another', () => {
    renderStrip({ openId: 'a', openingId: 'c' });
    expect(buttons()[2].textContent).toContain(ru.batchItemOpening);
    expect(buttons()[2].getAttribute('aria-current')).toBeNull();
    expect(buttons()[0].getAttribute('aria-current')).toBe('true');
  });

  it('a click asks to open that photo', () => {
    const { onOpen } = renderStrip();
    fireEvent.click(buttons()[2]);
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onOpen).toHaveBeenCalledWith('c');
  });

  it('a photo that did not open says why and cannot be clicked; the others can', () => {
    const { onOpen } = renderStrip({ refused: { d: 'Файл больше 40 МБ.' } });
    const refused = buttons()[3] as HTMLButtonElement;
    expect(refused.disabled).toBe(true);
    expect(refused.textContent).toContain('Не открылся. Файл больше 40 МБ.');
    fireEvent.click(refused);
    expect(onOpen).not.toHaveBeenCalled();
    expect((buttons()[1] as HTMLButtonElement).disabled).toBe(false);
  });

  it('does not switch while the page walks the batch for an export', () => {
    renderStrip({ disabled: true });
    expect(buttons().every((button) => (button as HTMLButtonElement).disabled)).toBe(true);
  });

  it('draws the thumbnail it has and the number where it has none; the picture adds no name of its own', () => {
    const { container } = renderStrip();
    const image = container.querySelector('img');
    expect(image?.getAttribute('src')).toBe('blob:test/a');
    expect(image?.getAttribute('alt')).toBe('');
    const empty = container.querySelectorAll('.fy-batch-thumb-empty');
    expect(Array.from(empty).map((node) => node.textContent)).toEqual(['2', '3', '4']);
  });

  it('carries no grade: no status colour class and no verdict word on any photo', () => {
    const { container } = renderStrip();
    expect(
      container.querySelector('[class*="negative"], [class*="positive"], [class*="risk"], [class*="warn"]')
    ).toBeNull();
  });

  it('says what came of a click in a status line outside the buttons', () => {
    const base: Props = {
      items: ITEMS,
      facts: FACTS,
      thumbs: {},
      openId: 'a',
      openingId: null,
      refused: {},
      onOpen: vi.fn()
    };
    const strip = (over: Partial<Props> = {}) => (
      <I18nProvider>
        <BatchStrip {...base} {...over} />
      </I18nProvider>
    );
    const view = render(strip());
    const line = () => document.querySelector('[data-smoke="batch-status"]');
    expect(line()?.getAttribute('role')).toBe('status');
    expect(line()?.closest('button')).toBeNull();
    // Nothing is announced for a photo the page opened by itself.
    expect(line()?.textContent).toBe('');

    fireEvent.click(buttons()[1]);
    view.rerender(strip({ openingId: 'b' }));
    expect(line()?.textContent).toBe(`Снимок 2 · ${ru.batchItemOpening}`);
    view.rerender(strip({ openId: 'b' }));
    expect(line()?.textContent).toBe(`Снимок 2 · ${ru.batchItemOpen}`);

    fireEvent.click(buttons()[3]);
    view.rerender(strip({ openId: 'b', refused: { d: 'Файл больше 40 МБ.' } }));
    expect(line()?.textContent).toBe('Снимок 4. Не открылся. Файл больше 40 МБ.');
  });
});
