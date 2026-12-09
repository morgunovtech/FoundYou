// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { I18nProvider } from '../../i18n';
import { LANGUAGES, LANGUAGE_STORAGE_KEY, rememberLanguage } from '../../i18n/locale';
import { renderBar } from '../../site/renderStatic';

/*
 * The language picked in the menu is remembered under `lang-preference` — the key the layer's
 * lang-init.js reads on `/` (public/ds/v1/USAGE.md, «Language»). On the other pages of the family
 * chrome.js writes it; here React owns the menu, so `Dropdown.tsx` writes the same key on the
 * same click: any click of an `a.v4-lang-link[hreflang]`, with the link's `hreflang`.
 */

const stored = () => window.localStorage.getItem(LANGUAGE_STORAGE_KEY);

function renderMenu() {
  const view = render(
    <I18nProvider>
      <LanguageSwitcher />
    </I18nProvider>
  );
  const link = (code: string) => view.container.querySelector(`a.v4-lang-link[hreflang="${code}"]`) as HTMLElement;
  return { link, ...view };
}

describe('the language menu remembers the pick', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.history.replaceState(null, '', '/');
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  it('stores nothing until a language is picked', () => {
    const { container } = renderMenu();
    fireEvent.click(container.querySelector('#lang-toggle') as HTMLElement);
    expect(stored()).toBeNull();
  });

  it.each(LANGUAGES)('a click of the %s link stores its code and switches in place', (code) => {
    const { link } = renderMenu();
    fireEvent.click(link(code));
    expect(stored()).toBe(code);
    expect(document.documentElement.lang).toBe(code);
    expect(window.location.pathname).toBe(code === 'ru' ? '/' : `/${code}/`);
  });

  it('a reader who picked English and then Russian has Russian stored: `/` stays Russian', () => {
    const { link } = renderMenu();
    fireEvent.click(link('en'));
    fireEvent.click(link('ru'));
    expect(stored()).toBe('ru');
  });

  it('a modified click (a new tab) stores the language too and is left to the browser', () => {
    const { link } = renderMenu();
    // `fireEvent` answers false when a handler called preventDefault: here none does.
    expect(fireEvent.click(link('uz'), { metaKey: true })).toBe(true);
    expect(stored()).toBe('uz');
    expect(document.documentElement.lang).toBe('ru');
  });

  it('the links of the static copy, drawn before React mounts, store it as well', () => {
    document.body.innerHTML = renderBar('ru');
    const link = document.body.querySelector('a.v4-lang-link[hreflang="en"]') as HTMLElement;
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(stored()).toBe('en');
  });

  it('a storage that refuses does not break the switch', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    const setItem = vi.fn(() => {
      throw new DOMException('refused', 'SecurityError');
    });
    Object.defineProperty(window, 'localStorage', { configurable: true, value: { setItem } });
    try {
      const { link } = renderMenu();
      expect(() => fireEvent.click(link('en'))).not.toThrow();
      expect(setItem).toHaveBeenCalledWith(LANGUAGE_STORAGE_KEY, 'en');
      expect(document.documentElement.lang).toBe('en');
      // Safari with storage blocked throws on the property itself.
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('refused', 'SecurityError');
        }
      });
      expect(() => rememberLanguage('uz')).not.toThrow();
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
      else Reflect.deleteProperty(window, 'localStorage');
    }
    expect(stored()).toBeNull();
  });
});
