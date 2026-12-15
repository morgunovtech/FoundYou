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
import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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

/**
 * A text cut at every `sep` that stands outside parentheses and quoted strings: the commas of a
 * selector list (`:is(:focus-within, :hover)` stays whole), the semicolons of a block or of the
 * statements before one (`url(data:image/png;base64,…)` stays whole).
 * @param {string} text
 * @param {string} sep one character
 * @returns {string[]}
 */
export function splitTop(text, sep) {
  const parts = [];
  let depth = 0;
  let quote = '';
  let cur = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\' && i + 1 < text.length) cur += text[i++];
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth = Math.max(0, depth - 1);
    else if (ch === sep && depth === 0) {
      parts.push(cur);
      cur = '';
      continue;
    }
    cur += text[i];
  }
  parts.push(cur);
  return parts;
}

/** A prelude without the statement at-rules it starts with (`@layer reset, page;`, `@import url("a.css");`). */
const withoutStatements = (prelude) => {
  const parts = splitTop(prelude, ';');
  let n = 0;
  while (n < parts.length - 1 && /^\s*@/.test(parts[n])) n++;
  return parts.slice(n).join(';');
};

/**
 * A stylesheet as a flat list of rules: comments dropped, a rule inside @media (@supports,
 * @container, @layer) keeps the query as its `media`, @keyframes and @font-face are skipped.
 * A selector list is split at its top-level commas and a block at its top-level semicolons
 * (splitTop). Enough for the layer and the pages built on it; not a CSS parser.
 * @param {string} css
 * @returns {Array<{ media: string, selectors: string[], decls: Record<string, string> }>}
 */
export function parseCss(css) {
  const out = [];
  const split = (list) => splitTop(list, ',').map((part) => part.trim());
  const walk = (text, media) => {
    let i = 0;
    for (let open = text.indexOf('{', i); open >= 0; open = text.indexOf('{', i)) {
      let depth = 1;
      let j = open + 1;
      for (; depth > 0 && j < text.length; j++) depth += text[j] === '{' ? 1 : text[j] === '}' ? -1 : 0;
      // A statement at-rule before the block (`@layer reset, page;`, `@import url("a.css");`) is
      // not a part of its prelude: left in, `@layer a; .x` would be walked as a grouping block.
      const prelude = withoutStatements(text.slice(i, open)).trim().replace(/\s+/g, ' ');
      const body = text.slice(open + 1, j - 1);
      if (GROUPING.test(prelude)) walk(body, media ? `${media} ${prelude}` : prelude);
      else if (!prelude.startsWith('@')) {
        const decls = {};
        for (const d of splitTop(body, ';')) {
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
/** A `font-family` that names no family of its own. */
const NO_FAMILY = /^(inherit|unset|revert|revert-layer)$/i;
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
  // Every family a selector is given, mono or not: the place of the rule in the file and whether
  // the declaration is !important — what decides which family of several rules is drawn.
  // `inherit`, `unset` and `revert` give none: the family is then the parent's, which a
  // stylesheet read alone cannot know (`unknown`). Such a declaration still takes its place in
  // the cascade: where it wins, a sans it overrides no longer answers for the text.
  const important = (value) => /!\s*important$/i.test(value || '');
  const families = new Map();
  rules.forEach((r, at) => {
    if (!('font-family' in r.decls)) return;
    const unknown = NO_FAMILY.test(bare(r.decls['font-family']).trim());
    const given = { at, important: important(r.decls['font-family']), mono: !unknown && isMono(r.decls), unknown, media: r.media || '' };
    for (const s of r.selectors) families.set(s, [...(families.get(s) || []), given]);
  });
  // The one the cascade draws among `given`: an !important declaration over a plain one, else
  // the later.
  const winner = (given) => given.reduce((win, f) => (!win || (f.important === win.important ? f.at > win.at : f.important) ? f : win), null);
  // Whether the caps of a rule under `media` ('' — under none) are ever drawn in mono. A family
  // given under a condition counts only where that condition holds: a sans inside @media does
  // not take the mono away outside it. So the cascade is resolved once with the conditions of
  // the caps rule alone, and once more with each other condition the selector is given a
  // family under.
  // Two chains that can never hold together: each names one medium, `print` or `screen`, and
  // they differ. Nothing else about a query is read — a list, a `not` or a feature alone names
  // no medium, and such conditions are taken as able to hold at once.
  const medium = (chain) => {
    for (const [, query] of chain.matchAll(/@media\s+([^@]*)/gi)) {
      const one = query.includes(',') ? null : /^(?:only\s+)?(print|screen)\b/i.exec(query.trim());
      if (one) return one[1].toLowerCase();
    }
    return null;
  };
  const apart = (a, b) => Boolean(medium(a) && medium(b) && medium(a) !== medium(b));
  const monoCaps = (s, media) => {
    const given = families.get(s) || [];
    // A family holds under a chain of conditions when its own chain is that one or encloses it:
    // parseCss joins a nested at-rule to the ones around it with a space, so the chain goes on
    // with ` @` — `@media screen` encloses `@media screen @supports (…)`, not `@media screen , print`.
    const under = (f, chain) => f.media === '' || f.media === chain || chain.startsWith(`${f.media} @`);
    const others = new Set(given.filter((f) => !under(f, media) && !apart(f.media, media)).map((f) => f.media));
    // Where the winner is the parent's family, the text may be any mono the selector was given.
    const drawnMono = (set) => { const win = winner(set); return Boolean(win && (win.unknown ? set.some((f) => f.mono) : win.mono)); };
    return [media, ...others].some((also) => drawnMono(given.filter((f) => under(f, media) || under(f, also))));
  };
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
        // The caps are drawn in the family that wins the cascade among every rule of the same
        // selector — the caps rule's own, an earlier one, a later one: a mono that a later sans
        // overrides wherever the caps apply is not a finding, a mono left standing by
        // `font-family: inherit` (also one that undoes that sans), or outside the @media of the
        // sans, is.
        // Cascade layers are not read (parseCss keeps a rule's @media, not its @layer): a page's
        // own stylesheet in the family has none, and the layer's files are not linted.
        for (const s of r.selectors) {
          if (monoCaps(s, r.media || '')) out.push(`${file}: ${s} is mono in one rule and caps in another`);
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

// Run from the command line? Real paths on both sides: Node resolves symlinks in import.meta.url,
// not in argv[1] (about-me-page#168). No argv[1] throws, and that is «no».
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };

if (isMain()) {
  try {
    process.exit(main());
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  }
}
