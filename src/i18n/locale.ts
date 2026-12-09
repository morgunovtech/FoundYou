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
 * reader before the first paint to the page of the language picked in the menu, else of the
 * browser's first language the site has (since 1.12.0). `/en/` and `/uz/` are never moved from.
 */
export const LANGUAGES: readonly Language[] = ['ru', 'en', 'uz'];

/**
 * The key the language menu writes its pick under — one key for the whole family, next to
 * `theme-preference`. `lang-init.js` is its only reader, on `/`; the app never reads it.
 */
export const LANGUAGE_STORAGE_KEY = 'lang-preference';

/**
 * Remembers the language of a clicked menu link (`Dropdown.tsx`), so `/` opens in it next time —
 * for a reader with an English browser who picked Russian, that is what keeps `/` Russian.
 */
export function rememberLanguage(code: string): void {
  try {
    window.localStorage.setItem(LANGUAGE_STORAGE_KEY, code);
  } catch {
    // No storage (private mode, a blocked one, no window): `/` follows the browser's language.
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
