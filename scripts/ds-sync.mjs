#!/usr/bin/env node
/**
 * ds-sync.mjs — keeps a service's copy of the morgunov.tech layer equal to its origin.
 * A file of the layer itself (https://s.morgunov.tech/kit/v1/ds-sync.mjs): a service lists it
 * in its own manifest, so the tool arrives and is updated the way the stylesheets are.
 *
 * `ds.json` at the service's repo root is the manifest. Every file carries the first 8 hex
 * characters of its SHA-1 — the number the origin stamps as `?v=` (about-me-page
 * scripts/version-stamp.py), so an entry reads «synced to tokens.css fa7fc139»:
 *
 *   origin     where the files come from, https://s.morgunov.tech
 *   root       where a copy lands by default: <root>/<file>
 *   files      file → hash: the copies this repo keeps, byte for byte as the origin serves them
 *   paths      optional, file → repo path: a copy that lands somewhere else
 *              ("kit/v1/ds-sync.mjs": "scripts/ds-sync.mjs")
 *   links      optional, file → hash: a file the pages load from the origin, with no copy here
 *   pages      optional: the pages whose `<file>?v=<hash>` pins follow `files` and `links`
 *              (a pin is a cache key of the origin's CDN and of the browser: a page that keeps an
 *              old one shows an old file)
 *   critical   optional: the pages that carry the three critical token lines (:root, dark,
 *              high-contrast), minified from tokens.css so the first paint is themed, and inline
 *              copies of base.css rules — a declaration both sides carry has the value of base.css
 *
 *   node scripts/ds-sync.mjs --check [manifest]   offline: every copy hashes as the manifest says,
 *                                      every pin in `pages` is the manifest's hash, the critical
 *                                      lines are what tokens.css produces; exit 1 otherwise.
 *                                      CI runs it, so a hand edit of a copy fails the build.
 *   node scripts/ds-sync.mjs --write [manifest]   online: fetch every file from the origin, write what
 *                                      changed, update the manifest, the pins and the critical lines.
 *                                      The last line, `summary: …`, is the title of the weekly PR
 *                                      (.github/workflows/ds-sync.yml).
 *
 * The manifest defaults to `ds.json` in the current directory; its directory is the repo root
 * every path is read from. Node >= 22, ESM, no deps. The pure functions are exported for
 * about-me-page tests/ds-sync.test.mjs; the CLI runs only when the file is executed.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The critical lines a page carries, in the order tokens.css declares the blocks. */
export const CRITICAL_SELECTORS = [':root', '[data-theme="dark"]', '[data-theme="high-contrast"]'];

const TOKENS = 'ds/v1/tokens.css';
const BASE = 'ds/v1/base.css';
const FETCH_TIMEOUT_MS = 30_000;

/** @param {Uint8Array | string} bytes */
export function shortHash(bytes) {
  return createHash('sha1').update(bytes).digest('hex').slice(0, 8);
}

/**
 * Where a copy lives in the service's repo: the manifest's `paths` entry, else <root>/<file>.
 * @param {{ root: string, paths?: Record<string, string> }} manifest
 * @param {string} file
 */
export function localPath(manifest, file) {
  return manifest.paths?.[file] ?? path.posix.join(manifest.root, file);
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
 * A page went on saying `font-size:14px;line-height:1.55` after base.css moved to 16px / 1.6:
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

/** A pin of `file` in a page: `<file>?v=<8 hex>`, whatever stands before the path (a host, a slash). */
function pinPattern(file) {
  return new RegExp(`(${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\?v=)([0-9a-f]{8})(?![0-9a-f])`, 'g');
}

/**
 * The pins of a page that do not carry the manifest's hash, one entry each.
 * @param {string} html
 * @param {Record<string, string>} hashes file → hash (`files` and `links` together)
 * @returns {Array<{ file: string, pin: string, hash: string }>}
 */
export function stalePins(html, hashes) {
  const out = [];
  for (const [file, hash] of Object.entries(hashes)) {
    for (const match of html.matchAll(pinPattern(file))) {
      if (match[2] !== hash) out.push({ file, pin: match[2], hash });
    }
  }
  return out;
}

/**
 * The page with every pin set to the manifest's hash.
 * @param {string} html
 * @param {Record<string, string>} hashes
 */
export function replacePins(html, hashes) {
  let out = html;
  for (const [file, hash] of Object.entries(hashes)) out = out.replace(pinPattern(file), `$1${hash}`);
  return out;
}

/**
 * What `--check` reports: one line per difference between the manifest and the tree, none when
 * the copy is in sync. `read` answers a repo-relative path with bytes, or null when absent.
 * @param {{ origin: string, root: string, files: Record<string, string>, paths?: Record<string, string>,
 *   links?: Record<string, string>, pages?: string[], critical?: string[] }} manifest
 * @param {(relPath: string) => Uint8Array | null} read
 * @returns {string[]}
 */
export function findings(manifest, read) {
  const out = [];
  const text = (bytes) => Buffer.from(bytes).toString('utf8');
  for (const [file, expected] of Object.entries(manifest.files)) {
    const rel = localPath(manifest, file);
    const bytes = read(rel);
    if (bytes === null) {
      out.push(`${file}: missing at ${rel} (run --write)`);
      continue;
    }
    const actual = shortHash(bytes);
    if (actual !== expected)
      out.push(`${file}: manifest ${expected}, file ${actual} (run --write, or fix the manifest)`);
  }

  const links = manifest.links ?? {};
  const hashes = { ...manifest.files, ...links };
  const pinned = new Set();
  for (const page of manifest.pages ?? []) {
    const bytes = read(page);
    if (bytes === null) {
      out.push(`${page}: missing`);
      continue;
    }
    const html = text(bytes);
    for (const file of Object.keys(hashes)) if (pinPattern(file).test(html)) pinned.add(file);
    for (const stale of stalePins(html, hashes)) {
      out.push(`${page}: ${stale.file}?v=${stale.pin}, the manifest says ${stale.hash} (run --write)`);
    }
  }
  for (const file of Object.keys(links)) {
    if (!pinned.has(file)) out.push(`${file}: in «links», but no page of «pages» pins it`);
  }

  const critical = manifest.critical ?? [];
  if (!critical.length) return out;
  const base = read(localPath(manifest, BASE));
  if (base !== null) {
    for (const page of critical) {
      const html = read(page);
      if (html === null) continue;
      for (const d of alignCriticalBase(text(html), text(base)).drift) {
        out.push(`${page}: the inline ${d.selector} says ${d.prop}:${d.page}, ${BASE} says ${d.base} (run --write)`);
      }
    }
  }
  const tokens = read(localPath(manifest, TOKENS));
  if (tokens === null) {
    out.push(`«critical» needs a copy of ${TOKENS} in «files»`);
    return out;
  }
  let lines;
  try {
    lines = criticalLines(text(tokens));
  } catch (err) {
    out.push(err instanceof Error ? err.message : String(err));
    return out;
  }
  for (const page of critical) {
    const html = read(page);
    if (html === null) {
      out.push(`${page}: missing`);
      continue;
    }
    const pageLines = text(html).split('\n');
    for (const selector of CRITICAL_SELECTORS) {
      if (!pageLines.some((l) => l.trim() === lines[selector])) {
        out.push(`${page}: the critical ${selector} line differs from ${TOKENS} (run --write)`);
      }
    }
  }
  return out;
}

/**
 * The address `--write` asks the origin for. The origin serves `/ds/*`, `/kit/*` and `/fonts/*`
 * as `immutable` for a year, and its CDN keeps the copy of the plain address — the one without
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

// ── CLI ─────────────────────────────────────────────────────────────────────

function readManifest(manifestPath) {
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  for (const key of ['origin', 'root', 'files']) {
    if (!(key in manifest)) throw new Error(`${path.basename(manifestPath)}: no «${key}»`);
  }
  return manifest;
}

function check(manifestPath) {
  const root = path.dirname(manifestPath);
  const read = (relPath) => {
    const file = path.join(root, relPath);
    return existsSync(file) ? readFileSync(file) : null;
  };
  const problems = findings(readManifest(manifestPath), read);
  for (const line of problems) console.error(line);
  if (problems.length) {
    console.error(`ds-sync: ${problems.length} difference(s) between ${path.basename(manifestPath)} and the tree`);
    return 1;
  }
  console.log(`ds-sync: the copy of the layer matches ${path.basename(manifestPath)}`);
  return 0;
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

async function write(manifestPath) {
  const root = path.dirname(manifestPath);
  const manifest = readManifest(manifestPath);
  const changed = [];
  const note = (file, before, after, same) => {
    if (after === before && same) {
      console.log(`${file}: ${before} (unchanged)`);
    } else {
      console.log(`${file}: ${before} → ${after}`);
      changed.push(`${file} ${before}→${after}`);
    }
  };
  for (const [file, before] of Object.entries(manifest.files)) {
    const bytes = await download(freshUrl(manifest.origin, file));
    const after = shortHash(bytes);
    const target = path.join(root, localPath(manifest, file));
    const same = existsSync(target) && shortHash(readFileSync(target)) === after;
    if (!same) {
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    note(file, before, after, same);
    manifest.files[file] = after;
  }
  for (const [file, before] of Object.entries(manifest.links ?? {})) {
    const after = shortHash(await download(freshUrl(manifest.origin, file)));
    note(file, before, after, true);
    manifest.links[file] = after;
  }

  const touched = [];
  const hashes = { ...manifest.files, ...(manifest.links ?? {}) };
  for (const page of manifest.pages ?? []) {
    const file = path.join(root, page);
    const html = readFileSync(file, 'utf8');
    const next = replacePins(html, hashes);
    if (next !== html) {
      writeFileSync(file, next);
      console.log(`${page}: pins moved to the manifest's hashes`);
      touched.push(`${page} pins`);
    }
  }
  // The critical lines follow tokens.css; they are named in the summary only when no file
  // moved (a stale hand-minified line), otherwise they are a consequence of the file above.
  if (manifest.critical?.length) {
    const lines = criticalLines(readFileSync(path.join(root, localPath(manifest, TOKENS)), 'utf8'));
    const basePath = path.join(root, localPath(manifest, BASE));
    const baseCss = existsSync(basePath) ? readFileSync(basePath, 'utf8') : null;
    for (const page of manifest.critical) {
      const file = path.join(root, page);
      const html = readFileSync(file, 'utf8');
      const withTokens = replaceCriticalLines(html, lines, page);
      const next = baseCss === null ? withTokens : alignCriticalBase(withTokens, baseCss).html;
      if (withTokens !== html) console.log(`${page}: critical token lines regenerated`);
      if (next !== withTokens) console.log(`${page}: inline base rules brought to base.css`);
      if (next !== html) {
        writeFileSync(file, next);
        touched.push(`${page} critical lines`);
      }
    }
  }
  writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
  const summary = changed.length ? changed : touched;
  console.log(`summary: ${summary.length ? summary.join(', ') : 'no change'}`);
  return 0;
}

async function main() {
  const [mode, manifestArg] = process.argv.slice(2);
  const manifestPath = path.resolve(manifestArg ?? 'ds.json');
  if (mode === '--check') return check(manifestPath);
  if (mode === '--write') return write(manifestPath);
  console.error('usage: node scripts/ds-sync.mjs --check | --write [manifest, default ./ds.json]');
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
