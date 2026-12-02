import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CRITICAL_PAGES,
  alignCriticalBase,
  criticalLines,
  findings,
  freshUrl,
  replaceCriticalLines,
  shortHash,
  type DsManifest
} from '../../../scripts/ds-sync.mjs';

const TOKENS = `/* header comment { with a brace } */
:root {
  --v4-bg: #edeae5;
  /* a comment between declarations */
  --v4-mono: "IBM Plex Mono", ui-monospace, "SF Mono", Menlo, monospace;
  --v4-label-tracking: 0.1em;
  color-scheme: light dark;
}

@media (prefers-color-scheme: dark) {
  [data-theme="auto"] {
    --v4-bg: #14130f;
  }
}

[data-theme="dark"] {
  --v4-bg: #14130f;
  color-scheme: dark;
}

[data-theme="high-contrast"] {
  --v4-bg: #000000;
  color-scheme: dark;
}

@media print {
  :root,
  [data-theme="dark"] {
    --v4-bg: #fff;
  }
}
`;

const PAGE = [
  '<style>',
  '      :root{--v4-bg:#old;--v4-label-tracking:.1em}',
  '      [data-theme="dark"]{--v4-bg:#old}',
  '      [data-theme="high-contrast"]{--v4-bg:#000}',
  '      [data-theme="high-contrast"] body.v4-page{font-size:16px}',
  '</style>'
].join('\n');

function treeOver(files: Record<string, string | Uint8Array>) {
  return (relPath: string): Uint8Array | null => {
    const content = files[relPath];
    if (content === undefined) return null;
    return typeof content === 'string' ? Buffer.from(content) : content;
  };
}

describe('shortHash', () => {
  it('is the first 8 hex characters of the SHA-1, the origin’s ?v=', () => {
    expect(shortHash('abc')).toBe(createHash('sha1').update('abc').digest('hex').slice(0, 8));
    expect(shortHash(Buffer.from('abc'))).toBe(shortHash('abc'));
  });
});

describe('criticalLines', () => {
  it('minifies the three top-level blocks in file order, values as the canon writes them', () => {
    expect(criticalLines(TOKENS)).toEqual({
      ':root':
        ':root{--v4-bg:#edeae5;--v4-mono:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;--v4-label-tracking:0.1em;color-scheme:light dark}',
      '[data-theme="dark"]': '[data-theme="dark"]{--v4-bg:#14130f;color-scheme:dark}',
      '[data-theme="high-contrast"]': '[data-theme="high-contrast"]{--v4-bg:#000000;color-scheme:dark}'
    });
  });

  it('skips the @media copies and throws when a block is missing', () => {
    expect(criticalLines(TOKENS)[':root']).not.toContain('#fff');
    expect(() => criticalLines(':root { --v4-bg: #fff; }')).toThrow(/\[data-theme="dark"\]/);
  });
});

describe('replaceCriticalLines', () => {
  it('replaces the three lines, keeps the indentation and the other critical rules', () => {
    const next = replaceCriticalLines(PAGE, criticalLines(TOKENS), 'index.html');
    expect(next).toContain(
      '\n      :root{--v4-bg:#edeae5;--v4-mono:"IBM Plex Mono",ui-monospace,"SF Mono",Menlo,monospace;--v4-label-tracking:0.1em;color-scheme:light dark}\n'
    );
    expect(next).toContain('\n      [data-theme="high-contrast"]{--v4-bg:#000000;color-scheme:dark}\n');
    expect(next).toContain('\n      [data-theme="high-contrast"] body.v4-page{font-size:16px}\n');
    expect(next.split('\n')).toHaveLength(PAGE.split('\n').length);
  });

  it('throws naming the page when a line is missing or doubled', () => {
    const lines = criticalLines(TOKENS);
    expect(() => replaceCriticalLines('<style>\n:root{}\n</style>', lines, '404.html')).toThrow(/404\.html.*dark/);
    expect(() => replaceCriticalLines(`${PAGE}\n:root{}`, lines, 'index.html')).toThrow(/found 2/);
  });
});

const BASE = `/* base.css */
*, *::before, *::after {
  box-sizing: border-box;
}

body {
  margin: 0;
  background: var(--v4-bg);
  transition: background 0.2s ease, color 0.2s ease;
}

body.no-transition,
body.no-transition * {
  transition: none !important;
}

/* 16px on every device { and a brace } */
body.v4-page {
  font-family: var(--v4-sans);
  font-size: 16px;
  line-height: 1.6;
}

.v4-page .skip-link {
  padding: 8px 12px;
  font-size: 14px;
}

@media print {
  body.v4-page {
    font-size: 11pt;
  }
}
`;

const INLINE = [
  '<style>',
  '      :root{--v4-bg:#edeae5}',
  '      *,*::before,*::after{box-sizing:border-box}',
  '      body{margin:0}',
  '      body.no-transition,body.no-transition *{transition:none !important}',
  '      body.v4-page{background:var(--v4-bg);font-family:var(--v4-sans);font-size:14px;line-height:1.55}',
  '      [data-theme="high-contrast"] body.v4-page{font-size:16px}',
  '      .v4-page .skip-link{position:fixed;padding:6px 12px;font-size:13px}',
  '      .fy-404 h1{font-size:40px}',
  '</style>',
  '<p>body{margin:0} is not a line of its own here</p>'
].join('\n');

describe('alignCriticalBase', () => {
  it('sets every declaration both sides carry to the value of base.css and names what differed', () => {
    const { html, drift } = alignCriticalBase(INLINE, BASE);
    expect(drift).toEqual([
      { selector: 'body.v4-page', prop: 'font-size', page: '14px', base: '16px' },
      { selector: 'body.v4-page', prop: 'line-height', page: '1.55', base: '1.6' },
      { selector: '.v4-page .skip-link', prop: 'padding', page: '6px 12px', base: '8px 12px' },
      { selector: '.v4-page .skip-link', prop: 'font-size', page: '13px', base: '14px' }
    ]);
    // The page's own declarations (the background, position) and the indentation stay.
    expect(html).toContain(
      '\n      body.v4-page{background:var(--v4-bg);font-family:var(--v4-sans);font-size:16px;line-height:1.6}\n'
    );
    expect(html).toContain('\n      .v4-page .skip-link{position:fixed;padding:8px 12px;font-size:14px}\n');
    expect(html.split('\n')).toHaveLength(INLINE.split('\n').length);
  });

  it('leaves alone a rule base.css lacks, the @media copies and a page already in step', () => {
    const { html } = alignCriticalBase(INLINE, BASE);
    expect(html).toContain('[data-theme="high-contrast"] body.v4-page{font-size:16px}');
    expect(html).toContain('.fy-404 h1{font-size:40px}');
    expect(html).not.toContain('11pt');
    expect(alignCriticalBase(html, BASE)).toEqual({ html, drift: [] });
  });
});

describe('findings', () => {
  const manifest: DsManifest = {
    origin: 'https://example.test',
    root: 'public',
    files: { 'ds/v1/tokens.css': shortHash(TOKENS), 'fonts/a.woff2': shortHash('font-bytes') }
  };
  const synced = {
    'public/ds/v1/tokens.css': TOKENS,
    'public/fonts/a.woff2': 'font-bytes',
    'index.html': replaceCriticalLines(PAGE, criticalLines(TOKENS)),
    '404.html': replaceCriticalLines(PAGE, criticalLines(TOKENS))
  };

  it('is empty when every copy hashes as the manifest says and the critical lines match', () => {
    expect(CRITICAL_PAGES).toEqual(['index.html', '404.html']);
    expect(findings(manifest, treeOver(synced))).toEqual([]);
  });

  it('names a changed copy with both hashes, a missing one, and a stale critical line', () => {
    const out = findings(manifest, treeOver({ ...synced, 'public/fonts/a.woff2': 'other', '404.html': PAGE }));
    expect(out).toEqual([
      `fonts/a.woff2: manifest ${shortHash('font-bytes')}, file ${shortHash('other')} (run --write, or fix the manifest)`,
      '404.html: the critical :root line differs from ds/v1/tokens.css (run --write)',
      '404.html: the critical [data-theme="dark"] line differs from ds/v1/tokens.css (run --write)',
      '404.html: the critical [data-theme="high-contrast"] line differs from ds/v1/tokens.css (run --write)'
    ]);
    expect(findings(manifest, treeOver({ ...synced, 'public/fonts/a.woff2': undefined as never }))).toContain(
      'fonts/a.woff2: missing under public/ (run --write)'
    );
  });

  it('names an inline base rule that says something else than base.css', () => {
    const withBase = { ...synced, 'public/ds/v1/base.css': BASE };
    expect(findings(manifest, treeOver(withBase))).toEqual([]);
    const stale = `${synced['index.html']}\n      body.v4-page{font-size:14px;line-height:1.6}`;
    expect(findings(manifest, treeOver({ ...withBase, 'index.html': stale }))).toEqual([
      'index.html: the inline body.v4-page says font-size:14px, ds/v1/base.css says 16px (run --write)'
    ]);
  });
});

describe('freshUrl', () => {
  // The plain address is cached by the origin's CDN for a year and survives a release; a query
  // it has never seen reaches the deployment (measured 2026-11-25, see scripts/ds-sync.mjs).
  it('asks for every file under a query the CDN has not cached', () => {
    expect(freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css', 1764062400000)).toBe(
      'https://s.morgunov.tech/ds/v1/tokens.css?sync=1764062400000'
    );
    expect(freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css')).not.toBe(
      freshUrl('https://s.morgunov.tech', 'ds/v1/tokens.css', 1)
    );
  });
});
