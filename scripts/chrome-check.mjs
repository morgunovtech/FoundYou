#!/usr/bin/env node
/**
 * chrome-check.mjs — a page's bar and footer against the contract of the family chrome, the
 * snippet in ds/v1/USAGE.md («Service chrome»). A file of the layer
 * (https://s.morgunov.tech/kit/v1/chrome-check.mjs): a service lists it in its ds.json next to
 * ds/v1/USAGE.md, kit/v1/ds-sync.mjs keeps both copies, and the service's CI runs it — so a
 * change of the contract reaches a service as a failing check in the weekly sync PR, not as a
 * bar that quietly differs.
 *
 * What a page is checked for:
 *   the order of the shell      a.skip-link → div.v4-root → header.v4-bar → main#main → footer.v4-foot
 *   the bar                     the same elements and classes as the snippet, in the same order
 *                               (runs of one element count once: two or three languages, five
 *                               links); the nav may be left out whole, and is not compared inside
 *   the mark                    a.v4-service leads to https://s.morgunov.tech/
 *   the language switch         before the theme; every item a link with href and hreflang, one checked
 *   the themes                  light, dark, auto, high-contrast, in this order
 *   the menus                   the toggle of every dropdown — its first child with an
 *                               aria-controls, as chrome.js takes it — is a <button>; every
 *                               aria-controls / aria-labelledby names an id of the bar
 *   the footer                  a span with the build mark (vX.Y.Z, a link to the repository's
 *                               CHANGELOG.md on GitHub, in a new tab), the family's «say thanks or
 *                               report a bug» link to https://s.morgunov.tech/thanks (/en/thanks on
 *                               an English page) and at most two links of the page's own, then the
 *                               privacy plate — and nothing else; a «·» is written «&nbsp;·»
 *   no class or style of the page's own on any of it
 *   chrome.js                   loaded with defer
 *
 * The manifest's `chrome` block:
 *
 *   "chrome": {
 *     "pages":     ["public/index.html", "public/404.html"],
 *     "usage":     "public/ds/v1/USAGE.md",   optional: where the copy of USAGE.md is; by default
 *                                             where `files` puts ds/v1/USAGE.md
 *     "changelog": "CHANGELOG.md",            optional: the build mark is its top entry
 *     "languages": ["ru", "en"]               optional: the hreflang of the switch, in order
 *   }
 *
 *   node scripts/chrome-check.mjs   exit 1 and one line per finding. The manifest is ./ds.json of
 *                                   the folder the command runs in — the repo root; the command
 *                                   takes no path, and reads no file outside that folder.
 *
 * Node >= 22, ESM, no deps. The pure functions are exported: a service that draws its chrome in
 * code (Found You) hands them the markup it renders.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const SITE = 'https://s.morgunov.tech/';
export const THEMES = ['light', 'dark', 'auto', 'high-contrast'];
const BUILD_HREF = /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/blob\/main\/CHANGELOG\.md$/;
// The family's «say thanks or report a bug» page (about-me-page#174): one place for every service.
const THANKS = { ru: 'https://s.morgunov.tech/thanks', en: 'https://s.morgunov.tech/en/thanks' };

/** The elements HTML never closes: they hold nothing, so nothing that follows is their child. */
const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);

/**
 * The start tags of a fragment, in order, each with the place in the list of the element it
 * stands in (-1 at the top): `{ tag, attrs, parent }`. An end tag closes the nearest open
 * element of its name; a void element and a `<… />` hold nothing. Comments, scripts and styles
 * are skipped. Enough for the chrome's markup; not an HTML parser.
 * @param {string} html
 * @returns {Array<{ tag: string, attrs: Record<string, string>, parent: number }>}
 */
export function tree(html) {
  const text = html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, '');
  const out = [];
  const open = [];
  for (const m of text.matchAll(/<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s"'<>/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'<>]+))?)*)\s*(\/?)>/g)) {
    if (m[1]) {
      const at = open.findLastIndex((i) => out[i].tag === m[1].toLowerCase());
      if (at >= 0) open.length = at;
      continue;
    }
    const attrs = {};
    for (const a of m[3].matchAll(/([^\s"'<>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'<>]+)))?/g)) {
      attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    }
    const tag = m[2].toLowerCase();
    out.push({ tag, attrs, parent: open.at(-1) ?? -1 });
    if (!m[4] && !VOID.has(tag)) open.push(out.length - 1);
  }
  return out;
}

/**
 * The start tags of a fragment, in order: `{ tag, attrs }`.
 * @param {string} html
 * @returns {Array<{ tag: string, attrs: Record<string, string> }>}
 */
export function elements(html) {
  return tree(html).map(({ tag, attrs }) => ({ tag, attrs }));
}

/** Elements as `tag.class.class`, runs of the same element collapsed and bare spans left out: the shape of the markup. */
export function skeleton(html) {
  const out = [];
  for (const node of elements(html)) {
    const entry = [node.tag, ...(node.attrs.class ?? '').split(/\s+/).filter(Boolean)].join('.');
    // A bare <span> is a wrapper for a word a script swaps (the language code on a page that
    // has one address for every language): text to the eye, so not a part of the shape.
    if (entry === 'span') continue;
    if (out.at(-1) !== entry) out.push(entry);
  }
  return out;
}

/** The first `<tag …>…</tag>` of the fragment, or ''. */
export function slice(html, tag) {
  return new RegExp(`<${tag}[\\s>][\\s\\S]*?</${tag}>`).exec(html)?.[0] ?? '';
}

const withoutNav = (bar) => bar.replace(/<nav[\s>][\s\S]*?<\/nav>/, '');
const classes = (node) => (node.attrs.class ?? '').split(/\s+/).filter(Boolean);

/**
 * The contract: the markup between the chrome:snippet markers of USAGE.md.
 * @param {string} usageMd
 * @returns {string}
 */
export function contract(usageMd) {
  const snippet = /<!-- chrome:snippet:start -->\n```html\n([\s\S]*?)\n```\n<!-- chrome:snippet:end -->/.exec(usageMd)?.[1];
  if (!snippet) throw new Error('USAGE.md has no chrome snippet (the chrome:snippet markers)');
  return snippet;
}

/**
 * @param {string} bar the page's `<header class="v4-bar">…</header>`
 * @param {string} contractHtml
 * @param {{ languages?: string[] }} [options]
 * @returns {string[]}
 */
export function barFindings(bar, contractHtml, options = {}) {
  const out = [];
  const nodes = elements(bar);
  const want = skeleton(withoutNav(slice(contractHtml, 'header')));
  const have = skeleton(withoutNav(bar));
  if (have.join(' ') !== want.join(' ')) {
    const at = have.findIndex((entry, i) => entry !== want[i]);
    const i = at < 0 ? have.length : at;
    out.push(`the bar is not the contract's markup: element ${i + 1} is «${have[i] ?? 'nothing'}», the contract has «${want[i] ?? 'nothing'}»`);
  }
  const nav = slice(bar, 'nav');
  if (nav) {
    const navNodes = elements(nav);
    if (classes(navNodes[0]).join(' ') !== 'v4-nav v4-dropdown') out.push('the nav of the bar is <nav class="v4-nav v4-dropdown">');
    if (!navNodes.some((n) => classes(n).includes('v4-nav-toggle'))) out.push('the nav has no .v4-nav-toggle (the «Меню» button of a narrow window)');
    if (!navNodes.some((n) => classes(n).includes('v4-bar-mid'))) out.push('the nav has no .v4-bar-mid');
  }
  const mark = nodes.find((n) => classes(n).includes('v4-service'));
  if (mark && mark.attrs.href !== SITE) out.push(`the service mark leads to «${mark.attrs.href ?? ''}», not ${SITE}`);

  const langAt = nodes.findIndex((n) => classes(n).includes('v4-lang'));
  const themeAt = nodes.findIndex((n) => classes(n).includes('v4-theme'));
  if (langAt >= 0 && themeAt >= 0 && langAt > themeAt) out.push('the language switch comes before the theme, which stands at the very edge');
  const links = nodes.filter((n) => classes(n).includes('v4-lang-link'));
  for (const link of links) {
    if (link.tag !== 'a' || !link.attrs.href || !link.attrs.hreflang) {
      out.push(`a language is a link with href and hreflang (the language of a page is its address): <${link.tag} lang="${link.attrs.lang ?? link.attrs.hreflang ?? ''}">`);
    }
  }
  if (links.length && links.filter((n) => n.attrs['aria-checked'] === 'true').length !== 1) out.push('exactly one language is checked');
  if (options.languages) {
    const got = links.map((n) => n.attrs.hreflang ?? '');
    if (got.join() !== options.languages.join()) out.push(`the languages are ${got.join(', ') || 'none'}; expected ${options.languages.join(', ')}`);
  }
  const themes = nodes.filter((n) => 'data-theme-value' in n.attrs).map((n) => n.attrs['data-theme-value']);
  if (themes.join() !== THEMES.join()) out.push(`the themes are ${themes.join(', ') || 'none'}; the family order is ${THEMES.join(', ')}`);

  // chrome.js takes for the toggle of a dropdown its first child that has an aria-controls
  // (`:scope > [aria-controls]`) and finds the panel by the id it names: a dropdown without
  // such a child is skipped by the script and never opens, and one whose first such child is
  // not the button gets its click handler on the wrong element.
  tree(bar).forEach((n, i, all) => {
    if (!classes(n).includes('v4-dropdown')) return;
    const name = `<${n.tag} class="${n.attrs.class}">`;
    const toggle = all.find((child) => child.parent === i && 'aria-controls' in child.attrs);
    if (!toggle || !toggle.attrs['aria-controls']) {
      out.push(`the toggle of ${name} has no aria-controls: chrome.js opens a dropdown by the panel its toggle names`);
    } else if (toggle.tag !== 'button') {
      out.push(`the toggle of ${name} is a <${toggle.tag} aria-controls="${toggle.attrs['aria-controls']}">, not its <button>: chrome.js takes the first child with an aria-controls`);
    }
  });
  const ids = new Set(nodes.map((n) => n.attrs.id).filter(Boolean));
  for (const n of nodes) {
    for (const name of ['aria-controls', 'aria-labelledby']) {
      if (name in n.attrs && !ids.has(n.attrs[name])) out.push(`${name}="${n.attrs[name]}" names no element of the bar`);
    }
  }
  for (const n of nodes) if ('style' in n.attrs) out.push(`<${n.tag} style="…"> — no style of the page's own on the bar`);
  return out;
}

/**
 * @param {string} foot the page's `<footer class="v4-foot">…</footer>`
 * @param {{ version?: string, lang?: string }} [options] lang: the page's <html lang>; an English
 *   page links /en/thanks, a Russian one /thanks, a page in another language either
 * @returns {string[]}
 */
export function footFindings(foot, options = {}) {
  const out = [];
  const nodes = elements(foot).slice(1);
  for (const n of nodes) {
    if (n.tag !== 'span' && n.tag !== 'a') out.push(`<${n.tag}> in the footer: it holds a line of text and the privacy plate, nothing else`);
    for (const c of classes(n)) if (c !== 'v4-build' && c !== 'v4-foot-privacy') out.push(`class="${c}" in the footer — no class of the page's own on it`);
    if ('style' in n.attrs) out.push(`<${n.tag} style="…"> — no style of the page's own on the footer`);
  }
  if (nodes[0]?.tag !== 'span' || classes(nodes[0] ?? { attrs: {} }).length) out.push('the footer starts with a plain <span>: the line with the build mark');
  const plate = nodes.at(-1);
  if (!plate || !classes(plate).includes('v4-foot-privacy')) out.push('the footer ends with the privacy plate, .v4-foot-privacy');
  if (nodes.filter((n) => classes(n).includes('v4-foot-privacy')).length > 1) out.push('one privacy plate');
  const line = nodes.filter((n) => n.tag === 'a' && !classes(n).includes('v4-foot-privacy'));
  const build = line[0];
  if (!build || !classes(build).includes('v4-build')) {
    out.push('the first link of the footer is the build mark, a.v4-build');
  } else {
    if (!BUILD_HREF.test(build.attrs.href ?? '')) out.push(`the build mark leads to the repository's CHANGELOG.md on GitHub, not «${build.attrs.href ?? ''}»`);
    if (build.attrs.target !== '_blank' || build.attrs.rel !== 'noopener noreferrer') out.push('the build mark opens in a new tab: target="_blank" rel="noopener noreferrer"');
    const text = new RegExp(`<a[^>]*class="v4-build"[^>]*>([^<]*)</a>`).exec(foot)?.[1] ?? '';
    if (!/^v\d+\.\d+\.\d+$/.test(text)) out.push(`the build mark reads «${text}», not vX.Y.Z`);
    else if (options.version && text !== `v${options.version}`) out.push(`the build mark reads ${text}; the top entry of the changelog is v${options.version}`);
  }
  // The thanks link stands right after the build mark, in the same line: the next element of the
  // fragment, a child of the span that holds the mark (the year may sit in a span before it).
  const parts = tree(foot);
  const at = parts.findIndex((n) => n.tag === 'a' && classes(n).includes('v4-build'));
  const next = at >= 0 ? parts[at + 1] : undefined;
  const thanks = next?.tag === 'a' && next.parent === parts[at].parent && parts[next.parent]?.parent === 0 ? next : undefined;
  const lang = (options.lang ?? '').toLowerCase().split('-')[0];
  const wanted = THANKS[lang] ? [THANKS[lang]] : Object.values(THANKS);
  if (!thanks || !wanted.includes(thanks.attrs.href ?? '') || classes(thanks).length) {
    out.push(`the link after the build mark is the family's «say thanks or report a bug»: <a href="${wanted.join('» or «')}">`);
  }
  if (line.length > 4) out.push(`${line.length - 2} links of the page's own in the footer; the slot holds two`);
  const visible = foot.replace(/<[^<>]*>/g, '');
  if (/(?<!&nbsp;| )·/.test(visible)) out.push('a «·» of the footer is written «&nbsp;·»: a row must not start with a separator');
  return out;
}

/**
 * A whole page.
 * @param {string} html
 * @param {string} contractHtml
 * @param {{ languages?: string[], version?: string }} [options]
 * @returns {string[]}
 */
export function pageFindings(html, contractHtml, options = {}) {
  const out = [];
  const body = html.slice(Math.max(0, html.search(/<body[\s>]/)));
  const order = [
    ['<a href="#main" class="skip-link">', /<a\b(?=[^>]*\bclass="skip-link")(?=[^>]*\bhref="#main")[^>]*>/],
    ['<div class="v4-root">', /<div\b[^>]*\bclass="v4-root"[^>]*>/],
    ['<header class="v4-bar">', /<header\b[^>]*\bclass="v4-bar"[^>]*>/],
    ['<main id="main">', /<main\b[^>]*\bid="main"[^>]*>/],
    ['<footer class="v4-foot">', /<footer\b[^>]*\bclass="v4-foot"[^>]*>/],
  ];
  let at = -1;
  for (const [name, pattern] of order) {
    const i = body.search(pattern);
    if (i < 0) out.push(`${name} is missing`);
    else if (i < at) out.push(`${name} stands before the part it follows`);
    else at = i;
  }
  if (!/<body\b[^>]*\bclass="(?:[^"]*\s)?v4-page(?:\s[^"]*)?"/.test(html)) out.push('<body> has no class v4-page');
  const first = elements(body.replace(/^<body[^>]*>/, ''))[0];
  if (first && !classes(first).includes('skip-link')) out.push('the skip link is the first element of <body>');
  const bar = /<header\b[^>]*\bclass="v4-bar"[\s\S]*?<\/header>/.exec(body)?.[0];
  if (bar) out.push(...barFindings(bar, contractHtml, options));
  const foot = /<footer\b[^>]*\bclass="v4-foot"[\s\S]*?<\/footer>/.exec(body)?.[0];
  const lang = tree(html).find((n) => n.tag === 'html')?.attrs.lang;
  if (foot) out.push(...footFindings(foot, { ...options, lang: options.lang ?? lang }));
  if (!/<script\b(?=[^>]*\bdefer\b)[^>]*\bsrc="[^"]*chrome\.js(?:\?v=[0-9a-z]+)?"/.test(html)) out.push('chrome.js is not loaded (a <script defer src="…chrome.js">)');
  return out;
}

/** The release a changelog names first: `## 1.2.3 — …` or `- v1.2.3 — …`. */
export function topVersion(changelog) {
  return /^(?:##\s+|-\s+)v?(\d+\.\d+\.\d+)\b/m.exec(changelog)?.[1] ?? null;
}

/**
 * Everything the manifest's `chrome` block asks for.
 * @param {{ root: string, files?: Record<string, string>, paths?: Record<string, string>,
 *   chrome?: { pages?: string[], usage?: string, changelog?: string, languages?: string[] } }} manifest
 * @param {(relPath: string) => string | null} read
 * @returns {string[]}
 */
export function findings(manifest, read) {
  const chrome = manifest.chrome;
  if (!chrome || !Array.isArray(chrome.pages) || !chrome.pages.length) return ['the manifest has no «chrome.pages»: name the pages to check'];
  const usagePath = chrome.usage ?? manifest.paths?.['ds/v1/USAGE.md'] ?? path.posix.join(manifest.root, 'ds/v1/USAGE.md');
  const usage = read(usagePath);
  if (usage === null) return [`${usagePath}: missing — the contract is the copy of ds/v1/USAGE.md (list it in «files»)`];
  let contractHtml;
  try {
    contractHtml = contract(usage);
  } catch (err) {
    return [`${usagePath}: ${err instanceof Error ? err.message : err}`];
  }
  const options = { languages: chrome.languages };
  if (chrome.changelog) {
    const changelog = read(chrome.changelog);
    const version = changelog === null ? null : topVersion(changelog);
    if (version === null) return [`${chrome.changelog}: no top entry «## X.Y.Z — …» or «- vX.Y.Z — …»`];
    options.version = version;
  }
  const out = [];
  for (const page of chrome.pages) {
    const html = read(page);
    if (html === null) out.push(`${page}: missing`);
    else out.push(...pageFindings(html, contractHtml, options).map((line) => `${page}: ${line}`));
  }
  return out;
}

// ── CLI ─────────────────────────────────────────────────────────────────────

function main() {
  const root = process.cwd();
  // A path of the manifest that leaves the repo is a file that is not there.
  const read = (rel) => {
    const file = path.resolve(root, rel);
    return file.startsWith(root + path.sep) && existsSync(file) ? readFileSync(file, 'utf8') : null;
  };
  const problems = findings(JSON.parse(readFileSync(path.join(root, 'ds.json'), 'utf8')), read);
  for (const line of problems) console.error(line);
  if (problems.length) {
    console.error(`chrome-check: ${problems.length} finding(s)`);
    return 1;
  }
  console.log('chrome-check: the bar and the footer are the family chrome');
  return 0;
}

// Run from the command line? Real paths on both sides: Node resolves symlinks in import.meta.url,
// not in argv[1] (about-me-page#168). No argv[1] throws, and that is «no».
const isMain = () => { try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; } };

// A crash is a finding too: exit 1 with its message, never a green 0.
const run = () => {
  try {
    return main();
  } catch (err) {
    console.error(err instanceof Error ? err.message : err);
    return 1;
  }
};

if (isMain()) process.exit(run());
