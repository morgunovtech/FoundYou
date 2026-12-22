# Found You

A photo check before you post: what a picture gives away — the place, the time, your phone and the people in it. The app makes a clean copy, and the file never leaves your device.

**Live:** https://foundyou.morgunov.tech · **License:** [MIT](LICENSE) (code; see [`NOTICE`](NOTICE) for the sample photo and the cards) · **Русская версия:** [README.ru.md](README.ru.md)

![Found You after checking a made-up photo: the leak index and where the photo was taken — address, nearby landmarks, coordinates, weather. The picture is a drawing; its GPS position, date and camera are invented.](docs/images/foundyou-findings.png)

![The same made-up photo: when it was taken and on what (the invented Acme Phone 7), then the clean copy — 48 metadata fields before, 0 left. The picture and its metadata are invented.](docs/images/foundyou-clean-copy.png)

## What it does

- **Opens common photo formats:** JPEG, PNG, WebP, AVIF, GIF, BMP and HEIC/HEIF. HEIC is decoded locally: `createImageBitmap`, then `<img>`, then the bundled `libheif-js`. A JPEG that never reaches its end-of-image marker or a PNG without `IEND` still opens, with a warning that the file is truncated and that the analysis covers what could be read.
- **Takes up to five photos at once:** the picker and the drop zone accept several files; with more than five the first five are taken and the page says how many it left out. A strip of thumbnails shows two facts from each file (coordinates, the device, the date); one photo at a time is open in full, and a click on a thumbnail switches. «Common to the batch» says what the files show together — the same camera serial number or model, how many distinct places, the time between the first shot and the last — as facts and arithmetic only. The cleanup settings apply to every photo or to the open one, and each copy gets its own «N fields before, 0 left» line. Recognition, OCR and the place requests run for the open photo only; the tags of all files are read on the device at once.
- **Try it on a sample:** two buttons under «Choose a photo» load a file from the site's own origin and run it through the same pipeline as a dropped one. «A geotagged photo» is `public/images/demo.jpg`, the author's own photograph with an EXIF block written by `scripts/make-exif-fixture.mjs` (GPS, capture time, an iPhone, exposure); the note under the button says the location was chosen for the demo and is not where the picture was taken. «A boarding pass» is `public/images/demo-pass.png`, a screenshot drawn by `scripts/make-sample.mjs` with an invented passenger, flight and booking reference and an Aztec code that carries the same invented data; the note says so.
- **Reads the metadata:** EXIF, XMP, IPTC and ICC via `exifr`; for PNG also IHDR and the `tEXt`/`zTXt`/`iTXt` chunks (a Stable Diffusion prompt, for example). For HEIC the EXIF block is pulled out of the container by hand.
- **Finds faces, people and objects** with MediaPipe Tasks Vision: two BlazeFace passes (short- and full-range, on the frame as is and rotated 90° each way) for faces, EfficientDet-Lite2 (COCO labels) for people and objects. The result is drawn over the photo with a plain-language description of the scene.
- **Reads text** with Tesseract.js (Russian and English): a page reading first, then, when it finds little, a reading of the frame straightened by the measured tilt and a reading for scattered words (signs, labels). What was measured and where it still fails — plates, small print, a slight tilt — is in [`docs/ocr-bench-2026-12-04.md`](docs/ocr-bench-2026-12-04.md). The page looks in the text for license plates, card numbers (Luhn check), IBANs (mod 97), passport machine-readable zones, phone numbers, e-mail addresses, account names and document keywords. Text on signs is matched against the street, house number and nearby places already fetched; nothing extra is sent.
- **Decodes QR codes** on the device (`BarcodeDetector` or the bundled `jsqr`) and says what they are: Wi-Fi with a password, contact card, boarding pass, payment code, invite link. Contents are shown masked. If no QR code is found, `zxing-wasm` is loaded to read other barcodes (PDF417, Aztec, Data Matrix, Code 128).
- **Lists facts, not verdicts.** "What the photo says about you" covers where it was taken (map, nearby places), how (shot diagram), when, text and codes, and what it was taken on: device and OS, creation and edit dates with editing traces, authenticity. Each fact shows only the data; nothing is inferred about habits or routine, and the one inference about the person the page does make — the «Is this where you live?» card — is labelled as a hypothesis. "Show raw data" opens a table with every field.
- **Checks authenticity:** AI-generator traces down to the model and the prompt, screenshot likelihood with reasons, JPEG quantization tables against the camera named in EXIF, exposure against the sun's position, timestamp consistency, Live/Motion Photo as a sign of an untouched original, serial numbers and Content Credentials (C2PA: the self-hosted `c2pa` toolkit is loaded only when the file carries a signed manifest, and validates it). An AI generator is named only when the file itself names one; the pixels are not examined for it.
- **Judges where the file came from:** one judge (`src/utils/originJudge.ts`) combines the EXIF camera block, file name, a size at a messenger's limit, quantization tables, Live/Motion Photo markers, dates, the size against the one the camera recorded, and the thumbnail into one line with a confidence level and the reasons.
- **Scores the leak:** a 0–100 index with the cards and weights behind it, marked as an estimate rather than a fact. The same calculation predicts the index of the cleaned copy for the chosen settings (for example "73 → 20").
- **Adds place context** when EXIF has coordinates: address, historical weather for the hour of the shot, public holidays, nearby places (venues within 250 m, sights within 1 km, parks within 500 m, natural features and settlements within 1.5 km), surveillance cameras mapped in OpenStreetMap within 300 m, and a map (MapLibre GL, OSM raster tiles). The shot diagram is built from GPS and camera tags: direction and field of view, portrait or landscape, front or rear camera, speed, sun position (NOAA algorithm), camera clock against the local time zone, GPS altitude against the terrain. A tip explains how to turn off geotags for the device maker and model found in EXIF. When the file records the camera heading, the map draws the view cone with the same heading and field of view as the shot diagram.
- **Asks «Is this where you live?»** when there are coordinates and place context: `src/utils/homeGuess.ts` adds up signals that are already on the card — residential land use, whether the point resolves to an address, whether anything within 250 m has a Wikipedia article, the weekday and the hour, a station or a school nearby — into «likely», «possible», «unlikely» or «cannot tell from this photo», lists every signal for and against, and marks the answer as a hypothesis: arithmetic over ordinary facts, not a prediction. It is the one inference about the person the page makes, and it is there because it is the first question a stranger holding the photo asks.
- **Makes a safe copy:** re-encodes through `<canvas>`, strips segments the browser adds itself (ICC profile, COM and so on), then re-reads the result with `exifr` (for a PNG also with the page's own reader of the text chunks) and shows "metadata fields before: N; 0 left in the file". The "Metadata only" preset keeps JPEG/PNG pixels byte for byte: it copies only the segments a decoder reads and drops the metadata and anything after the end of the image (Samsung trailer, Motion Photo); a file the rewrite cannot follow to its end, or whose copy still counts a field, is re-encoded instead and never downloads as the original. Other sources are re-encoded once at the highest quality.
- **Cleanup options:** blur faces, OCR text, license plates, QR codes, documents and contacts, or areas painted with a brush; weaken the camera sensor fingerprint (PRNU; off by default, part of «Apply all»); mirror; downscale; a watermark with the reader's own text, to mark photos posted to a marketplace; output format (original, JPEG, PNG, WebP) and quality; a neutral `photo-xxxxxx.ext` file name (on by default). The presets and the «Clean and download» / «Clean and share» buttons open the section, and the same two buttons close it. Where the Web Share API is available (iOS, Android, macOS Safari), "Clean and share" sends the file straight to the share sheet, bypassing the gallery. The «reverse image search» card is hidden: measured against four search engines, its three levels left the copies findable ([`docs/anti-search-2026-12-04.md`](docs/anti-search-2026-12-04.md)).
- **Three languages, four themes:** Russian, English and Uzbek at `/`, `/en/` and `/uz/`, each with its own title, description, `hreflang`, JSON-LD and a static copy of the page text for crawlers that do not run JavaScript. Themes: light, dark, auto, high-contrast.
- **How the Uzbek is made:** the Uzbek text was machine-translated from the Russian by Tilmoch, an Uzbek startup, in one pass in 1.13.0 (the dictionary `src/i18n/messages.ts`, the Uzbek strings of the heuristics, the 404 page, the share card). Apostrophes follow the family rule: o‘ and g‘ take U+2018, other glottal stops U+2019 (`apostrophes.test.ts`). A new or changed Russian string goes through Tilmoch the same way; there is no pipeline that does it on its own. `/uz/` says so under the intro: «Sahifa rus tilidan Tilmoch yordamida avtomatik ravishda tarjima qilingan…». The Uzbek share card is `public/images/og-card-uz.png`: the family's share-card template has no FoundYou Uzbek card yet, so it was rendered outside the template in its layout, faces and colours with Tilmoch's words (the same render of the Russian words differs from `og-card-ru.png` by 0.4 of 255 per pixel on average); a template render replaces it when the template gets the card.

## Privacy

**The photo never leaves the browser.** The file and its pixels stay on the device. Metadata parsing, detection, OCR, the profile heuristics, cleanup, export and verification of the result run there and make no network requests.

**What the Functions receive.** Only when EXIF has coordinates, the page automatically asks the site's own Cloudflare Pages Functions for place context and says right under the result what was sent:

- latitude and longitude, rounded to 4 decimals (~11 m) on the client (`src/hooks/useGeoContext.ts`) and rounded again on the server;
- the capture date and time (ISO `timestamp` and the camera's wall-clock `local`), only for the weather request;
- the country code from the geocoder's answer and the date, only for the holidays request (the code also picks the Wikipedia languages for landmarks).

The image, the file name and the rest of the metadata are not sent.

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

**The Google links are the reader's choice.** Under the map, «Open in Google Maps» and «Street View» are plain links (`src/utils/mapLinks.ts`): the coordinates go into a `google.com` URL only when the reader taps one, in a new tab, and the line under the buttons says Google will then see the coordinates and the reader's IP address. The page itself never requests anything from Google, so the CSP still names no third-party host.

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
- **Place context depends on public services** (Nominatim, Open-Meteo, Overpass, Nager.Date, Wikipedia). A 429 is not retried automatically, only by the "Retry" button, because public servers ban for it. Weather is available only for dates from 1940-01-01 up to today (UTC): tomorrow's date, which a camera clock east of Greenwich can show, gets no weather, and the archive is not asked.
- **A batch is five photos at most and has no archive.** Copies are downloaded one after another (a browser may ask before it takes several files from one page; every copy also has its own button) or shared in one sheet where the browser accepts several files. With a blur switched on, every photo is read in full before its copy, which takes several seconds per photo. Checked in Chromium; the multi-file picker and share sheet on iOS and Android are not verified yet.
- **Browser differences:** without canvas filter support (Safari before 18) blur falls back to pixelation; a format the browser cannot encode is exported as JPEG with a notice; "Clean and share" appears only where the Web Share API can share files.

## Tech stack

- **App:** React, TypeScript, Vite; a single-page app with no backend and no database.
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

- [docs/adr/0001-heic-decoding-and-metadata-extraction.md](docs/adr/0001-heic-decoding-and-metadata-extraction.md): why HEIC is decoded and parsed in the browser (in Russian).
- [CHANGELOG.md](CHANGELOG.md): change history (in Russian).
- [SECURITY.md](SECURITY.md): how to report a vulnerability, and what leaves the device.
- [CLAUDE.md](CLAUDE.md): the rules for working in the code.
- Reference by area, with the measurement behind each threshold: [pages](docs/pages.md), [design system](docs/design.md), [Functions](docs/server.md), [analysis](docs/analysis.md), [the app's sections](docs/ui.md), [privacy invariants](docs/privacy.md), [tests and reports](docs/testing.md).

---

Built by [Semyon Morgunov](https://s.morgunov.tech) with Claude Code as pair programmer.
