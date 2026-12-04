#!/usr/bin/env node
// Draws the second sample of the first screen: a screenshot of an electronic boarding pass.
//
//   node scripts/make-sample.mjs            writes public/images/demo-pass.png
//
// Everything on it is invented here, in this file: the passenger, the flight, the booking
// reference, and the Aztec code, which carries the same invented data in the airlines' own layout
// (IATA BCBP), so the page reads it the way it reads a real pass. No airline is named and «XX» is
// not a carrier. The page says so under the button (`demoPassNotice`).
//
// It needs the local Chrome (playwright-core, as scripts/smoke.mjs does) and the code writer of
// zxing-wasm, which is already a dependency: its reader is what the page decodes with.
/* global document */ // the `page.evaluate` callback below runs inside the browser page
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const OUT = join(root, 'public/images/demo-pass.png');

const PASS = {
  surname: 'PETROVA',
  given: 'ANNA',
  nameRu: 'Петрова Анна',
  reference: 'R7TQ4N',
  from: 'TAS',
  fromCity: 'Ташкент',
  to: 'IST',
  toCity: 'Стамбул',
  carrier: 'XX',
  flight: '204',
  /** 15 March: day 074 of the year, which is what the code carries. */
  dayOfYear: '074',
  date: '15 марта 2026',
  boarding: '06:40',
  departure: '07:20',
  gate: 'B7',
  seat: '12A',
  sequence: '45'
};

/** IATA BCBP, the 60 mandatory characters of a one-leg pass. */
const bcbp = [
  'M1',
  `${PASS.surname}/${PASS.given}`.padEnd(20),
  'E',
  PASS.reference.padEnd(7),
  PASS.from,
  PASS.to,
  PASS.carrier.padEnd(3),
  PASS.flight.padStart(4, '0').padEnd(5),
  PASS.dayOfYear,
  'Y',
  PASS.seat.padStart(4, '0'),
  PASS.sequence.padStart(4, '0').padEnd(5),
  '1',
  '00'
].join('');
if (bcbp.length !== 60) throw new Error(`BCBP is ${bcbp.length} characters, not 60`);

const writer = await import('zxing-wasm/writer');
writer.prepareZXingModule({
  overrides: {
    wasmBinary: readFileSync(join(dirname(require.resolve('zxing-wasm/writer')), '../../writer/zxing_writer.wasm'))
  }
});
const code = await writer.writeBarcode(bcbp, { format: 'Aztec', scale: 1 });
if (code.error || !code.svg) throw new Error(`Aztec: ${code.error || 'no picture'}`);
const size = Number(/width="(\d+)"/.exec(code.svg)?.[1]);
const aztec = code.svg
  .slice(code.svg.indexOf('<svg'))
  .replace(
    /<svg[^>]*>/,
    `<svg viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges" xmlns="http://www.w3.org/2000/svg">`
  );

// The faces go in as data: a page written with `setContent` has no file origin, and Chrome refuses
// it a `file:` font without a word — the sample then comes out in the machine's fallback face.
const font = (file) => `data:font/woff2;base64,${readFileSync(join(root, 'public/fonts', file)).toString('base64')}`;
const face = (weight, range) =>
  `@font-face{font-family:Plex;font-weight:${weight};src:url("${font(`plex-sans-${range}-${weight}.woff2`)}") format("woff2")}`;

const html = `<!doctype html><meta charset="utf-8"><style>
${[400, 500, 600].flatMap((weight) => [face(weight, 'cyr'), face(weight, 'latin')]).join('\n')}
*{box-sizing:border-box;margin:0}
body{width:390px;height:844px;background:#eef0f3;color:#14171c;font:400 15px/1.35 Plex,sans-serif}
.bar{display:flex;justify-content:space-between;padding:14px 26px 8px;font-weight:600;font-size:15px}
.top{padding:10px 20px 14px;font-weight:600;font-size:20px}
.pass{margin:0 14px;background:#fff;border:1px solid #d5d9e0}
.head{padding:14px 18px;background:#14171c;color:#fff;font-weight:600;font-size:15px;letter-spacing:.04em}
.head span{display:block;font-weight:400;font-size:12px;letter-spacing:.08em;opacity:.75}
.row{display:flex;gap:18px;padding:12px 18px;border-top:1px solid #e3e6eb}
.row>div{flex:1}
.k{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#6a7280}
.v{font-size:19px;font-weight:600}
.v small{display:block;font-size:13px;font-weight:400;color:#3c4350}
.route .v{font-size:30px;line-height:1.1}
.code{padding:18px;border-top:1px solid #e3e6eb;text-align:center}
.code svg{width:216px;height:216px;display:block;margin:0 auto 10px}
.note{padding:14px 22px;font-size:13px;color:#3c4350}
</style>
<div class="bar"><span>21:14</span><span>5G 82 %</span></div>
<div class="top">Мои поездки</div>
<div class="pass">
  <div class="head">ПОСАДОЧНЫЙ ТАЛОН<span>BOARDING PASS</span></div>
  <div class="row"><div><div class="k">Пассажир / Passenger</div><div class="v">${PASS.nameRu}<small>${PASS.surname} / ${PASS.given}</small></div></div></div>
  <div class="row route">
    <div><div class="k">Откуда</div><div class="v">${PASS.from}<small>${PASS.fromCity}</small></div></div>
    <div><div class="k">Куда</div><div class="v">${PASS.to}<small>${PASS.toCity}</small></div></div>
  </div>
  <div class="row">
    <div><div class="k">Рейс</div><div class="v">${PASS.carrier} ${PASS.flight}</div></div>
    <div><div class="k">Дата</div><div class="v">${PASS.date}</div></div>
  </div>
  <div class="row">
    <div><div class="k">Посадка</div><div class="v">${PASS.boarding}</div></div>
    <div><div class="k">Вылет</div><div class="v">${PASS.departure}</div></div>
    <div><div class="k">Выход</div><div class="v">${PASS.gate}</div></div>
    <div><div class="k">Место</div><div class="v">${PASS.seat}</div></div>
  </div>
  <div class="row"><div><div class="k">Номер бронирования</div><div class="v">${PASS.reference}</div></div></div>
  <div class="code">${aztec}<div class="k">Покажите код при посадке</div></div>
</div>
<p class="note">Посадка заканчивается за 20 минут до вылета. Возьмите с собой паспорт.</p>`;

const browser = await chromium.launch(
  process.env.SMOKE_BROWSER_PATH
    ? { executablePath: process.env.SMOKE_BROWSER_PATH, headless: true }
    : { channel: 'chrome', headless: true }
);
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 });
const page = await context.newPage();
await page.setContent(html, { waitUntil: 'networkidle' });
const faces = await page.evaluate(async () => {
  await document.fonts.ready;
  return [...document.fonts].filter((face) => face.status === 'error').length;
});
if (faces > 0) throw new Error(`${faces} font faces did not load: the sample would be drawn in a fallback face`);
await page.screenshot({ path: OUT, type: 'png' });
await browser.close();
console.log(`${OUT}\n${bcbp}`);
