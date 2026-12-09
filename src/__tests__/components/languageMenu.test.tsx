// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { I18nProvider } from '../../i18n';
import { LANGUAGES, forgetStoredLanguage } from '../../i18n/locale';
import { renderBar } from '../../site/renderStatic';

/*
 * The page stores no language (the owner, 2026-12-09): `localStorage` holds the theme and
 * nothing else. The menu switches in place and writes nothing; on `/` the layer's lang-init.js
 * follows the browser, and leaves there a reader who came from a page of this site
 * (public/ds/v1/USAGE.md, «Language»). 1.12.0 wrote the pick under `lang-preference` for a day:
 * that value is removed at start.
 */

const KEY = 'lang-preference';

function renderMenu() {
  const view = render(
    <I18nProvider>
      <LanguageSwitcher />
    </I18nProvider>
  );
  const link = (code: string) => view.container.querySelector(`a.v4-lang-link[hreflang="${code}"]`) as HTMLElement;
  return { link, ...view };
}

describe('the language menu stores nothing', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it.each(LANGUAGES)('a click of the %s link switches in place and writes no key', (code) => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { link } = renderMenu();
    fireEvent.click(link(code));
    expect(document.documentElement.lang).toBe(code);
    expect(window.location.pathname).toBe(code === 'ru' ? '/' : `/${code}/`);
    expect(setItem).not.toHaveBeenCalled();
    expect(window.localStorage.length).toBe(0);
  });

  it('a modified click (a new tab) is left to the browser and writes no key', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    const { link } = renderMenu();
    // `fireEvent` answers false when a handler called preventDefault: here none does.
    expect(fireEvent.click(link('uz'), { metaKey: true })).toBe(true);
    expect(document.documentElement.lang).toBe('ru');
    expect(setItem).not.toHaveBeenCalled();
  });

  it('the links of the static copy, drawn before React mounts, write nothing either', () => {
    const setItem = vi.spyOn(Storage.prototype, 'setItem');
    document.body.innerHTML = renderBar('ru');
    const link = document.body.querySelector('a.v4-lang-link[hreflang="en"]') as HTMLElement;
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(setItem).not.toHaveBeenCalled();
    // A plain link with no `rel`: the page it leads to is told where the reader came from,
    // which is what leaves them on `/` after a click of «Русский».
    for (const a of document.body.querySelectorAll('a.v4-lang-link')) expect(a.getAttribute('rel')).toBeNull();
  });

  it('what 1.12.0 stored is removed at start, and the theme is left alone', () => {
    window.localStorage.setItem(KEY, 'en');
    window.localStorage.setItem('theme-preference', 'dark');
    forgetStoredLanguage();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(window.localStorage.getItem('theme-preference')).toBe('dark');
  });

  it('the app removes it by itself when it starts', () => {
    window.localStorage.setItem(KEY, 'uz');
    window.localStorage.setItem('theme-preference', 'dark');
    renderMenu();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    expect(window.localStorage.getItem('theme-preference')).toBe('dark');
  });

  it('a storage that refuses does not break the start', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    // Safari with storage blocked throws on the property itself.
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new DOMException('refused', 'SecurityError');
      }
    });
    try {
      expect(() => forgetStoredLanguage()).not.toThrow();
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
      else Reflect.deleteProperty(window, 'localStorage');
    }
  });
});
