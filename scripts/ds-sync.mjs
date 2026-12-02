#!/usr/bin/env node
/**
 * ds-sync.mjs — keeps the vendored morgunov.tech design system equal to its origin.
 *
 *   public/ds/v1/*.css, chrome.js, USAGE.md   the layer, byte for byte as https://s.morgunov.tech/ds/v1/
 *                                  serves it (chrome.js drives the menus of 404.html; the app has its own)
 *   public/fonts/*.woff2, OFL.txt  IBM Plex, the same files the origin serves under /fonts/
 *   index.html, 404.html           the three critical token lines (:root, dark, high-contrast),
 *                                  minified from tokens.css so the first paint is themed, and the
 *                                  inline copies of base.css rules (body, body.v4-page, the skip
 *                                  link): a declaration both sides carry has the value of base.css
 *
 * `ds.json` at the repo root is the manifest: every file with the first 8 hex characters of
 * its SHA-1 — the same number the origin stamps as `?v=` (about-me-page scripts/version-stamp.py),
 * so an entry reads «synced to tokens.css fa7fc139».
 *
 *   node scripts/ds-sync.mjs --check   offline: every file hashes as the manifest says, the critical
 *                                      lines are what tokens.css produces and the inline copies of
 *                                      base.css rules agree with it; exit 1 otherwise.
 *                                      CI runs it, so a hand edit of a copy fails the build.
 *   node scripts/ds-sync.mjs --write   online: fetch every file from the origin, write what changed,
 *                                      update the manifest, regenerate the critical lines and bring the
 *                                      inline base rules to the values of base.css. The last
 *                                      line, `summary: …`, is the commit message of the weekly PR
 *                                      (.github/workflows/ds-sync.yml).
 *
 * Node >= 22.13 (the `engines` field in package.json), ESM, no deps. The pure functions are
 * exported for src/__tests__/build/dsSync.test.ts; the CLI runs only when the file is executed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** The critical lines index.html and 404.html carry, in the order tokens.css declares the blocks. */
export const CRITICAL_SELECTORS = [':root', '[data-theme="dark"]', '[data-theme="high-contrast"]'];

/** The pages that carry the critical lines. */
export const CRITICAL_PAGES = ['index.html', '404.html'];

const FETCH_TIMEOUT_MS = 30_000;

/** @param {Uint8Array | string} bytes */
export function shortHash(bytes) {
  return createHash('sha1').update(bytes).digest('hex').slice(0, 8);
}

/**
 * The top-level blocks of a stylesheet: `[{ selector, body }]` in file order, comments stripped,
 * nested blocks (`@media …`) skipped whole. Enough for tokens.css; not a CSS parser.
 * @param {string} css
 */
function topLevelBlocks(css) {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const blocks = [];
  let depth = 0;
  let selector = '';
  let body = '';
  for (const ch of text) {
    if (ch === '{') {
      depth += 1;
      if (depth === 1) continue;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        blocks.push({ selector: selector.trim(), body });
        selector = '';
        body = '';
        continue;
      }
    }
    if (depth === 0) selector += ch;
    else body += ch;
  }
  return blocks;
}

/**
 * One minified line per critical selector, e.g. `:root{--v4-bg:#edeae5;…;color-scheme:light dark}`:
 * the declarations in file order, each value as the canon writes it, whitespace collapsed, no
 * space after a comma. Throws when tokens.css lacks one of the blocks.
 * @param {string} tokensCss
 * @returns {Record<string, string>} selector → line
 */
export function criticalLines(tokensCss) {
  const blocks = topLevelBlocks(tokensCss);
  const lines = {};
  for (const selector of CRITICAL_SELECTORS) {
    const block = blocks.find((b) => b.selector === selector);
    if (!block) throw new Error(`tokens.css has no top-level ${selector} block`);
    const declarations = block.body
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const colon = d.indexOf(':');
        if (colon < 0) throw new Error(`tokens.css: no «:» in «${d}» under ${selector}`);
        const prop = d.slice(0, colon).trim();
        return `${prop}:${minifyValue(d.slice(colon + 1))}`;
      });
    lines[selector] = `${selector}{${declarations.join(';')}}`;
  }
  return lines;
}

/** A declaration's value as the critical lines write it: whitespace collapsed, no space after a comma. */
function minifyValue(value) {
  return (
    value
      .replace(/\s+/g, ' ')
      // Whitespace is already single spaces here, so « ?, ?» is the whole of «\s*,\s*».
      .replace(/ ?, ?/g, ',')
      .trim()
  );
}

/** A selector list on one line: `a,\n b *` → `a,b *`. */
function minifySelector(selector) {
  return selector.replace(/\s+/g, ' ').replace(/ ?, ?/g, ',').trim();
}

/**
 * The top-level rules of base.css: minified selector → (property → minified value).
 * @param {string} baseCss
 * @returns {Map<string, Map<string, string>>}
 */
function baseRules(baseCss) {
  const rules = new Map();
  for (const block of topLevelBlocks(baseCss)) {
    if (block.selector.startsWith('@')) continue;
    const selector = minifySelector(block.selector);
    const declarations = rules.get(selector) ?? new Map();
    for (const d of block.body.split(';')) {
      const colon = d.indexOf(':');
      if (colon < 0) continue;
      declarations.set(d.slice(0, colon).trim(), minifyValue(d.slice(colon + 1)));
    }
    rules.set(selector, declarations);
  }
  return rules;
}

/** One inline rule on a line of its own: `selector{prop:value;…}`. */
const INLINE_RULE = /^([^{}<>@]+)\{([^{}]*)\}$/;

/**
 * Walks the page's inline copies of base.css rules — a line that is one rule whose selector
 * base.css declares at the top level (`body.v4-page{…}`, `.v4-page .skip-link{…}`) — and
 * returns the page with every declaration both sides carry set to the value of base.css,
 * plus one entry per declaration that differed. A property only the page has (the background
 * the critical subset adds to `body.v4-page`) is left alone, and so is a rule base.css lacks.
 * The page went on saying `font-size:14px;line-height:1.55` after base.css moved to 16px / 1.6:
 * a first paint in one size and a jump to another once the stylesheet arrived.
 * @param {string} html
 * @param {string} baseCss
 * @returns {{ html: string, drift: Array<{ selector: string, prop: string, page: string, base: string }> }}
 */
export function alignCriticalBase(html, baseCss) {
  const rules = baseRules(baseCss);
  const drift = [];
  const out = html.split('\n').map((line) => {
    const match = INLINE_RULE.exec(line.trim());
    if (!match) return line;
    const selector = minifySelector(match[1]);
    const base = rules.get(selector);
    if (!base) return line;
    const declarations = match[2]
      .split(';')
      .map((d) => d.trim())
      .filter(Boolean)
      .map((d) => {
        const colon = d.indexOf(':');
        if (colon < 0) return d;
        const prop = d.slice(0, colon).trim();
        const value = d.slice(colon + 1).trim();
        const canon = base.get(prop);
        if (canon === undefined || canon === value) return `${prop}:${value}`;
        drift.push({ selector, prop, page: value, base: canon });
        return `${prop}:${canon}`;
      });
    if (!drift.some((d) => d.selector === selector)) return line;
    const indent = line.slice(0, line.length - line.trimStart().length);
    return `${indent}${selector}{${declarations.join(';')}}`;
  });
  return { html: out.join('\n'), drift };
}

/**
 * The page with its critical lines replaced. A line is the one whose trimmed text starts with
 * `<selector>{`; the indentation stays. Exactly one such line per selector, or an error that
 * names the page and the selector.
 * @param {string} html
 * @param {Record<string, string>} lines selector → line, as criticalLines returns
 * @param {string} name the page, for the error
 */
export function replaceCriticalLines(html, lines, name = 'page') {
  const out = html.split('\n');
  for (const selector of CRITICAL_SELECTORS) {
    const prefix = `${selector}{`;
    const at = out.map((l, i) => (l.trimStart().startsWith(prefix) ? i : -1)).filter((i) => i >= 0);
    if (at.length !== 1) {
      throw new Error(`${name}: expected one critical line starting with «${prefix}», found ${at.length}`);
    }
    const indent = out[at[0]].slice(0, out[at[0]].length - out[at[0]].trimStart().length);
    out[at[0]] = indent + lines[selector];
  }
  return out.join('\n');
}

/**
 * What `--check` reports: one line per difference between the manifest and the tree, none when
 * the copy is in sync. `read` answers a repo-relative path with bytes, or null when absent.
 * @param {{ origin: string, root: string, files: Record<string, string> }} manifest
 * @param {(relPath: string) => Uint8Array | null} read
 * @returns {string[]}
 */
export function findings(manifest, read) {
  const out = [];
  for (const [file, expected] of Object.entries(manifest.files)) {
    const rel = path.posix.join(manifest.root, file);
    const bytes = read(rel);
    if (bytes === null) {
      out.push(`${file}: missing under ${manifest.root}/ (run --write)`);
      continue;
    }
    const actual = shortHash(bytes);
    if (actual !== expected)
      out.push(`${file}: manifest ${expected}, file ${actual} (run --write, or fix the manifest)`);
  }
  const base = read(path.posix.join(manifest.root, 'ds/v1/base.css'));
  if (base !== null) {
    const baseCss = Buffer.from(base).toString('utf8');
    for (const page of CRITICAL_PAGES) {
      const html = read(page);
      if (html === null) continue;
      for (const d of alignCriticalBase(Buffer.from(html).toString('utf8'), baseCss).drift) {
        out.push(
          `${page}: the inline ${d.selector} says ${d.prop}:${d.page}, ds/v1/base.css says ${d.base} (run --write)`
        );
      }
    }
  }
  const tokens = read(path.posix.join(manifest.root, 'ds/v1/tokens.css'));
  if (tokens === null) return out;
  let lines;
  try {
    lines = criticalLines(Buffer.from(tokens).toString('utf8'));
  } catch (err) {
    out.push(err instanceof Error ? err.message : String(err));
    return out;
  }
  for (const page of CRITICAL_PAGES) {
    const html = read(page);
    if (html === null) {
      out.push(`${page}: missing`);
      continue;
    }
    const text = Buffer.from(html).toString('utf8');
    for (const selector of CRITICAL_SELECTORS) {
      if (!text.split('\n').some((l) => l.trim() === lines[selector])) {
        out.push(`${page}: the critical ${selector} line differs from ds/v1/tokens.css (run --write)`);
      }
    }
  }
  return out;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'ds.json');

function readManifest() {
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  for (const key of ['origin', 'root', 'files']) {
    if (!(key in manifest)) throw new Error(`ds.json: no «${key}»`);
  }
  return manifest;
}

/** @param {string} relPath */
function readRepoFile(relPath) {
  const file = path.join(ROOT, relPath);
  return existsSync(file) ? readFileSync(file) : null;
}

function check() {
  const problems = findings(readManifest(), readRepoFile);
  for (const line of problems) console.error(line);
  if (problems.length) {
    console.error(`ds-sync: ${problems.length} difference(s) between ds.json and the tree`);
    return 1;
  }
  console.log('ds-sync: the vendored design system matches ds.json');
  return 0;
}

/**
 * The address `--write` asks the origin for. The origin serves `/ds/*` and `/fonts/*` as
 * `immutable` for a year, and its CDN keeps the copy of the plain address — the one without
 * `?v=` — across releases: measured 2026-11-25, ten hours after about-me-page v1.5.0, the same
 * `tokens.css` answered with the old bytes or the new ones depending on the edge node and the
 * `Accept-Encoding` (age 35 500 s on the stale copies), so a sync could find «no change», or
 * vendor a version older than the one it had. A query the CDN has never seen is a new cache
 * object, and the request reaches the current deployment.
 * @param {string} origin
 * @param {string} file
 * @param {number} [stamp]
 */
export function freshUrl(origin, file, stamp = Date.now()) {
  return `${origin}/${file}?sync=${stamp}`;
}

/**
 * @param {string} url
 * @returns {Promise<Uint8Array>}
 */
async function download(url) {
  const res = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS), redirect: 'error' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function write() {
  const manifest = readManifest();
  const changed = [];
  for (const [file, before] of Object.entries(manifest.files)) {
    const bytes = await download(freshUrl(manifest.origin, file));
    const after = shortHash(bytes);
    const target = path.join(ROOT, manifest.root, file);
    const same = existsSync(target) && shortHash(readFileSync(target)) === after;
    if (!same) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    if (after === before && same) {
      console.log(`${file}: ${before} (unchanged)`);
    } else {
      console.log(`${file}: ${before} → ${after}`);
      changed.push(`${file} ${before}→${after}`);
      manifest.files[file] = after;
    }
  }
  // The critical lines follow tokens.css; they are named in the summary only when no file
  // moved (a stale hand-minified line), otherwise they are a consequence of the file above.
  const lines = criticalLines(readFileSync(path.join(ROOT, manifest.root, 'ds/v1/tokens.css'), 'utf8'));
  const basePath = path.join(ROOT, manifest.root, 'ds/v1/base.css');
  const baseCss = existsSync(basePath) ? readFileSync(basePath, 'utf8') : null;
  const pages = [];
  for (const page of CRITICAL_PAGES) {
    const file = path.join(ROOT, page);
    const html = readFileSync(file, 'utf8');
    const withTokens = replaceCriticalLines(html, lines, page);
    const next = baseCss === null ? withTokens : alignCriticalBase(withTokens, baseCss).html;
    if (withTokens !== html) console.log(`${page}: critical token lines regenerated`);
    if (next !== withTokens) console.log(`${page}: inline base rules brought to base.css`);
    if (next !== html) {
      writeFileSync(file, next);
      pages.push(`${page} critical lines`);
    }
  }
  writeFileSync(MANIFEST, `${JSON.stringify(manifest, null, 2)}\n`);
  const summary = changed.length ? changed : pages;
  console.log(`summary: ${summary.length ? summary.join(', ') : 'no change'}`);
  return 0;
}

async function main() {
  const mode = process.argv[2];
  if (mode === '--check') return check();
  if (mode === '--write') return write();
  console.error('usage: node scripts/ds-sync.mjs --check | --write');
  return 2;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error(err instanceof Error ? err.message : err);
      process.exit(1);
    }
  );
}
