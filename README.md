# Found You

See what a photo gives away before you post it: the place, the time, your phone, the people and the text in the picture. Then make a clean copy. The photo is checked in your browser and is never uploaded.

**Try it:** https://foundyou.morgunov.tech/en/ — free, no account, nothing to install. Two sample files are built in, so you can look around without a photo of your own.

**License:** [MIT](LICENSE) (code; see [`NOTICE`](NOTICE) for the sample photo and the cards) · **Русская версия:** [README.ru.md](README.ru.md)

![Found You after checking a made-up photo: the leak index and where the photo was taken — address, nearby landmarks, coordinates, weather. The picture is a drawing; its GPS position, date and camera are invented.](docs/images/foundyou-findings.png)

![The same made-up photo: when it was taken and on what (the invented Acme Phone 7), then the clean copy — 48 metadata fields before, 0 left. The picture and its metadata are invented.](docs/images/foundyou-clean-copy.png)

## What it does

- **Shows what the file says about you:** where the photo was taken, when, and on which phone or camera. For a photo with coordinates it adds the address, the weather at that hour and the places nearby.
- **Reads the picture itself:** faces, people and objects, text in Russian and English, license plates, QR codes and barcodes. It tells you when a code is a boarding pass or holds a Wi-Fi password.
- **Takes up to five photos at once** and shows what they have in common: the same camera, how many different places, how much time between the first and the last.
- **Makes a clean copy** without the metadata and with a neutral file name, then reads the copy again and shows how many fields are left. You can also blur faces, text, plates, codes and documents, or cover any area by hand with a brush.
- **Gives hints about authenticity:** whether the file looks like a camera original, a messenger copy, a screenshot or a re-saved picture, and whether the file itself names an AI generator.

## Good to know before you start

- **What leaves your device.** The photo, its file name and the rest of its metadata stay in the browser. If the photo has GPS coordinates, the page sends some data to this site's own server as soon as you open it, without a click: the coordinates rounded to 4 decimals (about 11 m), the date and time of the shot and the country code. The server passes the rounded coordinates to OpenStreetMap services, Open-Meteo and Wikipedia, the date to Open-Meteo, and the country and year to Nager.Date; they see the server's address, not yours. The map loads only after you press a button. The Google Maps and Street View links give Google the exact coordinates, only if you open them. Details: [Privacy](#privacy).
- **A clean copy removes the metadata; what is visible in the picture stays** until you cover it. The cover is a blur (pixelation in Safari before 18), so look at the preview before you share. The "0 fields left" check works for JPEG and PNG copies; for WebP the page says it cannot check.
- **Recognition misses things:** a face turned away, small print, many license plates. Use the brush for whatever was not found. The leak index and the authenticity hints are estimates, and a photo without an AI mark may still be generated.
- **Nearby places and cameras come from a public OpenStreetMap server (Overpass)** that is sometimes overloaded; on 2026-12-25 it answered with errors 500, 502 and 504. The page then says what it could not load (the nearby places, the camera list, the facts about the place) and offers Retry. No camera list does not mean no cameras: only a small share of them is mapped.

## What was checked

On 2026-12-25, on the live site, by a script in Chrome with a made-up photo:

- the Russian, English and Uzbek pages at 375 and 1280 px wide;
- the clean copy, read again: 0 of 35 metadata fields left;
- the photo, its file name and the author's name in its metadata did not leave the browser.

Not tested: Safari and a real phone.

## In more detail

- **Formats:** JPEG, PNG, WebP, AVIF, GIF, BMP and HEIC/HEIF. A JPEG or PNG that was cut short may still open, with a warning.
- **Metadata:** EXIF, XMP, IPTC, ICC and the text blocks of a PNG, where image generators leave their prompt. A button opens a table with every field.
- **The place:** nearby places, public holidays, mapped surveillance cameras, a map, and a sketch of where the camera pointed. «Is this where you live?» adds up the signs for and against and is marked as a hypothesis.
- **Leak index:** a number from 0 to 100 with the facts and weights behind it, and the index the clean copy would have.
- **Documents and contacts in the text:** card numbers, IBANs, passport machine-readable zones, phone numbers, e-mail addresses and account names.
- **Cleanup presets:** "Metadata only" keeps the pixels of a JPEG or PNG as they are when the file can be rewritten safely, and re-encodes it otherwise (a portrait phone JPEG is one such case: its turn is written in the metadata). "Apply all" also blurs what was found and weakens the camera sensor fingerprint, except in PNG files and screenshots.
- **Other cleanup options:** mirror, downscale, your own watermark, output format and quality. Where the browser can share files, the copy goes straight to the share sheet.
- **Languages and themes:** Russian, English and Uzbek; light, dark, auto and high contrast.
- **How the Uzbek is made:** machine-translated from the Russian by Tilmoch, an Uzbek startup; `/uz/` says so under the intro.

The full list, with the names of the parts behind each feature: [docs/features.md](docs/features.md).

## Privacy

**The photo never leaves the browser.** The file and its pixels stay on the device. Metadata parsing, detection, OCR, the profile heuristics, cleanup, export and verification of the result run there. The only thing they download is the models and runtimes, from the site itself.

**What the Functions receive.** Only when EXIF has coordinates, the page automatically asks the site's own Cloudflare Pages Functions for place context and says right under the result what was sent:

- latitude and longitude, rounded to 4 decimals (~11 m) on the client (`src/hooks/useGeoContext.ts`) and rounded again on the server;
- the capture date and time (ISO `timestamp` and the camera's wall-clock `local`), only for the weather request;
- the country code from the geocoder's answer and the date, only for the holidays request (the code also picks the Wikipedia languages for landmarks).

The image, the file name and the rest of the metadata are not sent. From this the server passes on the rounded coordinates, the date without the hour (to Open-Meteo) and the country with the year (to Nager.Date).

| Endpoint                       | Receives                           | Upstream                                                                         |
| ------------------------------ | ---------------------------------- | -------------------------------------------------------------------------------- |
| `/api/reverse-geocode`         | `lat`, `lon`                       | Nominatim                                                                        |
| `/api/historical-weather`      | `lat`, `lon`, `timestamp`, `local` | Open-Meteo Archive                                                               |
| `/api/elevation`               | `lat`, `lon`                       | Open-Meteo Elevation (Copernicus GLO-90)                                         |
| `/api/nearby-poi`              | `lat`, `lon`                       | Overpass (OSM)                                                                   |
| `/api/surveillance-candidates` | `lat`, `lon`                       | Overpass (OSM)                                                                   |
| `/api/place-context`           | `lat`, `lon`                       | Overpass (OSM)                                                                   |
| `/api/landmarks`               | `lat`, `lon`, `country` (optional) | Wikipedia geosearch                                                              |
| `/api/holidays`                | `country`, `date`                  | Nager.Date; a built-in table for countries it does not cover (currently only UZ) |
| `/api/tiles/{z}/{x}/{y}.png`   | tile coordinates                   | tile.openstreetmap.org                                                           |

**The Functions are proxies for this site only.** Each handler accepts only GET/HEAD, checks `Sec-Fetch-Site` (falling back to `Origin`/`Referer`) and answers 403 to anyone else, validates parameters, calls the upstream with a shared User-Agent and an 8 s timeout, hides upstream error text, caches successful answers at the edge by rounded coordinates and sends `X-Robots-Tag: noindex`. The upstreams never see the user's IP. Answers reach the browser with `Cache-Control: no-store`, so an address found from coordinates does not settle in the browser's disk cache.

**The map loads only on request.** Tiles are fetched only after "Show the map", through `/api/tiles`, so OpenStreetMap sees Cloudflare's address and our User-Agent, not the reader. Tiles are cached at the edge for a week and sent to the browser with `no-store` (a tile cache on the device is a history of places).

**The Google links are the reader's choice.** Under the map, «Open in Google Maps» and «Street View» are plain links (`src/utils/mapLinks.ts`): the exact coordinates from the file (and the camera heading, for Street View) go into a `google.com` URL only when the reader taps one, in a new tab, and the line under the buttons says Google will then see the coordinates and the reader's IP address. The page itself never requests anything from Google, so the CSP still names no third-party host.

**Models and runtimes are self-hosted.** Tesseract (worker, core, language data), the MediaPipe WASM runtime and detection models, the Content Credentials toolkit and the `zxing-wasm` reader are served from the app's own domain; nothing is loaded from a CDN at run time. The only third-party request during the build is `prepare:assets` downloading the `.tflite` models from `storage.googleapis.com` (pinned version, size and SHA-256 checked).

**A network guard blocks telemetry.** MediaPipe Tasks Vision sends usage statistics to `odml.pa.googleapis.com` with no off switch. Two layers stop it: `src/utils/networkGuard.ts` wraps `fetch`, `XMLHttpRequest` and `sendBeacon` and drops any request from the page to another host (also on the dev server and in `vite preview`), and in production the CSP forbids the same. The page itself explains how to check this: the "How to check that the photo goes nowhere" link under the upload button.

**No analytics, no cookies.** `localStorage` holds one key, `theme-preference`; the language you pick is not stored. The language of a page is its address (`/`, `/en/`, `/uz/`); `/` alone opens in the browser's first language the site has, unless you came to it from a page of this site — decided in the browser by a small script (`public/ds/v1/lang-init.js`), nothing is sent anywhere. `/en/` and `/uz/` always open as addressed. Tesseract.js keeps its language data (`rus`, `eng`, about 10 MB) in IndexedDB so it is not downloaded on every visit; nothing about the user or the photo is stored there.

**Security headers** (`public/_headers`): a CSP with no third-party host at all (`default-src 'self'`, `connect-src 'self'`, `frame-ancestors 'none'`), HSTS, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, a Permissions-Policy that denies camera, microphone, geolocation and more, and COOP `same-origin`. For `/api/*` the headers are set in `functions/api/_geo.ts`, because `_headers` does not apply to Functions.

## Limitations

- **File size:** up to 50 MB and 120 megapixels (60 on iPhone and iPad). Export is capped at 40 MP (16 MP on iOS/iPadOS); the preview at 2400 px on the long side.
- **OCR reads Russian and English only.** License plates have no dedicated model: candidates are picked from the recognized text (plate-like tokens and short alphanumeric tokens at the bottom of a detected vehicle).
- **Face blur covers detected faces only.** People whose face is not found (turned away, masked) have to be covered with the brush.
- **Detection can be unavailable.** If the MediaPipe runtime or a model fails to load, the page says so and disables the face option.
- **Authenticity checks are signals, not proof.** An AI generator is reported only when the file names one — in its metadata or in a C2PA manifest. A file without such a mark gets no row, and the absence is not a statement that a camera made it. The leak index is marked as an estimate.
- **Place context depends on public services** (Nominatim, Open-Meteo, Overpass, Nager.Date, Wikipedia). A 429 is not retried automatically, only by the "Retry" button, because public servers ban for it. When Overpass fails, the nearby places, the camera list and the facts about the place each show an error with "Retry" (since 1.13.5). The public holiday and the Wikipedia places are still left out without a message when their services fail. Weather is available only for dates from 1940-01-01 up to today (UTC): tomorrow's date, which a camera clock east of Greenwich can show, gets no weather, and the archive is not asked.
- **A batch is five photos at most and has no archive.** Copies are downloaded one after another (a browser may ask before it takes several files from one page; every copy also has its own button) or shared in one sheet where the browser accepts several files. With a blur switched on, every photo is read in full before its copy, which takes several seconds per photo. Checked in Chromium; the multi-file picker and share sheet on iOS and Android are not verified yet.
- **Browser differences:** without canvas filter support (Safari before 18) blur falls back to pixelation; a format the browser cannot encode is exported as JPEG with a notice; "Clean and share" appears only where the Web Share API can share files.

## Tech stack

- **App:** React, TypeScript, Vite; a single-page app with no database; its only server code is the Functions below.
- **In the browser:** `exifr` (metadata), `libheif-js` (HEIC), `@mediapipe/tasks-vision` (faces and objects), `tesseract.js` (OCR), `c2pa` (Content Credentials), `jsqr` and `zxing-wasm` (codes), `maplibre-gl` (map), `@photostructure/tz-lookup` (time zone of the place).
- **Server side:** Cloudflare Pages Functions in TypeScript (`functions/api/`), sharing helpers in `functions/api/_geo.ts` and one Overpass query in `functions/api/_overpass.ts`. Functions run on `/api/*` and on the three pages only (`public/_routes.json`); on the pages the one Function is `functions/_middleware.ts`, which sends a page on the technical host to the site and passes everything else on.
- **Quality:** Vitest, ESLint, Prettier, a browser smoke test on `playwright-core`, and the family's checks: `ds-sync --check` (the shared layer's copies match their hashes), `ds-lint` (the design system's rules) and `chrome-check` (the bar and the footer). GitHub Actions runs them with lint, typecheck, tests, build, the smoke test and a gitleaks scan of the commits on every pull request and push to `main`; the scan, the Dependabot auto-merge and the weekly layer sync are the shared pieces of [morgunovtech/ci](https://github.com/morgunovtech/ci).
- **Design:** the morgunov.tech v1 design system, vendored into `public/ds/v1/` and synced from https://s.morgunov.tech automatically (`ds.json` lists every file with its hash, `scripts/ds-sync.mjs --check` runs in CI, `.github/workflows/ds-sync.yml` opens a PR once a week when the origin changed). The same manifest keeps the family kit — what every morgunov.tech service does the same way, written once at the origin: the theme script (`public/theme-init.js`), the script for the language of `/` (`public/ds/v1/lang-init.js`), the sync tool itself, the style check (`scripts/ds-lint.mjs`), the bar-and-footer check (`scripts/chrome-check.mjs`) and the server helpers (`functions/_lib/edge.js`: the same-origin check, the technical-host redirect, the `X-Build` header, a fetch with a deadline). The bar and the footer are the family's own (`public/ds/v1/USAGE.md`, «Service chrome»): the mark «MORGUNOV.TECH / FOUND YOU», the language and theme menus, and a footer of name · year · version; `src/__tests__/site/chrome.test.tsx` holds both the static pages and the React header to that contract. Fonts are IBM Plex Sans and Mono (© IBM Corp.) under the SIL Open Font License 1.1 (`public/fonts/OFL.txt`); the MIT license does not cover them.

```
src/            the app: App.tsx, components/, hooks/, utils/ (analysis and cleanup), i18n/,
                site/ (static page text, head, JSON-LD, sitemap.xml, llms-full.txt)
functions/      _middleware.ts: a page on the technical host redirects to the site, every answer
                carries X-Build; _lib/edge.js is the family's server helpers (vendored)
functions/api/  Pages Functions, one file per endpoint; shared helpers in _geo.ts and _overpass.ts
public/         _headers, _routes.json, robots.txt, llms.txt, manifest.json, theme-init.js
                (vendored), lang-404.js,
                design system (ds/) and fonts, images/ (the two samples and the OG cards);
                ocr/, mediapipe/, c2pa/, zxing/ are generated by prepare:assets
scripts/        prepare-assets.mjs, smoke.mjs, helper scripts and the family's tools (ds-sync,
                ds-lint, chrome-check — vendored)
docs/           reference by area, ADRs and dated measurements
```

The project was formerly called Meta Data Insight; the npm package is still named `meta-data`.

## Run locally

Requires Node 22 (`.nvmrc`; the exact range is in `engines` in `package.json`).

```bash
npm ci
npm run prepare:assets   # once after install, and after updating tesseract.js or @mediapipe/tasks-vision
npm run dev              # http://localhost:5173
```

`prepare:assets` (`scripts/prepare-assets.mjs`) copies the Tesseract, MediaPipe, `c2pa` and `zxing-wasm` runtimes from `node_modules` into `public/` and downloads the three `.tflite` models; its output is git-ignored. In dev mode `/api/*` runs the same Functions code as production through a Vite plugin (`functionsDevProxy` in `vite.config.ts`), without the edge cache.

## Tests

```bash
npm run lint           # ESLint
npm run typecheck      # tsc --noEmit
npm test               # Vitest unit tests, including the Pages Functions
npm run format:check   # Prettier
npm run build          # prepare:assets + typecheck + vite build
npm run smoke          # browser smoke test against a running dev server (needs Chrome)
```

The Functions tests call `onRequest` directly with a mocked `fetch` and `caches.default` (`src/__tests__/functions/_harness.ts`), so they check real status codes, headers and caching without Cloudflare.

## Deploy

Cloudflare Pages builds and deploys from `main` through its Git integration; Functions are picked up from `functions/` automatically.

- **Build command:** `npm run build`
- **Build output directory:** `dist`
- **Node:** the version from `.nvmrc`; set `NODE_VERSION` if needed.

The build needs internet access: `prepare:assets` downloads the MediaPipe models, which are not stored in the repository. `public/_headers` and `public/_routes.json` are copied into `dist/` as is. The footer names the release — `version` in `package.json`, the top entry of `CHANGELOG.md` — as a link to that file on GitHub; the deployed commit (`CF_PAGES_COMMIT_SHA`) is the `X-Build` header of the three pages and of every `/api/*` answer (`curl -I https://foundyou.morgunov.tech/`).

## What it creates outside the repo

- A Cloudflare Pages project (`exifcleaner` in the «Cloudflare Pages» check URLs; the Git integration builds `main`) with the custom domain `foundyou.morgunov.tech` — a DNS record in the morgunov.tech zone, which is on Cloudflare. The project's technical host `meta-data-2o8.pages.dev` answers a `GET` or `HEAD` of a page (`/`, `/en/`, `/uz/`) with a 301 to the same path on foundyou.morgunov.tech (`functions/_middleware.ts`, since 1.10.3); `/api/*` there answers as before, and `public/_headers` sends `X-Robots-Tag: noindex` on the static files there, so search engines index the published address only. Preview hosts (`<hash>.meta-data-2o8.pages.dev`) are not redirected. Teardown: remove the custom domain and delete the project in the Cloudflare dashboard.
- On GitHub: branch protection on `main` with two required checks (`lint · typecheck · test · build` and `browser smoke`; the `secrets` job runs on every PR and is not required), «Allow auto-merge» (the Dependabot workflow calls `gh pr merge --auto`) and Dependabot (`.github/dependabot.yml`).
- No API keys anywhere: every upstream (Nominatim, Open-Meteo, Overpass, Nager.Date, Wikipedia, the OSM tile server) is keyless. The shared `User-Agent` in `functions/api/_geo.ts` carries the site's address and a contact e-mail, as Nominatim's usage policy requires; update it if the contact changes.
- **Yandex Webmaster:** the site is added and verified by the `yandex-verification` meta tag in `index.html` (the tag by itself creates nothing). Teardown: remove the site in Yandex Webmaster.
- **Google Search Console and Bing Webmaster Tools:** a URL-prefix property `https://foundyou.morgunov.tech/` in Search Console, verified through the `morgunov.tech` domain property (which is why the page carries no `google-site-verification` tag); Bing Webmaster Tools has the site imported from Search Console. Teardown: delete the property in Search Console and the site in Bing Webmaster Tools.
- **Monitoring:** TofsDevOps, the owner's own bot, watches `foundyou.morgunov.tech` (availability, domain and certificate, headers, search index). It is configured in the bot, not in this repository. Teardown: remove the site there.
- **SonarQube Cloud:** the GitHub App on this repository and the project `morgunovtech_FoundYou` (analysed from CI: settings in `sonar-project.properties`, a SonarQube Cloud token in the Actions secret `SONAR_TOKEN`; Automatic Analysis is off). Teardown: delete the project on sonarcloud.io, revoke the token (sonarcloud.io → My Account → Security), delete the secret (`gh secret delete SONAR_TOKEN -R morgunovtech/FoundYou`) and remove the repository from the app's installation.
- **Claude fix:** `.github/workflows/claude-fix.yml` calls morgunovtech/ci's `claude-fix` when TofsDevOps's «🤖 Починить с Claude» button starts it; Claude Code fixes one search finding following CLAUDE.md, the run pushes a `claude-fix/<code>-<run id>` branch, and the bot opens the pull request — nothing is merged without the owner. It needs the Actions secret `ANTHROPIC_API_KEY` (the owner's Claude API key; each run spends API tokens and Actions minutes). Teardown: delete the workflow and the secret (`gh secret delete ANTHROPIC_API_KEY -R morgunovtech/FoundYou`) and any leftover `claude-fix/` branches.

## Further reading

- [docs/features.md](docs/features.md): everything the page does, in full.
- [docs/adr/0001-heic-decoding-and-metadata-extraction.md](docs/adr/0001-heic-decoding-and-metadata-extraction.md): why HEIC is decoded and parsed in the browser (in Russian).
- [CHANGELOG.md](CHANGELOG.md): change history (in Russian).
- [SECURITY.md](SECURITY.md): how to report a vulnerability, and what leaves the device.
- [CLAUDE.md](CLAUDE.md): the rules for working in the code.
- Reference by area, with the measurement behind each threshold: [pages](docs/pages.md), [design system](docs/design.md), [Functions](docs/server.md), [analysis](docs/analysis.md), [the app's sections](docs/ui.md), [privacy invariants](docs/privacy.md), [tests and reports](docs/testing.md).

---

Built by [Semyon Morgunov](https://s.morgunov.tech) with Claude Code as pair programmer.
