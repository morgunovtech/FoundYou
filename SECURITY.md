# Security

Please report vulnerabilities privately, by any of these:

1. e-mail to ask@morgunov.tech;
2. the contact bot in Telegram, https://t.me/morgunovtech_bot?start=security;
3. on GitHub, **Security → Report a vulnerability** in this repository.

Don't open a public issue for them. You get a first answer within a week. If a photo is needed to reproduce the problem, send a made-up one, not a private picture.

## In scope

- The page at https://foundyou.morgunov.tech (`/`, `/en/`, `/uz/`) and its code in `src/` and `public/`.
- The Pages Functions in `functions/`: `/api/*`, which answer this site's own pages only, and the middleware.

The photo is meant to stay on the device. Especially welcome:

- a way to make the page send the photo, its pixels, its file name or any metadata beyond the list below;
- metadata left in a JPEG or PNG copy the page reports as clean;
- a file that runs code in the page when it is opened;
- a way to use the Functions as a proxy to a host or an address of the caller's choosing.

A flaw in a public service the Functions ask (OpenStreetMap, Open-Meteo, Wikipedia, Nager.Date) belongs to that service.

## What leaves the device

- **Never:** the image, its pixels, the file name and the full metadata. Reading, detection, text recognition, clean-up and the check of the copy run in the browser.
- **When the open photo has GPS coordinates**, without a click: latitude and longitude rounded to 4 decimals (about 11 m), the capture date and time for the weather, the country code and date for the holidays. They go to this site's own Functions, which ask the public services; those see Cloudflare, not the reader. The page shows what was sent.
- **Only after "Show the map":** the numbers of the map tiles in view, through the same Functions.
- **Only on a tap:** the Google Maps and Street View links open google.com with the photo's exact coordinates (Street View also gets the direction, when the file records one), and Google sees the reader's IP address.

There are no analytics and no cookies. The Content-Security-Policy (`public/_headers`) names no third-party host, and `src/utils/networkGuard.ts` refuses requests from the page's scripts to other hosts. The endpoints and the services behind them are in the README's «Privacy» section, the rules and the measurements in [docs/privacy.md](docs/privacy.md).

## Supported versions

Only the latest release (see [CHANGELOG.md](CHANGELOG.md), in Russian), which is what the site serves. Fixes land on `main`; there are no maintained older branches.
