#!/usr/bin/env node
/**
 * ds-lint.mjs — the rules of the morgunov.tech design system that a stylesheet can be checked
 * for, in one place. A file of the layer (https://s.morgunov.tech/kit/v1/ds-lint.mjs): a service
 * lists it in its ds.json, kit/v1/ds-sync.mjs keeps the copy, and the service's CI runs it over
 * the service's own CSS. The rules in words: ds/v1/USAGE.md, «Composition rules» 7 and 8 and
 * «Type, space and button states».
 *
 *   no box-shadow, no gradient                    a surface is flat
 *   border-radius is 0                            but for the selectors of `round`
 *   font-weight is 400, 500 or 600                IBM Plex ships these; a 700 is smeared by the browser
 *   no italics                                    italics are an author's <em>, not a style of the page
 *   font-size is a step of the scale              SIZES, plus `sizes`; a size of `only` belongs to one selector
 *   no `font` shorthand                           it would carry a size past the scale (`inherit` is fine)
 *   caps are never mono                           one caption style: sans caps
 *   no emoji                                      in the files of `text`
 *
 * The manifest's `lint` block says what to read:
 *
 *   "lint": {
 *     "css":   ["src/styles.css"],            the service's own stylesheets
 *     "text":  ["index.html", "src/i18n"],    files and folders checked for emoji (optional)
 *     "sizes": ["28px"],                      steps the service adds to the scale (optional)
 *     "only":  { "11px": ".plate" },          a size one selector alone may use (optional)
 *     "round": [".dot"]                       the selectors allowed a border-radius (optional)
 *   }
 *
 *   node scripts/ds-lint.mjs   exit 1 and one line per finding. The manifest is ./ds.json of the
 *                              folder the command runs in — the repo root; the command takes no
 *                              path, and reads no file outside that folder.
 *
 * Node >= 22, ESM, no deps. The pure functions are exported for about-me-page
 * tests/ds-lint.test.mjs and for the origin's own composition tests.
 */
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** The type scale of USAGE.md: caption (the tokens), data, secondary line, text, item title, section title, page title. */
export const SIZES = [
  'var(--v4-label-size)',
  'var(--v4-label-xs-size)',
  'inherit',
  '13px',
  '14px',
  '16px',
  '18px',
  '20px',
  '24px',
  'clamp(40px, 6.2vw, 56px)',
  'clamp(32px, 10.6vw, 40px)',
];
export const WEIGHTS = ['400', '500', '600', 'var(--v4-label-weight)', 'inherit'];
/** Pictographs, dingbats and the arrows-and-stars block: what a system draws as a colour emoji. */
export const EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]/u;

const GROUPING = /^@(media|supports|container|layer)\b/;
/** The statement at-rules a prelude starts with: `@…;`, a `;` inside a quoted string left alone. */
const STATEMENTS = /^(?:\s*@(?:[^{};"']|"[^"]*"|'[^']*')*;)+/;

/**
 * A stylesheet as a flat list of rules: comments dropped, a rule inside @media (@supports,
 * @container, @layer) keeps the query as its `media`, @keyframes and @font-face are skipped.
 * A selector list is split at its top-level commas only (`:is(:focus-within, :hover)` stays
 * whole). Enough for the layer and the pages built on it; not a CSS parser.
 * @param {string} css
 * @returns {Array<{ media: string, selectors: string[], decls: Record<string, string> }>}
 */
export function parseCss(css) {
  const out = [];
  const split = (list) => {
    const parts = [];
    let depth = 0;
    let cur = '';
    for (const ch of list) {
      if (ch === '(') depth++;
      if (ch === ')') depth--;
      if (ch === ',' && depth === 0) {
        parts.push(cur.trim());
        cur = '';
      } else cur += ch;
    }
    parts.push(cur.trim());
    return parts;
  };
  const walk = (text, media) => {
    let i = 0;
    for (let open = text.indexOf('{', i); open >= 0; open = text.indexOf('{', i)) {
      let depth = 1;
      let j = open + 1;
      for (; depth > 0 && j < text.length; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
      // A statement at-rule before the block (`@layer reset, page;`, `@import url("a.css");`) is
      // not a part of its prelude: left in, `@layer a; .x` would be walked as a grouping block.
      const prelude = text.slice(i, open).replace(STATEMENTS, '').trim().replace(/\s+/g, ' ');
      const body = text.slice(open + 1, j - 1);
      if (GROUPING.test(prelude)) walk(body, media ? `${media} ${prelude}` : prelude);
      else if (!prelude.startsWith('@')) {
        const decls = {};
        for (const d of body.split(';')) {
          const k = d.indexOf(':');
          if (k > 0) decls[d.slice(0, k).trim()] = d.slice(k + 1).trim().replace(/\s+/g, ' ');
        }
        out.push({ media, selectors: split(prelude), decls });
      }
      i = j;
    }
  };
  walk(css.replace(/\/\*[\s\S]*?\*\//g, ''), '');
  return out;
}

/** A value without its priority: `600 !important` is the weight 600. */
const bare = (value) => (value === undefined ? undefined : value.replace(/\s*!\s*important$/i, ''));
const isMono = (decls) => /var\(--v4-mono\)|\bmonospace\b/.test(decls['font-family'] || '');
const isCaps = (decls) => bare(decls['text-transform']) === 'uppercase';
const isRound = (value) => value !== undefined && !/^0(px|%)?$/.test(bare(value));

/**
 * The findings of one stylesheet, one line each; none when it keeps the rules. A value is
 * compared without its `!important` and reported as written.
 * @param {string} css
 * @param {string} file the name the lines start with
 * @param {{ sizes?: string[], only?: Record<string, string>, round?: string[] }} [options]
 * @returns {string[]}
 */
export function lintCss(css, file, options = {}) {
  const scale = new Set([...SIZES, ...(options.sizes ?? [])]);
  const only = options.only ?? {};
  const round = new Set(options.round ?? []);
  const rules = parseCss(css);
  const out = [];
  // Where each selector is given a mono family: the place of the rule in the file and whether
  // the declaration is !important — what decides which family of two rules is drawn.
  const important = (value) => /!\s*important$/i.test(value || '');
  const monoRules = new Map();
  rules.forEach((r, at) => {
    if (!isMono(r.decls)) return;
    for (const s of r.selectors) monoRules.set(s, [...(monoRules.get(s) || []), { at, important: important(r.decls['font-family']) }]);
  });
  rules.forEach((r, at) => {
    const d = r.decls;
    const where = `${file}: ${r.selectors.join(', ')}${r.media ? ` (${r.media})` : ''}`;
    for (const [prop, value] of Object.entries(d)) {
      if (prop === 'box-shadow' && bare(value) !== 'none') out.push(`${where} { box-shadow: ${value} } — a surface is flat`);
      if (/gradient\(/.test(value)) out.push(`${where} { ${prop}: ${value} } — no gradients`);
    }
    for (const prop of Object.keys(d).filter((p) => /^border(-[a-z]+)*-radius$/.test(p))) {
      if (!isRound(d[prop])) continue;
      for (const selector of r.selectors) {
        if (!round.has(selector)) out.push(`${file}: ${selector} { ${prop}: ${d[prop]} } — the only round shapes are the ones «round» names`);
      }
    }
    if ('font-weight' in d && !WEIGHTS.includes(bare(d['font-weight']))) {
      out.push(`${where} { font-weight: ${d['font-weight']} } — 600 a title, 500 something to press, 400 text`);
    }
    if (/italic|oblique/.test(d['font-style'] || '')) out.push(`${where} { font-style: ${d['font-style']} } — no italics in a page's own style`);
    if ('font' in d && bare(d.font) !== 'inherit') out.push(`${where} { font: ${d.font} } — a shorthand would carry a size past the scale`);
    const size = bare(d['font-size']);
    if (size !== undefined) {
      if (size in only) {
        if (r.selectors.length !== 1 || r.selectors[0] !== only[size]) out.push(`${where} { font-size: ${d['font-size']} } — that size is ${only[size]}'s alone`);
      } else if (!scale.has(size)) out.push(`${where} { font-size: ${d['font-size']} } is not a step of the scale`);
    }
    if (isCaps(d)) {
      if (isMono(d)) out.push(`${where} — caps are never mono`);
      else {
        // A family the caps rule sets itself is the one its caps are drawn in — unless a mono of
        // the same selector wins the cascade: an !important one, or one later in the file.
        // Cascade layers are not read (parseCss keeps a rule's @media, not its @layer): a page's
        // own stylesheet in the family has none, and the layer's files are not linted.
        const own = 'font-family' in d ? important(d['font-family']) : null;
        const wins = (mono) => own === null || (mono.important !== own ? mono.important : mono.at > at);
        for (const s of r.selectors) {
          if ((monoRules.get(s) || []).some(wins)) out.push(`${file}: ${s} is mono in one rule and caps in another`);
        }
      }
    }
  });
  return out;
}

/**
 * @param {string} text
 * @param {string} file
 * @returns {string[]}
 */
export function lintText(text, file) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const hit = EMOJI.exec(line);
    if (hit) out.push(`${file}:${i + 1}: «${hit[0]}» — no emoji`);
  });
  return out;
}

/**
 * Everything the manifest's `lint` block asks for. `read` answers a repo-relative path with
 * text, or null; `list` answers a folder with the repo-relative paths of its files, or null
 * when the path is not a folder.
 * @param {{ lint?: { css?: string[], text?: string[], sizes?: string[], only?: Record<string, string>, round?: string[] } }} manifest
 * @param {(relPath: string) => string | null} read
 * @param {(relPath: string) => string[] | null} [list]
 * @returns {string[]}
 */
export function findings(manifest, read, list = () => null) {
  const lint = manifest.lint;
  if (!lint || !Array.isArray(lint.css) || !lint.css.length) return ['the manifest has no «lint.css»: name the stylesheets to check'];
  const out = [];
  for (const file of lint.css) {
    const css = read(file);
    if (css === null) out.push(`${file}: missing`);
    else out.push(...lintCss(css, file, lint));
  }
  for (const entry of lint.text ?? []) {
    const files = list(entry) ?? [entry];
    for (const file of files) {
      const text = read(file);
      if (text === null) out.push(`${file}: missing`);
      else out.push(...lintText(text, file));
    }
  }
  return out;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function main() {
  const root = process.cwd();
  // A path of the manifest that leaves the repo is a file, or a folder, that is not there.
  const inside = (rel) => {
    const file = path.resolve(root, rel);
    return file.startsWith(root + path.sep) && existsSync(file) ? file : null;
  };
  const read = (rel) => {
    const file = inside(rel);
    return file && statSync(file).isFile() ? readFileSync(file, 'utf8') : null;
  };
  const TEXT = /\.(html?|css|m?js|jsx?|tsx?|json|md|svg|txt)$/;
  const list = (rel) => {
    const dir = inside(rel);
    if (!dir || !statSync(dir).isDirectory()) return null;
    return readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile() && TEXT.test(e.name))
      .map((e) => path.relative(root, path.join(e.parentPath, e.name)).split(path.sep).join('/'))
      .sort();
  };
  const problems = findings(JSON.parse(readFileSync(path.join(root, 'ds.json'), 'utf8')), read, list);
  for (const line of problems) console.error(line);
  if (problems.length) {
    console.error(`ds-lint: ${problems.length} finding(s)`);
    return 1;
  }
  console.log('ds-lint: the stylesheets keep the rules of the design system');
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
