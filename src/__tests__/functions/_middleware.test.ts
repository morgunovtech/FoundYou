import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { onRequest, technicalHostRedirect } from '../../../functions/_middleware';

const root = path.resolve(__dirname, '../../..');
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8');

const TECHNICAL = 'https://meta-data-2o8.pages.dev';
const SITE = 'https://foundyou.morgunov.tech';

describe('_middleware: the technical host sends its pages to the site', () => {
  it('answers a page on meta-data-2o8.pages.dev with a 301 to the same path and query on the site', () => {
    for (const page of ['/', '/en/', '/uz/?utm_source=t.me']) {
      const moved = technicalHostRedirect(new Request(TECHNICAL + page));
      expect(moved?.status, page).toBe(301);
      expect(moved?.headers.get('Location')).toBe(SITE + page);
      expect(moved?.headers.get('X-Robots-Tag')).toBe('noindex');
      expect(moved?.headers.get('Cache-Control')).toBe('public, max-age=3600');
    }
    expect(technicalHostRedirect(new Request(`${TECHNICAL}/`, { method: 'HEAD' }))?.status).toBe(301);
  });

  it('leaves previews, the site, the API and anything but GET and HEAD alone', () => {
    expect(technicalHostRedirect(new Request('https://abc123.meta-data-2o8.pages.dev/')), 'previews stay').toBeNull();
    expect(
      technicalHostRedirect(new Request('https://my-copy.pages.dev/')),
      'a copy on its own pages.dev host stays'
    ).toBeNull();
    expect(technicalHostRedirect(new Request(`${SITE}/en/`)), 'the site stays').toBeNull();
    expect(technicalHostRedirect(new Request(`${TECHNICAL}/`, { method: 'POST' })), 'only GET and HEAD').toBeNull();
    expect(technicalHostRedirect(new Request(`${TECHNICAL}/api/holidays?country=UZ&date=2026-03-20`))).toBeNull();
  });

  it('redirects before the page is served, and passes everything else on', async () => {
    const next = vi.fn(async () => new Response('page'));
    const context = (url: string) => ({ request: new Request(url), env: {}, params: {}, next });
    const moved = await onRequest(context(`${TECHNICAL}/en/`));
    expect(moved.status).toBe(301);
    expect(next).not.toHaveBeenCalled();
    expect(await (await onRequest(context(`${SITE}/en/`))).text()).toBe('page');
    expect(await (await onRequest(context(`${TECHNICAL}/api/elevation?lat=1&lon=2`))).text()).toBe('page');
    expect(next).toHaveBeenCalledTimes(2);
  });
});

describe('public/_routes.json', () => {
  const routes = JSON.parse(read('public/_routes.json')) as { include: string[]; exclude: string[] };
  /** A rule is a path in which `*` stands for any rest of it. */
  const rules = routes.include.map((rule) => new RegExp(`^${rule.replace(/\./g, '\\.').replace(/\*/g, '.*')}$`));
  const reachesFunctions = (pathname: string) => rules.some((rule) => rule.test(pathname));

  it('sends the three pages and every endpoint to Functions', () => {
    expect(routes.exclude).toEqual([]);
    const endpoints = readdirSync(path.join(root, 'functions/api'), { withFileTypes: true })
      .filter((entry) => !entry.name.startsWith('_'))
      .map((entry) => `/api/${entry.name.replace(/\.ts$/, '')}${entry.isDirectory() ? '/a/b' : ''}`);
    expect(endpoints).toContain('/api/holidays');
    for (const pathname of ['/', '/en/', '/uz/', ...endpoints]) {
      expect(reachesFunctions(pathname), pathname).toBe(true);
    }
  });

  it('keeps every static file off Functions', () => {
    expect(routes.include).not.toContain('/*');
    for (const pathname of [
      '/assets/index-abc123.js',
      '/ds/v1/tokens.css',
      '/fonts/plex-sans-latin-400.woff2',
      '/ocr/tesseract-core/7.0.0/tesseract-core.wasm',
      '/images/demo.jpg',
      '/theme-init.js',
      '/sitemap.xml',
      '/llms.txt',
      '/robots.txt',
      '/404.html'
    ]) {
      expect(reachesFunctions(pathname), pathname).toBe(false);
    }
  });

  it('_headers still marks the static files of the technical host noindex', () => {
    expect(read('public/_headers')).toMatch(/^https:\/\/:project\.pages\.dev\/\*\n {2}X-Robots-Tag: noindex$/m);
  });
});
