import type { Language } from './messages.ts';

/**
 * One page per language: `/` is Russian (and the `x-default` for search engines), `/en/` and
 * `/uz/` the other two. Each is a static entry of the Vite build rendered from the one template
 * by `localePages()` in `vite.config.ts`, with its own `<title>`, description, `hreflang` set and
 * JSON-LD, so a search engine indexes every language under its own address instead of one
 * address in whatever language its renderer happened to ask for.
 *
 * The address names the language of a page — the family's rule (USAGE.md of the design system,
 * «Language»), and nothing in the app reads a stored choice or the browser's list. One address
 * is nobody's choice: `/`, where a reader lands who asked for no language. There, and only
 * there, the layer's `public/ds/v1/lang-init.js` (loaded in `<head>` of the template) moves the
 * reader before the first paint to the page of the browser's first language the site has —
 * unless they came from a page of this site (`document.referrer`): then `/` is what they asked
 * for. `/en/` and `/uz/` are never moved from. No language is stored (the owner, 2026-12-09):
 * `localStorage` holds the theme and nothing else.
 */
export const LANGUAGES: readonly Language[] = ['ru', 'en', 'uz'];

/**
 * The key 1.12.0 wrote the menu's pick under, for one day (2026-12-09). Nothing here writes it
 * any more, but the layer's `lang-init.js` still reads it — for the site that does remember —
 * and a value left behind would hold `/` in a language the reader can no longer change.
 */
const RETIRED_LANGUAGE_KEY = 'lang-preference';

/** Removes what 1.12.0 stored, at start (`I18nProvider`). */
export function forgetStoredLanguage(): void {
  try {
    window.localStorage.removeItem(RETIRED_LANGUAGE_KEY);
  } catch {
    // No storage (private mode, a blocked one): nothing was stored either.
  }
}

export function localePath(lang: Language): string {
  return lang === 'ru' ? '/' : `/${lang}/`;
}

/** The language a path names, or null off the three pages (the 404 page, a stray file). */
export function localeFromPath(pathname: string): Language | null {
  if (pathname === '/' || pathname === '/index.html') return 'ru';
  const match = /^\/(en|uz)(?:\/(?:index\.html)?)?$/.exec(pathname);
  return match ? (match[1] as Language) : null;
}

/**
 * The language an address names, on any path: under `/en/` English, under `/uz/` Uzbek, anything
 * else Russian. The three pages are static and carry their `lang` in the markup; this is for the
 * app (which language it starts in) and `public/lang-404.js` repeats it for the 404 page, one
 * file served under every unknown address.
 */
export function languageOfAddress(pathname: string): Language {
  const match = /^\/(en|uz)(?:\/|$)/.exec(pathname);
  return match ? (match[1] as Language) : 'ru';
}
