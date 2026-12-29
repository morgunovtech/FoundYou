# morgunov.tech design system — v1 — integration guide

A zero-build, framework-agnostic CSS layer. Any morgunov.tech service (static
HTML, Worker-served HTML, or a framework app) can adopt the shared look by
linking these files — no npm, no package install.

License: the layer is MIT (© Semyon Morgunov, [LICENSE](../../LICENSE) in the repository); the IBM Plex fonts it links are © IBM Corp. under the SIL Open Font License 1.1 ([fonts/OFL.txt](../../fonts/OFL.txt)).

## What's in the layer

| File | What it gives you | Reusable? |
|------|-------------------|-----------|
| `tokens.css` | colour + type tokens (`--v4-*`) for 4 themes | **the brand source of truth** |
| `fonts.css` | `@font-face` for IBM Plex Sans (400/500/600, italic 400/600) + Mono (400/500) | yes |
| `base.css` | reset, body/type defaults, `.sr-only`, `.skip-link` | yes |
| `components.css` | top bar, service mark, language switch, theme switcher, buttons (`.v4-btn`), section heads, lists, prose, footer, focus ring, `.v4-root` shell | yes |
| `chrome.js` | the behaviour of the bar: theme, the dropdown controller, anchor navigation; it stores one key, `theme-preference` | yes — required with the service chrome |
| `theme-init.js` | the theme before the first paint (`data-theme` from `theme-preference`) | yes — its text inline in `<head>`, or a copy served from the page's own origin |
| `lang-init.js` | the language of `/`: the browser's, unless the reader came from a page of the same site — see «Language» | yes, on the page at `/` of a site with more than one language — a copy served from the page's own origin |

Next to the layer stands the **family kit**, `/kit/v1/`: the tools a service's
CI runs (`ds-sync.mjs`, `ds-lint.mjs`, `chrome-check.mjs`), the tool that
builds its language pages (`locale-pages.mjs`) and what its Functions do the
same way as the others' (`edge.js`). A browser never loads it
— see «Family kit».

**Not** in the layer (page-specific to s.morgunov.tech, do not expect them):
hero, stats strip, career/ventures tables, product/use cards, /collaborate
pricing, contact block. Build your own page layout on top of the tokens.

## Canonical origin

Served today from **`https://s.morgunov.tech/ds/v1/`** (CORS `*` is enabled on
`/ds/*` and `/fonts/*`, so cross-origin CSS **and** webfonts load fine).

> `s.morgunov.tech` is the only host that serves the layer: the apex
> `morgunov.tech` and `www` answer with a 301 to it (a Cloudflare Redirect
> Rule), so never point stylesheets at them. If the layer ever moves — to a
> dedicated `ds.morgunov.tech`, say — only the host below changes; the paths
> stay identical.

Cross-origin fonts work without absolute URLs: `@font-face` resolves its
`url("/fonts/…")` against the **stylesheet's** origin (s.morgunov.tech), not the
consuming page — and the woff2 responses now send `Access-Control-Allow-Origin`.

## Drop-in `<head>` snippet

Paste into any service's `<head>`. Load order matters:
**fonts → tokens → base → components → (your page CSS)**.

```html
<!-- morgunov.tech design system v1 -->
<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/fonts.css?v=499be680" />
<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/tokens.css?v=50fa198d" />
<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/base.css?v=03b78c6e" />
<link rel="stylesheet" href="https://s.morgunov.tech/ds/v1/components.css?v=998bd07f" />
```

Plain render-blocking links, as s.morgunov.tech itself ships them. Do not swap
them in with a preload and an inline `onload`: a `script-src 'self'` policy
blocks the handler and the page stays unstyled.

The `?v=` values are content hashes; keep them current (the source repo bumps
them automatically via `scripts/version-stamp.py`). The `/ds/v1/` path is the
major version — breaking changes ship as `/ds/v2/`.

## Theme mechanism (required)

Tokens switch on a `data-theme` attribute on `<html>` (`dark` / `high-contrast`;
absence = light). Set it **before first paint** to avoid a flash. The script
that does it is a file of the layer, `theme-init.js`: it reads the choice
(`theme-preference` in `localStorage`, the key `chrome.js` writes; `auto` when
there is none), sets `data-theme` to the resolved theme and
`data-theme-preference` to the choice itself, and gives a chosen theme its
`theme-color`. Inline its text in `<head>`, before the stylesheet links:

<!-- theme:snippet:start -->
```html
<script>
  (function () {
    var d = document.documentElement;
    var p = 'auto';
    try { p = localStorage.getItem('theme-preference') || 'auto'; } catch (e) {}
    var t = p === 'auto' ? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light') : p;
    d.setAttribute('data-theme', t);
    d.setAttribute('data-theme-preference', p);
    if (p !== 'auto') {
      var c = t === 'dark' ? '#14130f' : t === 'high-contrast' ? '#000000' : '#edeae5';
      var m = document.querySelectorAll('meta[name="theme-color"]');
      for (var i = 0; i < m.length; i++) m[i].setAttribute('content', c);
    }
  })();
</script>
```
<!-- theme:snippet:end -->

A page whose CSP allows scripts of its own origin only keeps a copy of the file
instead — `ds.json` lists `ds/v1/theme-init.js`, `ds-sync.mjs` keeps it equal to
this one (see «Family kit») — and loads it the same way, in `<head>`, before the
stylesheets, without `defer`:

```html
<script data-cfasync="false" src="/ds/v1/theme-init.js?v=HASH"></script>
```

The `try/catch` matters: `localStorage` itself throws when storage is blocked
(Chrome «block all cookies», some webviews) and an unguarded read would leave
the page without a theme. Nothing else goes into this script: no second
storage key, no migration of an older one, no redirect (the language has a
script of its own — see «Language»).

## Language (required for a family service)

The language of a page is its address: `/` is Russian, `/en/` is English, a
third language gets its own prefix (`/uz/`). The switch in the bar is a list of
real links (`<a class="v4-lang-link" hreflang="en" href="/en/">`), so a crawler,
a shared link and a visitor without JavaScript all get the language the address
names. Every address names its twins with `<link rel="alternate" hreflang>`;
`x-default` is `/`.

One address is not anyone's choice — `/`, where a reader lands who asked for no
language. There, and only there, `lang-init.js` moves the reader to the page in
their language (owner, 2026-12-09: a reader with an English browser must not be
met in Russian):

1. a reader who came from a page of the same site stays — they followed a link
   to `/`, the menu's link to the first language, so `/` is their choice. The
   script compares `document.referrer` with the page's origin; nothing is
   stored;
2. else the first language of the browser (`navigator.languages`) the page has
   an `hreflang` line for;
3. else nothing: `/` is the `x-default`.

A service stores no language (owner, 2026-12-09: Found You, Fingerprint and
Good Pass keep the theme and nothing else): `chrome.js` writes one key,
`theme-preference`. The price: the choice holds while the reader follows links,
and `/` opened from a bookmark follows the browser again. Rule 1 needs the
referrer the site's own pages send, so the `Referrer-Policy` of a service is
`same-origin` or `strict-origin-when-cross-origin`, never `no-referrer`.

`/en/` and `/uz/` are never moved from — a link to a language page opens that
language. A crawler and a driven browser (`navigator.webdriver`, a bot's
user agent) are not moved either: a search engine renders pages with an English
browser and must find the Russian page at `/`. The move is `location.replace`,
keeps the query and the hash, and happens before the first paint — load the
script in `<head>`, after the `hreflang` lines it reads, without `defer`:

```html
<script data-cfasync="false" src="/ds/v1/lang-init.js?v=HASH"></script>
```

A service keeps a copy (`ds.json` lists `ds/v1/lang-init.js`, as it does
`theme-init.js`) at the layer's own place, `<root>/ds/v1/lang-init.js`:
`ds-sync.mjs` keeps a pin written as `ds/v1/<file>?v=`, and the pin is what
tells a cache the file changed. Do not move the copy with `paths`: at a shorter
address it has no pin `ds-sync` follows, so it must then be served
`Cache-Control: no-cache` — the same holds for `theme-init.js`.
`data-cfasync="false"` keeps Cloudflare's Rocket Loader, should
it ever be switched on, from putting the move off. The page at `/` loads it; a
template that also serves `/en/` may carry the tag — the script returns at once
on any other address.

### A site that remembers the choice (s.morgunov.tech)

A site may keep the menu's choice, so that it holds for a bookmark too. Its own
script — not `chrome.js` — writes the `hreflang` of the clicked language link
under `lang-preference`, on every page that has the menu:

```js
document.addEventListener('click', (event) => {
  const link = event.target && event.target.closest ? event.target.closest('a.v4-lang-link[hreflang]') : null;
  if (!link) return;
  try { localStorage.setItem('lang-preference', link.getAttribute('hreflang')); } catch (e) { /* not persisted */ }
});
```

`lang-init.js` reads that key before rules 1–3: a reader who picked Russian
stays on `/`, one who picked English is moved to `/en/`. `lang-preference` is
the one key for the language in the whole family, next to `theme-preference`; a
page of such a site that lists what it stores names both keys.

## Service chrome (required for a family service)

A page on `*.morgunov.tech` made for people repeats the chrome of the main
site: the same bar, the language and theme controls in the same place, the
same footer. A visitor who knows one page of the family knows them all — a
header of the service's own makes them learn the interface again. «Tokens
only» is for two cases: a page other people host themselves (see
«Self-contained consumers») and a document for print.

| Part | Markup | Rule |
|------|--------|------|
| Skip link | `a.skip-link`, first in `<body>` | leads to `#main` |
| Shell | `div.v4-root` | up to 1280px wide |
| Bar | `header.v4-bar` | the full width of the shell, an ink rule under it |
| Service mark | `a.v4-service` → `https://s.morgunov.tech/` | `MORGUNOV.TECH / NAME`; at 640px and below only the name shows |
| Navigation | `nav.v4-nav.v4-dropdown` with `.v4-bar-mid` | at most five links; a «Меню» dropdown at 960px and below (640px before v4.0.0 of s.morgunov.tech — five links do not fit one line under ~750px); leave the whole `nav` out when the page has no sections. A service lists its own sections here, never the site's menu: the mark is its way back to the site (owner, 2026-11-25). The current page's link carries `aria-current="page"` (the orange underline; the round mark in the phone's panel). Links of one kind may share a group — `div.v4-dropdown.v4-nav-group` > `button.v4-nav-group-btn[aria-controls]` + `div.v4-menu.v4-nav-sub` of `a.v4-menu-item` (a disclosure, no `role="menu"`; `.is-current` on the group when one of its pages is); in the phone's panel the toggle is hidden and the group's links stand between two hairlines, with no caption — a caption among links reads as a link that does not work, v4.16.0 of the origin) |
| On-page line | `nav.v4-onpage` right after the hero | a page's sections when the bar lists the site's pages (s.morgunov.tech since v3.0.0): a quiet line of links in sentence case, set apart by space (no «·»: it started the second row on a phone), no buttons. The links are words of a line of text, one a line in the markup (the space between them is where the line wraps); a line that wraps splits evenly (`text-wrap: balance`) |
| Language | `.v4-dropdown.v4-lang` | `RU ⌄`; the items are links to the same page in the other language |
| Theme | `.v4-dropdown.v4-theme` | the icon button; four items in this order: light, dark, auto, high contrast |
| Footer | `footer.v4-foot` | under a hairline: name · year · the build mark · «Сказать спасибо или сообщить об ошибке» as a quiet line of text (s.morgunov.tech itself: the build mark and that link) (then at most two links of the page's own), and the privacy line as a small framed nameplate on the right — and nothing else |
| Build mark | `a.v4-build` in the footer | the release, `vX.Y.Z`; a link to the repository's `CHANGELOG.md` on GitHub, in a new tab |

The right edge has one order everywhere: language, then theme at the very
edge. Labels, icons and the behaviour of the menus are the site's, not
look-alikes.

<!-- chrome:snippet:start -->
```html
<body class="v4-page">
  <a href="#main" class="skip-link">Перейти к основному содержимому</a>
  <div class="v4-root">
    <header class="v4-bar" id="top">
      <a class="v4-service" href="https://s.morgunov.tech/"><span class="v4-service-family">morgunov.tech</span><span class="v4-service-sep" aria-hidden="true">/</span><span class="v4-service-name">Service</span></a>
      <nav class="v4-nav v4-dropdown" aria-label="Основная навигация">
        <button class="v4-bar-btn v4-nav-toggle" type="button" aria-controls="site-nav">Меню<svg class="v4-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"></path></svg></button>
        <div class="v4-bar-mid" id="site-nav">
          <a href="#check">Проверка</a>
          <a href="#how">Как это работает</a>
        </div>
      </nav>
      <div class="v4-bar-right">
        <div class="v4-dropdown v4-lang">
          <button class="v4-bar-btn v4-lang-btn" type="button" aria-haspopup="menu" aria-controls="lang-menu" id="lang-toggle" aria-label="RU — сменить язык">RU<svg class="v4-chevron" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"></path></svg></button>
          <div class="v4-menu" id="lang-menu" role="menu" aria-labelledby="lang-toggle">
            <a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="true" href="/" hreflang="ru" lang="ru">Русский</a>
            <a class="v4-menu-item v4-lang-link" role="menuitemradio" aria-checked="false" href="/en/" hreflang="en" lang="en">English</a>
          </div>
        </div>
        <div class="v4-dropdown v4-theme">
          <button class="v4-icon-btn" type="button" aria-haspopup="menu" aria-controls="theme-menu" id="theme-toggle" aria-label="Сменить тему оформления">
            <svg class="v4-icon-sun" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" aria-hidden="true"><circle cx="8" cy="8" r="3"></circle><path d="M8 1v2M8 13v2M1 8h2M13 8h2M3.5 3.5l1.4 1.4M11.1 11.1l1.4 1.4M3.5 12.5l1.4-1.4M11.1 4.9l1.4-1.4"></path></svg>
            <svg class="v4-icon-moon" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.5 9A6 6 0 1 1 7 2.5a4.5 4.5 0 0 0 6.5 6.5z"></path></svg>
            <svg class="v4-icon-contrast" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><circle cx="8" cy="8" r="6"></circle><path d="M8 2v12a6 6 0 0 0 0-12z" fill="currentColor"></path></svg>
          </button>
          <div class="v4-menu v4-theme-menu" id="theme-menu" role="menu" aria-labelledby="theme-toggle">
            <button class="v4-menu-item v4-theme-btn" type="button" role="menuitemradio" data-theme-value="light" aria-checked="false">Светлая</button>
            <button class="v4-menu-item v4-theme-btn" type="button" role="menuitemradio" data-theme-value="dark" aria-checked="false">Тёмная</button>
            <button class="v4-menu-item v4-theme-btn" type="button" role="menuitemradio" data-theme-value="auto" aria-checked="false">Авто</button>
            <button class="v4-menu-item v4-theme-btn" type="button" role="menuitemradio" data-theme-value="high-contrast" aria-checked="false">Высокий контраст</button>
          </div>
        </div>
      </div>
    </header>

    <main id="main">
      <!-- the page -->
    </main>

    <footer class="v4-foot">
      <span>morgunov.tech / service&nbsp;· 2026&nbsp;· <a class="v4-build" href="https://github.com/morgunovtech/SERVICE/blob/main/CHANGELOG.md" target="_blank" rel="noopener noreferrer">v1.2.3</a>&nbsp;· <a href="https://s.morgunov.tech/thanks">Сказать спасибо или сообщить об ошибке</a></span>
      <span class="v4-foot-privacy">Без cookies, трекеров и аналитики</span>
    </footer>
  </div>
  <script defer src="https://s.morgunov.tech/ds/v1/chrome.js?v=95d19695"></script>
</body>
```
<!-- chrome:snippet:end -->

English labels: «Skip to main content», «Main navigation», «Menu», «EN — change
language», «Change colour theme», «Light», «Dark», «Auto», «High contrast»,
«No cookies, trackers or analytics», «Say thanks or report a bug» (its link:
`https://s.morgunov.tech/en/thanks`).

**Build mark.** The footer names the release, not a commit: `vX.Y.Z`, the top entry of the
service's `CHANGELOG.md`. It is a link, and it always leads to the same place: that file in the
service's repository on GitHub (`https://github.com/<owner>/<repo>/blob/main/CHANGELOG.md`), where a
visitor reads the history of versions. Not a modal, not the releases page (a release may be missing,
the changelog is not), not a commit. A service whose repository is private has no build mark.

**Footer.** One module for every page of the family, as the bar is. The left span reads
`morgunov.tech / <service> · <year> · vX.Y.Z` (on this site, which is the family itself, the build
mark alone: `vX.Y.Z` — since v4.9.2 of the origin it drops its own name, which the address bar
already says, and the year, which the changelog dates), the right span is the privacy line, and nothing else goes in:
no date, no commit, no icon, no button, no second line. Since v4.1.0 of the origin the left span
is plain text — 14px, sentence case, the secondary ink — and the privacy line is a **nameplate**:
11px caps in a thin frame, the way a maker's plate sits on the back of a device (the one text of
a page under 12px). It says what the service promises in a few words («Без cookies, трекеров и
аналитики», «Everything is computed in your browser»); on a phone it sits under the line. It may
be a link to where the promise is explained (`<a class="v4-foot-privacy" href="…">`): no underline, the
words and the frame take the orange under the pointer. On s.morgunov.tech it was one from v4.13.0 to
v4.16.0 — to «Как устроен этот сайт» on `/uses` — and is the span again while that page waits for a
rewrite; a service keeps the span or links its own page. The
markup: the line's span, then the plate. Right after the build mark every page of the family puts
the same link, **«Сказать спасибо или сообщить об ошибке»** → `https://s.morgunov.tech/thanks`
(an English page: «Say thanks or report a bug» → `https://s.morgunov.tech/en/thanks`; this site
links its own `/thanks`): one place where a reader of any service thanks or reports a problem
(about-me-page#174). Then it has one slot, as the bar has its nav: a page may put **up to two links
of its own**, each as `&nbsp;· <a>label</a>`, plain text links. A third link does not fit the slot —
it belongs on the page. A service with nothing to link leaves the slot empty, as the snippet above does.
A «·» of the line is written with a no-break space before it (`&nbsp;·`), as in the snippet: on a
phone the line wraps, and a row must not start with a separator. The build mark is a word of the
line, in the line's own face (it was mono until v4.1.0 of the origin).

`chrome.js` is the site's `script.js` without its site-only parts — a checked
twin (`scripts/build-chrome.mjs`), so the menus of a service behave exactly as
on the site: one open at a time, Escape, outside click, focus-out, arrow keys,
the «theme-preference» key shared across the family's pages of one origin. It
needs nothing but the markup above and stamps `data-js` on `<html>`; without it
a `:focus-within` fallback still opens the panels, so nothing depends on
JavaScript. The theme-init script of «Theme mechanism» stays in `<head>`.

Then apply the page class on `<body>`:

```html
<body class="v4-page">
```

## Composition rules

Nine rules for a page of the family. On this site they are tests (`tests/composition.test.mjs`);
a service keeps to them by reading this list.

1. **One state — one sign, and never colour alone.** The selected item of a menu is a round mark
   before its label (`.v4-menu-item[aria-checked="true"]::before`), not coloured text in a frame.
   A toggle the script focused after a mouse click shows no focus ring (`chrome.js` marks that
   focus with `data-pointer-focus`) and no focus colour either — it does not stay orange after
   the click; reached from the keyboard, it keeps both. A toggle whose menu is open is orange.
   Hover is orange text for a control and a menu item, the full ink for a link of the bar; do not
   add a frame, an underline or a fill to say the same thing twice — in the bar the underline is
   the current page's sign and nothing else's.
2. **A number marks a sequence.** «Step 1 of 6» is a sequence. Sections of a page are not: a
   section head is a title and the rule under it, no «01».
3. **A link that leads on names what is behind it**, as a noun phrase: «Все проекты на GitHub»,
   not «Подробнее». A link that leaves the site ends with where it leads and carries «↗»; a link
   to a page of the same site carries «→». The glyph is added by the markup or the renderer, in
   an `aria-hidden` span after the label, never typed into the label. The «↗» is not the
   character: the IBM Plex subsets carry no arrow but ↑ ↓, and a system «↗» is a hairline from a
   symbol font, so the mark is the line's own «→» turned 45° —
   `<span class="v4-out" aria-hidden="true">&#8288;<span class="v4-ne">→</span></span>` (`.v4-ne`
   and `.v4-out` in `components.css`). Copy it whole: the turned arrow is a box, and a line may
   break before a box even after a no-break space — `.v4-out` does not wrap and opens with a word
   joiner (`&#8288;`), so the arrow never starts a line alone; the gap before the arrow is its
   margin, so the underline of a link ends at its last word.
4. **A row in a list of publications says when and where**: `06.2025 · YouTube`, the label
   column of the table — the one place a page uses mono.
   The place is the platform, taken from the address. No free-text tag, no filled chip.
5. **One button in a block.** The second way to do the same thing is a line of text with a link
   («Или на почту …»), not a second button. One action has one label on every page: a button
   that opens the Telegram chat reads «Написать в Telegram» / “Message me on Telegram” wherever
   it stands. A link to read more first is not part of the
   button row. The one exception on this site is the contact of /collaborate (v4.9.0): a
   company's PR writes by e-mail or Telegram as it prefers, so it offers two equal buttons —
   e-mail first — and the address and the handle as a line under them.
6. **The build mark** — see «Service chrome».
7. **The only round shape is the live dot** (`.v4-live-dot`) and its two relatives, the busy mark
   of a button and the selected-item mark of a menu. Everything else keeps `border-radius: 0`. A
   live dot stands next to something that is running now (a service, a check in progress), not
   next to a word that already says «now» — and not beside every item of a list titled «Работает»,
   where it says nothing (this site shows none since v4.1.0).
8. **One voice.** Every size is one of the scale below; there is ONE caption style (sans caps);
   mono is the label column of a table (a period, a year, a date) and inline code — never caps,
   never a link, and not a number inside a line of text (a version, a count and the build mark
   are set in the line's own face); weight says the role (600 a title, 500 something to press,
   400 text); no italics in the chrome — the italic faces of `fonts.css` (400 and 600) are for
   an author's emphasis in long reading, an `<em>` in a note, and a browser fetches one only
   where it is used. Two caption styles side by side — sans caps and
   mono caps — and six sizes for one kind of text read as noise, however each was justified.
9. **A link in running text is the layer's link, never the browser's.** Every link without a
   class of its own sits inside a block whose stylesheet has a `… a` rule with a colour — the
   ink, a 1px `--v4-line` underline, orange under the pointer: the prose (`.v4-prose a`), the
   footer, a version in a card's line. A new block that can carry a link from a document gets
   that rule with it; otherwise the first such link shows the browser's blue, which no theme
   has (v4.10.2 shipped two in the career's text; v4.10.3 gave `.v4-career-row .ctx a` its rule).

## Type, space and button states

Since v4.1.0 of the origin a page of the family speaks in one voice. The layer sets the base and
the atoms; a service's own stylesheet keeps to the same steps.

| Role | Size | Notes |
|------|------|-------|
| Page title | `clamp(40px, 6.2vw, 56px)`; a phone `clamp(32px, 10.6vw, 40px)` | 600 |
| Section title (`.v4-h2`) | 24px; 20px on a phone | 600, the ink rule under it |
| Item title (a card, a row of a list) | 18px | 600 |
| Text — anything read as a sentence | **16px / 1.6 on every device** (`body.v4-page`; 14px on a desktop before v4.1.0) | 400; a lead may be 18px |
| Secondary line (a source, a note under a button, the footer) | 14px | the secondary ink |
| The label column of a table — a period, a year, a date | 13px mono | plain: never caps, never a link |
| A number in a line of text — a version, a count, the build mark | the line's own size and face | tabular figures |
| Inline `code` | mono, a step under its text: 14px in 16px text | a quiet ground and a hairline |
| Caption — the bar, the menus, the buttons, the label over a group (`.v4-h3`) | 12px caps, 0.08em, 500, sans | the tokens `--v4-label-*`; `--v4-label-xs-*` hold the same values |

There is no mono caps (until v4.1.0 a page had two caption styles, sans caps for chrome and mono
caps for labels of data; the service mark `.v4-service` was mono too). A consumer needs no edit:
its captions and its bar simply follow with the next sync; a page that set its own text size
keeps it — move it to 16px when you touch it.

Space: every gap is one of 4 · 8 · 12 · 16 · 24 · 32 · 48 · 64. Between sections 64 (48 on a
phone), under a section head 24 on every device, between paragraphs 16, a row of a table 16 (one
line) or 24 (several). A grid of cards keeps the width of its columns in every row. The shell (`.v4-root`) pads 32/48/48,
24/32/40 up to 960px, 16/20/32 up to 640px.

The menus hang from the bar's rule: a panel has no top border of its own. The first link of the
bar starts on the content's left edge and the theme icon ends on its right edge.

`components.css` styles every state of `.v4-btn` / `.v4-btn-primary`: hover,
focus, pressed (`:active`), disabled and busy. Under the pointer and under
focus a button takes the ink fill — the primary one too (it used to lighten its
orange by 6%, an answer nobody saw), so the orange focus ring never sits on an
orange button. A link of the bar answers the pointer with the full ink alone:
the orange underline is the sign of the current page and of nothing else. A button is 44px high;
`.v4-btn--sm` is the small one beside a line of text (32px on screen, 44px to a
finger). Disabled is `disabled` on a
`<button>` or `aria-disabled="true"` on a link — a dashed outline in
`--v4-dim`. Busy is the class `.is-busy` together with `aria-busy="true"` and
`aria-disabled="true"` while the request runs: the button keeps its look and
its focus and shows the pulsing dot before the label. On a device that
cannot hover (`@media (hover: none)`) hover paints nothing, so a tapped button
does not stay inverted. A paragraph in `.v4-prose` and an item of `.v4-list`
stop at 62ch.

## Self-contained consumers (inline tokens)

A product that other people self-host — the TofsDevOps status page — must not
depend on this site for its colours and layout: copy the `:root` and theme
blocks of `tokens.css` into the page's own `<style>` (they are small), write the
page CSS against `--v4-*`, and take only the fonts from here, with absolute
URLs (`src: url("https://s.morgunov.tech/fonts/plex-sans-latin-400.woff2")`,
`/fonts/*` answers with `Access-Control-Allow-Origin: *`). With
`font-display: swap` the system stack of `--v4-sans` stands in until the files
arrive, or for good when the origin is unreachable.

A copy drifts, so every copy is kept by one mechanism and one tool — the
kit's `ds-sync.mjs` («Family kit»), in the Python projects too (TofsDevOps,
SocialProfile: Node runs it in CI and on the developer's machine, nothing of
it is shipped; the Python twin `scripts/ds_sync.py` is gone since
2026-12-09). A manifest `ds.json` at the repo root names the origin, the
directory of the copies and every file with the origin's hash — the first 8
hex characters of `sha1(file)`, the value `scripts/version-stamp.py` writes
into `?v=`, so an entry reads «synced to `tokens.css` `fa7fc139`»:

```json
{"origin": "https://s.morgunov.tech", "root": "web/s.morgunov.tech",
 "files": {"ds/v1/tokens.css": "fa7fc139", "ds/v1/fonts.css": "64eea157",
           "kit/v1/ds-sync.mjs": "00000000"},
 "paths": {"kit/v1/ds-sync.mjs": "scripts/ds-sync.mjs"}}
```

`node scripts/ds-sync.mjs --check` runs offline in the consumer's CI: a file edited by hand or a
half-done sync fails it. `--write` fetches every listed file from the origin
and updates the manifest; the consumer's `.github/workflows/ds-sync.yml` runs
it weekly and opens a PR when anything changed, so a change here reaches
every copy as a PR within a week (or at once: run the workflow by hand). A PR
that moves only this guide merges by itself once the consumer's required
checks pass; any other waits for a human. GitHub does not run the checks of a
PR its own robot opened until somebody starts them, unless the consumer has a
`DS_SYNC_TOKEN` to open the PR with. The hash algorithm is part of this
layer's contract: keep `?v=` at `sha1[:8]`.

A copy of `fonts.css` goes with every font file it names. The manifest lists
files one by one, so a face added here does not reach a copy by itself: since
v4.1.1 `fonts.css` names four more files — the italics,
`fonts/plex-sans-{latin,cyr}-{400,600}-italic.woff2` — and a copy that syncs
`fonts.css` adds them to its `ds.json` in the same PR. A browser asks for a
face only where a text is set in it, so a service with no italics shows no
difference; one that sets an `<em>` without the file gets the system font
there.

A service keeps copies: its page then stands when this origin does not answer,
and this origin does not see its visitors (Found You from the start,
Fingerprint since its 4.8.0, Good Pass since its 1.14.0). A page that links
this origin directly pins the same `?v=` values in its HTML. A pin is a cache key, not a version: the
origin ignores the query and answers with the file of the current deployment,
and the edge keeps that answer under the pinned address for as long as its
cache holds it. So an old pin is not a frozen version: it serves whatever the
edge stored the last time it filled that address — not necessarily the file
the pin was minted for, nor the current one — and that changes whenever the
cache evicts it (measured 2026-12-02: a pin several releases old answered with
an intermediate file, `cf-cache-status: HIT`, 40 hours old). A returning
visitor also keeps the immutable copy in the browser until the pin moves.
Re-pin after every change to the layer. The kit's `ds-sync.mjs` does it: the
manifest names such a file under `links` and the pages that pin it under
`pages`, `--write` moves every `?v=` and `--check` fails on a page left behind
(«Family kit»).

A PDF rendered from HTML (WeasyPrint and the like) is a consumer too: use the
`@media print` palette of `tokens.css` as its light theme and the same
`@font-face` rules with absolute URLs — the renderer fetches the woff2 files
itself.

## Family kit (`/kit/v1/`)

What the family's services used to keep a copy of each — and the copies had
drifted — is written once, here. The kit has the layer's rules: no
dependencies, a file is named with its hash (`sha1[:8]`, as a `?v=`), and a
thing moves in only when two services have it and leaves both in the same
change. It is served as plain text with `Access-Control-Allow-Origin: *`, and
nothing loads it at run time: a service keeps a **copy** under a path of its
own, listed in its `ds.json`, so the copy is checked in CI and renewed by the
weekly sync PR like a stylesheet.

| File | What it is | Where a service puts it |
|------|------------|-------------------------|
| `ds-sync.mjs` | keeps every copy and every `?v=` pin equal to this origin: `--check` offline in CI, `--write` in the weekly workflow | `scripts/ds-sync.mjs` |
| `ds-lint.mjs` | the rules a stylesheet can be checked for: no shadow, gradient or radius, weights 400/500/600, no italics, sizes from the scale, caps never mono, no emoji | `scripts/ds-lint.mjs` |
| `chrome-check.mjs` | a page's bar and footer against the snippet of «Service chrome» above, the build mark against the changelog | `scripts/chrome-check.mjs` |
| `edge.js` | for Pages Functions and Workers: `technicalHostRedirect`, `buildOf` / `withBuild` (the `X-Build` header), `sameOrigin`, `json`, `getOrHead`, `fetchWithTimeout`, `rateLimit`, `clientIp` | `functions/_lib/edge.js` |
| `locale-pages.mjs` | writes the page of every language but the first, before deploy: `/en/`, `/uz/` as files next to the first page, each a whole page in its language — `<html lang>`, title, description, canonical, the `og:` and `twitter:` tags, the JSON-LD `description`, the language switch of the chrome, and the words of the body the service hands over as its rules. `--write` builds them from the first page and the service's words, `--check` in CI fails when a built page is not what they give today or a rule found no place; the built pages are committed, and nothing rewrites a page while it is served | `scripts/locale-pages.mjs` |
| `tilmoch.mjs` | Russian → Uzbek (Latin) through Tilmoch (tahrirchi.uz, model `sayqalchi`): the client every Uzbek text of the family goes through — `translate()` in batches, `apostrophes()` (o‘ g‘ with U+2018, the glottal stop with U+2019), `apiKey()` (`TILMOCH_API_KEY` from the environment or `.dev.vars`, never on a page or in git) — and a tool for a service's JSON dictionaries: the Uzbek file is the build of the Russian one and a translation memory (Russian string → Uzbek), a string the memory has is never sent again, a `{placeholder}` or a tag comes back as it was or the run stops. `--translate` asks for what the memory lacks (the owner's paid key), `--write` builds offline, `--check` in CI. A native speaker's correction goes into the memory, never into the built file. A page says it is a machine translation | `scripts/tilmoch.mjs` |
| `shots.mjs` | a picture of every page, taken the same way each time: it serves the built folder with `wrangler pages dev`, drives a headless Chrome over the DevTools socket and writes one full-page PNG per page, width and theme — the pictures a pull request is compared by. Which pages, widths and themes is the service's list, the `shots` key of its `ds.json` | `scripts/shots.mjs` |

`locale-pages.mjs` and the pages of a language. A language page is a whole
page written in its language, as on s.morgunov.tech, where `/en/` is a file: a
link preview, a search engine, an AI assistant and a reader without JavaScript
get the title, the description, the address, the card and the body of the
language the address names. A service keeps one page by hand — the page of its
first language, at `/` — and builds the others from it before deploy; the built
files are committed, so what is served is a static file like the first page
(owner, 2026-12-09: a page is not rewritten by a Function on each request).
The service names the page and its words in `ds.json` (`locales`, below) and
writes the words as a module:

```js
// scripts/locales.mjs — the languages of the service and their words; the key is the language
export const pages = {
  en: {
    site: 'https://tool.example', locale: 'en_US', title: '…', description: '…',
    image: 'card-en.png', imageAlt: '…',   // optional: a card of the language's own
    changeLanguage: 'change language',     // the label of the language button: «EN — change language»
    rules: [['heading', /<h1>[^<]*<\/h1>/, '<h1>…</h1>']]   // optional: the words of the body
  }
};
```

The tool writes `<folder of the page>/<lang>/index.html`. What is the same in
every service is rewritten by the tool: the head, and the language switch of
the chrome — the button shows the code of the page's language and the menu
marks it. The words of the body belong to one service, its markup and its
strings, and come as `rules`, applied after the tool's own. A rule is
`[what, where, the new text, optional]`: `where` is a RegExp and `the new text`
a string or a replacer function, or `where` is a function `(html) => html` that
answers `null` when it found nothing. A rule that found nothing stops both
modes unless it is `optional`: the first page changed and the built one would
silently keep a Russian line. A rule that throws stops them too, with its
message as the one line of the report — the way a service says its dictionary
lacks a word the page marks. A built page opens, after its doctype, with a
comment naming the page it was built from — it is never edited by hand. List
the built pages in `pages` (and in `lint.text`, `chrome.pages`) next to the
first one: `ds-sync.mjs --write` then moves the `?v=` pins of all of them, and
the weekly sync PR stays green. A service whose first page carries the critical
token lines lists the built pages in `critical` as well, for the same reason:
the sync rewrites those lines in every page it names, so a built page never
lags behind the one it was built from. A built page is written inside the
repository only: a language folder that is a symlink leading out of it stops
both modes. Pages serves `/en` as a redirect to `/en/` by
itself; a Function is needed on a language page only for what every page of
the service gets — the `X-Build` header and the technical host's redirect of
`edge.js`.

The manifest, with every key the kit reads (all but `origin`, `root` and
`files` are optional):

```json
{
  "origin": "https://s.morgunov.tech",
  "root": "public",
  "files": {
    "ds/v1/USAGE.md": "00000000",
    "ds/v1/base.css": "00000000",
    "ds/v1/lang-init.js": "00000000",
    "ds/v1/theme-init.js": "00000000",
    "ds/v1/tokens.css": "00000000",
    "kit/v1/ds-sync.mjs": "00000000",
    "kit/v1/edge.js": "00000000",
    "kit/v1/locale-pages.mjs": "00000000",
    "kit/v1/shots.mjs": "00000000",
    "kit/v1/tilmoch.mjs": "00000000"
  },
  "paths": {
    "kit/v1/ds-sync.mjs": "scripts/ds-sync.mjs",
    "kit/v1/edge.js": "functions/_lib/edge.js",
    "kit/v1/locale-pages.mjs": "scripts/locale-pages.mjs",
    "kit/v1/shots.mjs": "scripts/shots.mjs",
    "kit/v1/tilmoch.mjs": "scripts/tilmoch.mjs"
  },
  "links": { "ds/v1/components.css": "00000000", "ds/v1/chrome.js": "00000000" },
  "pages": ["public/index.html", "public/en/index.html", "public/404.html"],
  "critical": ["public/index.html"],
  "locales": { "page": "public/index.html", "words": "scripts/locales.mjs" },
  "translate": [{ "from": "public/locales/ru.json", "to": "public/locales/uz.json", "memory": "scripts/uz/locales.json" }],
  "lint": { "css": ["public/styles.css"], "text": ["public/index.html"], "round": [".dot"] },
  "chrome": { "pages": ["public/index.html", "public/en/index.html"], "changelog": "CHANGELOG.md", "languages": ["ru", "en"] },
  "shots": {
    "pages": [
      { "name": "home", "path": "/" },
      { "name": "home", "path": "/", "themes": ["dark"], "widths": [1280] },
      { "name": "en-home", "path": "/en/", "lang": "en-US", "widths": [1280, 375] },
      { "name": "404", "path": "/no-such-page" }
    ],
    "hide": [".visit-count"],
    "block": ["https://api.example.org/*"],
    "wait": 1000
  }
}
```

- `files` — copies: `<root>/<file>` unless `paths` gives the file a place of
  its own (a tool does not belong among the served files). `links` — files the
  pages load from this origin; nothing is copied, only the pins are kept.
  `pages` — where the `?v=` pins of both are. `critical` — pages that inline
  the three token lines and the base rules of the first paint. The lines are
  made from the repo's own copy of `tokens.css`, so `critical` needs
  `ds/v1/tokens.css` in `files` (a pin in `links` is not a copy), and
  `ds/v1/base.css` there too for the inline base rules to follow it. A path
  of `pages`, `critical`, `lint` and `chrome` is written from the manifest's
  folder, the repo root — `root` places the copies only.
- `locales` — what `locale-pages.mjs` reads: `page`, the page of the first
  language (an `index.html`), and `words`, the service's module that exports
  `pages`. Both stay inside the repository, symlinks resolved: a bad path
  stops the tool before the module is loaded. A language is two or three
  small letters; the module names it, so a bad one stops the build after the
  module is loaded and before any page is made.
- `translate` — the dictionaries `tilmoch.mjs` builds in Uzbek: `from`, the
  Russian JSON file, `to`, the Uzbek one it writes, and `memory`, the
  translation memory it reads and keeps. All three are `.json` paths inside
  the repository, symlinks resolved.
- `lint` — the stylesheets and texts `ds-lint.mjs` reads; `sizes` adds steps
  to the scale, `only` gives a size to exactly one selector, `round` names the
  selectors that may be round. An exception is written here, next to its
  reason in the service's docs, not in the tool.
- `chrome` — the pages `chrome-check.mjs` reads. A service that draws its
  chrome in code imports the functions (`contract`, `barFindings`,
  `footFindings`) and hands them what it renders.
- `shots` — the pictures `shots.mjs` takes. `pages` is the list: `name` and
  `path`, and for a row that differs — `widths`, `themes`, `lang`; a picture
  is `<name>.<theme>.<width>.png`, a page may stand in several rows (the
  light theme at every width, the dark one at 1280) and the same picture
  twice is an error. Defaults, each overridden at the top of the key or in a
  row: `widths` 375, 700 and 1280, `themes` `light` (also `dark`,
  `high-contrast`), `lang` `ru-RU` (the `Accept-Language` the page is asked
  with). `serve` — the folder `wrangler pages dev` serves, `root` by
  default; `ready` — the path the tool waits for before the first picture,
  `/robots.txt` by default. What would make two runs differ is named here,
  not patched in the tool: `hide` — selectors hidden before the picture (a
  counter, a clock, a value read from the reader's own machine), `block` —
  URL patterns the page may not reach (a production API), `wait` —
  milliseconds after load for a page that draws from a script (0–10000).
  The tool itself stops animations, writes «v0.0.0» into `.v4-build`,
  decodes every image and waits for the fonts. `host` — the name the page is
  opened under, `shots.test` by default: not production, not `localhost`,
  not a secure context, so no service worker registers; a page that needs
  `crypto.subtle` says `"host": "localhost"`.

```
node scripts/ds-sync.mjs --check        # CI, offline
node scripts/ds-sync.mjs --write        # the weekly workflow, or by hand after a release here
node scripts/ds-lint.mjs                # CI
node scripts/chrome-check.mjs           # CI
node scripts/locale-pages.mjs --check   # CI; --write after a change of the first page or of a word
node scripts/tilmoch.mjs --check        # CI; --translate after a change of a Russian string (TILMOCH_API_KEY)
node scripts/shots.mjs --out .shots     # every picture; --only home, --list, --base http://localhost:8788
```

`ds-sync.mjs` renews itself: it is one of the files it syncs. The first copy
is taken by hand — `curl -o scripts/ds-sync.mjs https://s.morgunov.tech/kit/v1/ds-sync.mjs`
— and `--write` fills in the hashes.

The manifest is data, and `--write` puts bytes from the network on disk, so
`ds-sync.mjs` trusts nothing in it; a bad line stops `--check` and `--write`
alike, before a file is fetched or written:

- `origin` is `https://s.morgunov.tech`, to the letter — no other scheme, host,
  port, login or path — and a redirect is not followed;
- a file of `files`, `links` and `paths` is named in plain segments of letters,
  digits, «.», «_» and «-»: no `..`, no query, no backslash;
- `root`, a place of `paths` and a page of `pages` / `critical` stay inside
  the manifest's folder, symlinks resolved;
- the manifest is a `.json` file whose folder holds the copy of the tool that
  reads it — so it sits at the repo root, and a service's copy never syncs
  another tree (nor does the origin's own `kit/v1/ds-sync.mjs`).

`shots.mjs` needs Node 22 or later, a Chrome (`CHROME` names the binary when it is not
where the system keeps it) and `npx` for wrangler — nothing is installed
into the service. The pictures land in `.shots/` (git-ignored) or where
`--out` says; a folder that exists is never emptied. In CI a workflow of the
service runs it on every pull request and hands the folder to
[Argos](https://argos-ci.com), which shows what moved; the Argos project and
its GitHub App are created by the service's owner, and without them the
pictures are still kept as the run's artifact. Fonts are drawn differently
on a Mac and on a runner: pictures are compared with pictures from the same
machine, never across the two. Every kit copy stands in the service's
`sonar.exclusions` — SonarCloud reads the whole repository.

`edge.js` decides three things for every service, so that none decides them
alone again. **The technical host** (`<project>.pages.dev`) is matched by its
exact name: a copy someone deploys from the public repository keeps its own
address. **A request «from this page»** is one whose `Sec-Fetch-Site` is
`same-origin`, or — without that header — whose `Origin`, then `Referer`,
names this host; a request that names nothing is refused. **The proof of a
deploy** is the `X-Build` header, seven hex digits of the deployed commit, on
the page a Function answers with — not a `<meta>` in the markup. What stays a
service's own: the shape of its API answers, its edge cache, its CSP.

## Status colours (not in the layer yet)

`tokens.css` has no semantic palette: no «ok / warning / down». Until it does,
the consumers that need one (Fingerprint, the TofsDevOps status page) share
these page-local values, checked for AA on `--v4-bg` and `--v4-paper` of each
theme — the candidate for `--v4-ok`, `--v4-warn`, `--v4-bad` if they ever move
into the layer:

| Theme | ok | warn | bad |
|-------|----|------|-----|
| light | `#27703f` | `#8a5a00` | `#b3261e` |
| dark | `#6cc08a` | `#e2a93b` | `#ff7a6e` |
| high-contrast | `#7dffb0` | `#ffe08a` | `#ff8a80` |

Colour the text, the line or a square mark — never a filled block (the only
filled surface in the system is the primary button).

## Consumer Content-Security-Policy

If your service sends a CSP, allow the DS origin for styles, fonts and
`chrome.js`:

```
style-src  'self' https://s.morgunov.tech;
font-src   'self' https://s.morgunov.tech;
script-src 'self' https://s.morgunov.tech;
```

`style-src` takes `'unsafe-inline'` only when the page inlines styles — the
critical token lines of the first paint. That word does nothing for a script:
under this `script-src` the inline theme script of «Theme mechanism» is
blocked and the page gets no `data-theme`. Two ways, and the first is the
family's:

- **the script as a file** — the copy of `theme-init.js` that `ds.json` lists,
  loaded from the page's own origin (`<script data-cfasync="false" src="/ds/v1/theme-init.js?v=HASH">`,
  in `<head>`, before the stylesheets, without `defer`); `'self'` covers it;
- **the script inline, by its hash** — `script-src 'self' 'sha256-…'
  https://s.morgunov.tech`, where the hash is of the exact text between
  `<script>` and `</script>` as the page carries it, indentation included
  (`openssl dgst -sha256 -binary | openssl base64`). It changes with every
  character of the script, so the policy and the page move together.

Never `'unsafe-inline'` in `script-src`. The kit needs no entry: a page loads
nothing from `/kit/`.

## Minimal example

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <script>/* theme-init script from above */</script>
  <!-- DS snippet from above -->
</head>
<body class="v4-page">
  <div class="v4-root">
    <a class="v4-btn v4-btn-primary" href="#">Primary action</a>
  </div>
</body>
</html>
```

## Reduced motion

`components.css` ships its own `@media (prefers-reduced-motion: reduce)` block
(scroll-behavior reset + global animation/transition zeroing), so the DS layer
honours the preference even when a consumer loads no page stylesheet. A page
stylesheet may repeat the same block at its very end for cascade safety —
about-me-page's `styles.css` does.
