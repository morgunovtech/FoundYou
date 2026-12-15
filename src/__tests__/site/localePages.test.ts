import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages } from '../../i18n';
import { LANGUAGES, languageOfAddress, localeFromPath, localePath } from '../../i18n/locale';
import { DATE_PUBLISHED, escapeHtml, renderLlmsFull, renderLocalePage, renderSitemap } from '../../site/renderStatic';
import { SITE_ORIGIN, heroCopy, siteSections, verifyCopy } from '../../site/siteContent';

/**
 * The three pages are rendered from `index.html` and the dictionary at build time; this renders
 * them the same way and reads what a search engine, an AI assistant and a reader without
 * JavaScript would. A dictionary string changed in one place cannot leave the page behind,
 * because there is no second copy — the test pins the renderer to the dictionary, not a file.
 */
const template = readFileSync(path.resolve(__dirname, '../../../index.html'), 'utf8');
const build = { version: '1.4.0', date: '2026-09-26' };

/** What the site monitor (TofsDevOps, SEO_MIN_TEXT_CHARS) wants to see on a page without JavaScript. */
const MIN_NO_JS_CHARS = 400;

function noJsText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<style[\s\S]*?<\/style>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function jsonLd(html: string): Array<Record<string, unknown>> {
  return Array.from(html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g), (match) =>
    JSON.parse(match[1])
  );
}

type Node = Record<string, unknown> & { '@type': string };

describe('the three language pages', () => {
  for (const lang of LANGUAGES) {
    describe(lang, () => {
      const html = renderLocalePage(template, lang, build);
      const dict = messages[lang];
      const text = noJsText(html);

      it('names its language and its address, and points at the other two', () => {
        expect(html).toContain(`<html lang="${lang}"`);
        expect(html).toContain(`<link rel="canonical" href="${SITE_ORIGIN}${localePath(lang)}" />`);
        for (const other of LANGUAGES) {
          expect(html).toContain(
            `<link rel="alternate" hreflang="${other}" href="${SITE_ORIGIN}${localePath(other)}" />`
          );
        }
        expect(html).toContain(`<link rel="alternate" hreflang="x-default" href="${SITE_ORIGIN}/" />`);
        expect(html).toContain(`<meta property="og:url" content="${SITE_ORIGIN}${localePath(lang)}" />`);
        expect(html).not.toContain('fy:head');
        expect(html).not.toContain('fy:static');
      });

      it('carries the title and description of its dictionary, at lengths a result page shows', () => {
        expect(html).toContain(`<title>${escapeHtml(dict.siteMetaTitle)}</title>`);
        expect(html).toContain(`<meta name="description" content="${escapeHtml(dict.siteMetaDescription)}" />`);
        // 70 is the upper bound the site monitor (TofsDevOps, title_len) accepts without a remark.
        expect(dict.siteMetaTitle.length).toBeLessThanOrEqual(70);
        expect(dict.siteMetaDescription.length).toBeGreaterThanOrEqual(50);
        expect(dict.siteMetaDescription.length).toBeLessThanOrEqual(160);
      });

      it('renders the hero, every section and the «how to check» block word for word', () => {
        const hero = heroCopy(lang);
        for (const line of [hero.title, hero.lead, ...hero.points, hero.action]) expect(text).toContain(line);
        for (const section of siteSections(lang)) {
          expect(text).toContain(section.title);
          if (section.lead) expect(text).toContain(section.lead);
          for (const item of section.terms ?? []) expect(text).toContain(`${item.term} ${item.text}`);
          for (const step of section.steps ?? []) expect(text).toContain(step);
          for (const row of section.table?.rows ?? []) for (const cell of row) expect(text).toContain(cell);
          for (const item of section.list ?? []) expect(text).toContain(item);
          for (const item of section.questions ?? []) expect(text).toContain(`${item.question} ${item.answer}`);
          for (const paragraph of section.paragraphs ?? []) expect(text).toContain(paragraph);
        }
        const verify = verifyCopy(lang);
        for (const line of [verify.title, verify.lead, verify.stepNetwork, verify.stepOffline])
          expect(text).toContain(line);
      });

      it('says the words are a machine translation on /uz/ only, under the lead', () => {
        const note = /<p class="fy-machine-note" id="machine-note">([^<]*)<\/p>/.exec(html);
        if (lang === 'uz') {
          expect(note?.[1]).toBe(escapeHtml(dict.machineNote));
          expect(dict.machineNote).toContain('Tilmoch');
          expect(html.indexOf(escapeHtml(heroCopy(lang).lead))).toBeLessThan(note?.index ?? -1);
        } else {
          expect(note).toBeNull();
          expect(heroCopy(lang).machineNote).toBeUndefined();
        }
      });

      it('has one h1 and enough text for a reader without JavaScript', () => {
        expect(html.match(/<h1\b/g)).toHaveLength(1);
        expect(text.length).toBeGreaterThanOrEqual(MIN_NO_JS_CHARS);
        // The static h1 must not satisfy the smoke test's wait for the React hero.
        expect(html).not.toContain('id="hero-title"');
      });

      it('marks up the visible questions and a truthful application record', () => {
        const blocks = jsonLd(html);
        expect(blocks).toHaveLength(1);
        const graph = blocks[0]['@graph'] as Node[];
        const byType = (type: string) => graph.find((node) => node['@type'] === type);
        const faq = byType('FAQPage') as unknown as {
          mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }>;
        };
        const questions = siteSections(lang).find((section) => section.id === 'sec-faq')?.questions ?? [];
        expect(faq.mainEntity.map((entry) => entry.name)).toEqual(questions.map((item) => item.question));
        expect(faq.mainEntity.map((entry) => entry.acceptedAnswer.text)).toEqual(questions.map((item) => item.answer));
        const app = byType('WebApplication') as Record<string, unknown>;
        expect(app.datePublished).toBe(DATE_PUBLISHED);
        expect(app.dateModified).toBe(build.date);
        expect(app.softwareVersion).toBe(build.version);
        expect(app.inLanguage).toBe(lang);
        expect(app.isAccessibleForFree).toBe(true);
        // The author is the Person of s.morgunov.tech's own JSON-LD: the same @id joins the two.
        const author = app.author as Record<string, unknown>;
        expect(author['@type']).toBe('Person');
        expect(author['@id']).toBe('https://s.morgunov.tech/#person');
        expect(author.url).toBe('https://s.morgunov.tech/');
        expect(author.name).toBe(lang === 'ru' ? 'Семён Моргунов' : 'Semyon Morgunov');
        expect(byType('WebSite')).toBeTruthy();
        expect(byType('Organization')).toBeTruthy();
      });
    });
  }

  it('sitemap lists the three pages with the build date and their alternates', () => {
    const sitemap = renderSitemap(build.date);
    for (const lang of LANGUAGES) expect(sitemap).toContain(`<loc>${SITE_ORIGIN}${localePath(lang)}</loc>`);
    expect(sitemap.match(/<lastmod>2026-09-26<\/lastmod>/g)).toHaveLength(3);
    expect(sitemap).toContain('hreflang="x-default"');
  });

  it('llms-full.txt carries every section in English', () => {
    const full = renderLlmsFull(build);
    for (const section of siteSections('en')) expect(full).toContain(`## ${section.title}`);
    for (const lang of LANGUAGES) expect(full).toContain(`${SITE_ORIGIN}${localePath(lang)}`);
    expect(full).toContain(`Version ${build.version}, updated ${build.date}`);
  });
});

describe('localeFromPath', () => {
  it('names the three pages and nothing else', () => {
    expect(localeFromPath('/')).toBe('ru');
    expect(localeFromPath('/index.html')).toBe('ru');
    expect(localeFromPath('/en/')).toBe('en');
    expect(localeFromPath('/en')).toBe('en');
    expect(localeFromPath('/uz/index.html')).toBe('uz');
    expect(localeFromPath('/404.html')).toBeNull();
    expect(localeFromPath('/en/anything')).toBeNull();
    expect(localeFromPath('/english/')).toBeNull();
  });

  it('round-trips with localePath', () => {
    for (const lang of LANGUAGES) expect(localeFromPath(localePath(lang))).toBe(lang);
  });
});

// The family's rule (public/ds/v1/USAGE.md, «Language»): the address names the language of a
// page. One address is nobody's choice — `/` — and there the layer's lang-init.js moves a reader
// to the browser's language unless they came from a page of this site. The script is tested at
// its origin; here: the pages load it where it can work, and nothing stores a language.
describe('the language of a visit', () => {
  const root = path.resolve(__dirname, '../../..');
  const source = (file: string) => readFileSync(path.join(root, file), 'utf8');
  const code = (file: string) => source(file).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');

  it('is the one the address names, on any path', () => {
    expect(languageOfAddress('/')).toBe('ru');
    expect(languageOfAddress('/en/')).toBe('en');
    expect(languageOfAddress('/en')).toBe('en');
    expect(languageOfAddress('/uz/no-such-page')).toBe('uz');
    expect(languageOfAddress('/english/')).toBe('ru');
    expect(languageOfAddress('/no-such-page')).toBe('ru');
    for (const lang of LANGUAGES) expect(languageOfAddress(localePath(lang))).toBe(lang);
  });

  it('public/lang-404.js repeats the rule for the one file served under every unknown address', () => {
    const script = source('public/lang-404.js');
    const langOf = (pathname: string): string => {
      const document = { documentElement: { lang: '' } };
      new Function('location', 'document', script)({ pathname }, document);
      return document.documentElement.lang;
    };
    for (const pathname of ['/', '/en/', '/en', '/uz/no-such-page', '/english/', '/no-such-page', '/404.html']) {
      expect(langOf(pathname), pathname).toBe(languageOfAddress(pathname));
    }
    const notFound = source('404.html');
    expect(notFound.indexOf('<script src="/lang-404.js"></script>')).toBeGreaterThan(-1);
    // Before the stylesheets, so the right language block is the first thing painted.
    expect(notFound.indexOf('/lang-404.js')).toBeLessThan(notFound.indexOf('rel="stylesheet"'));
  });

  it.each(LANGUAGES)('%s: the page loads lang-init.js in <head>, after the hreflang lines it reads', (lang) => {
    const html = renderLocalePage(template, lang, build);
    const tags = html.match(/<script\b[^>]*lang-init\.js[^>]*>/g) ?? [];
    // No `defer`, `async` or `type="module"`: the move happens before the first paint. `?v=dev`
    // becomes the file's hash in the build (dsVersionStamp).
    expect(tags).toEqual(['<script data-cfasync="false" src="/ds/v1/lang-init.js?v=dev">']);
    const at = html.indexOf(tags[0] ?? 'lang-init.js');
    expect(at).toBeGreaterThan(html.lastIndexOf('<link rel="alternate" hreflang='));
    expect(at).toBeLessThan(html.indexOf('rel="stylesheet"'));
    expect(at).toBeLessThan(html.indexOf('</head>'));
  });

  it("lang-init.js is the layer's copy at the layer's own place; a reader from the site's own page stays", () => {
    const manifest = JSON.parse(source('ds.json')) as { files: Record<string, string>; paths: Record<string, string> };
    expect(manifest.files['ds/v1/lang-init.js']).toMatch(/^[0-9a-f]{8}$/);
    // Not moved with `paths`: at /ds/v1/ the file is served immutable and the `?v=` pin renews it.
    expect(manifest.paths['ds/v1/lang-init.js']).toBeUndefined();
    const script = code('public/ds/v1/lang-init.js');
    expect(script).toContain('document.referrer');
    expect(script).toContain('location.origin');
    // The rule needs the referrer the site's own pages send: never `no-referrer`.
    expect(source('public/_headers')).toMatch(/^\s*Referrer-Policy: (strict-origin-when-cross-origin|same-origin)$/m);
    // The layer's chrome.js (the 404 page) and the React menu write one key, the theme.
    expect(code('public/ds/v1/chrome.js')).not.toContain('lang-preference');
    expect(code('public/ds/v1/chrome.js').match(/localStorage\.setItem\([^,]+,/g)).toEqual([
      'localStorage.setItem(THEME_PREFERENCE_KEY,'
    ]);
    expect(code('src/components/Dropdown.tsx')).not.toMatch(/localStorage|lang-preference/);
    // The 404 page is one file under every unknown address and is never moved.
    expect(source('404.html')).not.toContain('lang-init.js');
  });

  it('the app itself reads no stored language, no browser list, and moves nobody', () => {
    for (const file of ['src/i18n/index.tsx', 'src/i18n/locale.ts', 'public/lang-404.js', 'public/theme-init.js']) {
      const text = code(file);
      expect(text, file).not.toMatch(/meta-data-lang|navigator\.language|location\.(replace|assign|href\s*=)/);
      // theme-init.js reads its own key, `theme-preference`, and no other.
      expect(text.replace("getItem('theme-preference')", ''), file).not.toMatch(/getItem|sessionStorage/);
    }
    // No write: the one touch of storage removes what 1.12.0 stored (forgetStoredLanguage).
    expect(code('src/i18n/locale.ts').match(/localStorage\.\w+/g)).toEqual(['localStorage.removeItem']);
    expect(code('src/i18n/index.tsx')).not.toMatch(/localStorage/);
  });
});
