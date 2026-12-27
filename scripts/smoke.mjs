#!/usr/bin/env node
/**
 * Smoke test of the whole flow in a real browser: the hero renders, a JPEG with EXIF (drawn on
 * a canvas, then extended by the fixture script) goes through the file input, the three
 * sections appear, the facts are gathered, the «metadata only» export produces a file the
 * page verifies as «0 fields left» and that carries neither an Exif segment nor the Samsung
 * trailer the fixture had, and the «apply all» export re-encodes the picture into a JPEG with
 * no Exif and a verification that names the fingerprint distance. Then a batch: two files go
 * through the same input, the strip shows two photos, a click opens the second, and «all photos»
 * downloads one clean copy per file, each with its own verification line. A page error or a
 * console.error the allowlist below does not name fails the run.
 *
 * Runs against an already running server (the Vite dev server by default):
 *
 *   npm run dev            # in another terminal
 *   npm run smoke          # SMOKE_URL=http://localhost:5173 by default
 *
 * Uses playwright-core with the Chrome already installed on the machine (channel "chrome"), so
 * nothing is downloaded. Every /api/* request is answered locally with an upstream error, so
 * the run needs no network and sends nothing anywhere.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

/* global document, Image */ // the `page.evaluate` callback below runs inside the browser page

const url = process.env.SMOKE_URL ?? 'http://localhost:5173';
const here = fileURLToPath(new URL('.', import.meta.url));
const timeout = Number(process.env.SMOKE_TIMEOUT_MS ?? 120_000);

function fail(message) {
  console.error(`SMOKE FAIL: ${message}`);
  process.exit(1);
}

/** A 640×480 JPEG drawn in the browser (a sky, a wall, a sign with text for the OCR pass). */
async function drawBaseJpeg(page) {
  const dataUrl = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 640;
    canvas.height = 480;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('canvas');
    ctx.fillStyle = '#9db9d8';
    ctx.fillRect(0, 0, 640, 240);
    ctx.fillStyle = '#b08a5a';
    ctx.fillRect(0, 240, 640, 240);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(160, 300, 320, 90);
    ctx.fillStyle = '#111111';
    ctx.font = 'bold 48px sans-serif';
    ctx.fillText('AMIR TEMUR 12', 180, 362);
    return canvas.toDataURL('image/jpeg', 0.9);
  });
  return Buffer.from(dataUrl.split(',')[1], 'base64');
}

function buildFixture(baseJpeg, extra = []) {
  const dir = mkdtempSync(join(tmpdir(), 'found-you-smoke-'));
  const base = join(dir, 'base.jpg');
  const out = join(dir, 'fixture.jpg');
  writeFileSync(base, baseJpeg);
  const args = [
    join(here, 'make-exif-fixture.mjs'),
    base,
    out,
    ...['--lat', '41.36123', '--lon', '69.92395', '--heading', '312', '--speed', '0.4'],
    ...['--offset', '+05:00', '--gps-time', '08:20:03', '--make', 'Apple', '--model', 'iPhone 15 Pro'],
    ...['--software', '17.6', '--samsung-mcc', '434'],
    ...extra
  ];
  const result = spawnSync(process.execPath, args, { encoding: 'utf8' });
  if (result.status !== 0) fail(`fixture script: ${result.stderr || result.stdout}`);
  return readFileSync(out);
}

// SMOKE_BROWSER_PATH points at a Chromium binary where no Chrome channel is installed (CI
// containers, the agent sandbox); without it the locally installed Chrome is used as before.
const browserPath = process.env.SMOKE_BROWSER_PATH;
const browser = await chromium.launch(
  browserPath
    ? { executablePath: browserPath, headless: true, args: ['--no-sandbox'] }
    : { channel: 'chrome', headless: true }
);
try {
  const page = await browser.newPage({ acceptDownloads: true });
  page.setDefaultTimeout(timeout);
  const errors = [];
  page.on('pageerror', (error) => errors.push(String(error)));
  // console.error is where React, the hooks (`console.error('analysis', …)`) and the browser itself
  // report what never becomes a pageerror: a failed render, a model that did not load, a resource
  // that did not arrive. Three lines are expected and allowed: the browser's own line for the /api
  // stubs below, which answer 502 on purpose, and the MediaPipe runtime announcing its CPU delegate
  // — an INFO line the Emscripten build routes through `printErr`, once per detector (two face
  // models and the object model, so three per photo). Anything else is a finding.
  const ALLOWED_CONSOLE_ERRORS = [
    /^Failed to load resource: the server responded with a status of 502/,
    /^INFO: Created TensorFlow Lite XNNPACK delegate for CPU\.$/,
    // Tesseract's layout analysis (the `page` and `sparse` readings) says what it took the print
    // size for; like the line above it is the engine's note on stderr, not a failure.
    /^Estimating resolution as \d+$/
  ];
  const consoleErrors = [];
  page.on('console', (message) => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (ALLOWED_CONSOLE_ERRORS.some((pattern) => pattern.test(text))) return;
    consoleErrors.push(text);
  });
  // No upstream calls: every Function answers as if the upstream failed, the UI shows «unavailable».
  await page.route('**/api/**', (route) =>
    route.fulfill({
      status: 502,
      contentType: 'application/json',
      body: JSON.stringify({ ok: false, error: 'upstream-failed' })
    })
  );

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.locator('#hero-title').waitFor();
  const baseJpeg = await drawBaseJpeg(page);
  const fixture = buildFixture(baseJpeg);

  await page
    .locator('input[type="file"]')
    .setInputFiles({ name: 'IMG_0042.jpg', mimeType: 'image/jpeg', buffer: fixture });
  await page.locator('#sec-scene').waitFor();
  await page.locator('#sec-story').waitFor();
  await page.locator('#sec-cleanup').waitFor();

  // The facts arrive once detection has settled: the «Откуда файл» card names the device from EXIF.
  await page.getByText('iPhone 15 Pro', { exact: false }).first().waitFor();

  // «Metadata only» keeps the picture bytes; the export must still verify as clean.
  await page.locator('[data-smoke="metadata-only"]').click();
  const download = page.waitForEvent('download');
  await page.locator('[data-smoke="download"]').click();
  const file = await download;
  const path = await file.path();
  if (!path) fail('no download path');
  const bytes = readFileSync(path);
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) fail('the download is not a JPEG');
  if (bytes.includes(Buffer.from('Exif\0\0', 'latin1'))) fail('an Exif segment survived the export');
  if (bytes.includes(Buffer.from('SEFT', 'latin1'))) fail('the Samsung trailer survived the export');
  // The lossless path keeps the scan bytes: the export ends with the same entropy data as the fixture.
  const tail = fixture.subarray(
    fixture.lastIndexOf(Buffer.from([0xff, 0xd9])) - 64,
    fixture.lastIndexOf(Buffer.from([0xff, 0xd9])) + 2
  );
  if (!bytes.includes(tail)) fail('the picture bytes were re-encoded on the metadata-only path');

  const verify = page.locator('.fy-verify');
  await verify.waitFor();
  const text = (await verify.textContent()) ?? '';
  if (!/осталось 0|0 left|0 ta|0 qoldi/.test(text)) fail(`unexpected verification text: ${text}`);

  // «Apply all» takes the other path: blur, the weakened camera trace, a 1920 px cap and a new
  // name, so the picture is re-encoded through the canvas. The source was a JPEG and the format is
  // «original», so the export must be a JPEG again, with no Exif, new entropy data and a clean
  // verification. «Apply all» is found by its visible text, in whichever language the page is in;
  // the download button by its mark, because section 03 has two rows of actions.
  await page.getByRole('button', { name: /Применить всё|Apply all|Barchasini qo‘llash/ }).click();
  // The settings changed, so the page withdraws the previous verification until the next export.
  await verify.waitFor({ state: 'hidden' });
  const fullDownload = page.waitForEvent('download');
  await page.locator('[data-smoke="download"]').click();
  const fullPath = await (await fullDownload).path();
  if (!fullPath) fail('no download path for the «apply all» export');
  const fullBytes = readFileSync(fullPath);
  if (fullBytes[0] !== 0xff || fullBytes[1] !== 0xd8) fail('the «apply all» download is not a JPEG');
  if (fullBytes.includes(Buffer.from('Exif\0\0', 'latin1'))) fail('an Exif segment survived the «apply all» export');
  if (fullBytes.includes(tail))
    fail('the «apply all» export kept the original picture bytes instead of re-encoding them');
  await verify.waitFor();
  const fullText = (await verify.textContent()) ?? '';
  if (!/осталось 0|0 left|0 ta|0 qoldi/.test(fullText))
    fail(`unexpected verification text after «apply all»: ${fullText}`);

  // A portrait phone photo: stored lying down, turned upright by Orientation 6 alone. «Metadata only»
  // drops the tag, so the turn has to be in the pixels of the copy: 480×640, not 640×480.
  await page.locator('input[type="file"]').setInputFiles({
    name: 'IMG_0043.jpg',
    mimeType: 'image/jpeg',
    buffer: buildFixture(baseJpeg, ['--orientation', '6'])
  });
  await verify.waitFor({ state: 'hidden' });
  await page.locator('#sec-cleanup').waitFor();
  await page.locator('[data-smoke="metadata-only"]').click();
  const turnedDownload = page.waitForEvent('download');
  await page.locator('[data-smoke="download"]').click();
  const turnedPath = await (await turnedDownload).path();
  if (!turnedPath) fail('no download path for the portrait photo');
  const turned = readFileSync(turnedPath);
  if (turned.includes(Buffer.from('Exif\0\0', 'latin1'))) fail('an Exif segment survived in the portrait photo');
  const turnedSize = await page.evaluate(async (base64) => {
    const image = new Image();
    image.src = `data:image/jpeg;base64,${base64}`;
    await image.decode();
    return `${image.naturalWidth}x${image.naturalHeight}`;
  }, turned.toString('base64'));
  if (turnedSize !== '480x640') fail(`the copy of a portrait photo is ${turnedSize} instead of 480x640`);

  // A batch: the photo with EXIF and the bare JPEG it was made from. The strip appears, the first
  // photo is open, a click opens the second. «Metadata only» with «all photos» then walks both
  // files: two downloads, neither with an Exif segment, and one verification line per file.
  await page.locator('input[type="file"]').setInputFiles([
    { name: 'IMG_0042.jpg', mimeType: 'image/jpeg', buffer: fixture },
    { name: 'bare.jpg', mimeType: 'image/jpeg', buffer: baseJpeg }
  ]);
  const items = page.locator('[data-smoke="batch-item"]');
  await items.nth(1).waitFor();
  if ((await items.count()) !== 2) fail(`the strip shows ${await items.count()} photos instead of 2`);
  await page.locator('[data-smoke="batch-item"][aria-current="true"]').first().waitFor();
  if ((await items.nth(0).getAttribute('aria-current')) !== 'true')
    fail('the first photo of the batch is not the open one');
  await page.locator('#sec-batch-common').waitFor();
  await items.nth(1).click();
  await page.waitForFunction(
    () => document.querySelectorAll('[data-smoke="batch-item"]')[1]?.getAttribute('aria-current') === 'true'
  );
  if ((await page.locator('[data-smoke="scope-all"]').getAttribute('aria-pressed')) !== 'true')
    fail('a batch does not start with «all photos»');
  const batchDownloads = [];
  page.on('download', (item) => batchDownloads.push(item));
  await page.locator('[data-smoke="metadata-only"]').click();
  await page.locator('[data-smoke="download"]').click();
  const results = page.locator('[data-smoke="batch-results"]');
  await results.waitFor();
  const started = Date.now();
  while (batchDownloads.length < 2) {
    if (Date.now() - started > timeout) fail(`the batch gave ${batchDownloads.length} downloads instead of 2`);
    await page.waitForTimeout(100);
  }
  for (const item of batchDownloads) {
    const itemPath = await item.path();
    if (!itemPath) fail('no download path for a copy of the batch');
    const copy = readFileSync(itemPath);
    if (copy[0] !== 0xff || copy[1] !== 0xd8) fail(`${item.suggestedFilename()} of the batch is not a JPEG`);
    if (copy.includes(Buffer.from('Exif\0\0', 'latin1')))
      fail(`an Exif segment survived in ${item.suggestedFilename()}`);
  }
  const lines = await results.locator('.fy-verify').allTextContents();
  if (lines.length !== 2) fail(`the batch shows ${lines.length} verification lines instead of 2`);
  if (!lines.every((line) => /осталось 0|0 left|0 ta|0 qoldi/.test(line)))
    fail(`unexpected verification of the batch: ${lines.join(' | ')}`);
  // The walk ends on the photo the reader had open, with its sections back on the page.
  await page.locator('#sec-cleanup').waitFor();
  if ((await items.nth(1).getAttribute('aria-current')) !== 'true')
    fail('after the batch export the open photo is not the one the reader had open');

  // The comparison table fits the narrowest phone in every language: the longest Uzbek words were cut off at its edge.
  await page.setViewportSize({ width: 320, height: 800 });
  for (const path of ['/', '/en/', '/uz/']) {
    await page.goto(new URL(path, url).href);
    const table = page.locator('.fy-site-table');
    await table.waitFor();
    await page.evaluate(() => document.fonts.ready);
    const cut = await table.evaluate((node) =>
      [node, ...node.querySelectorAll('th, td')]
        .filter((box) => box.scrollWidth > box.clientWidth)
        .map((box) => box.textContent.trim().slice(0, 40))
    );
    if (cut.length > 0) fail(`the comparison table on ${path} does not fit 320 px: ${cut.join(' | ')}`);
  }

  if (errors.length > 0) fail(`page errors: ${errors.join('; ')}`);
  if (consoleErrors.length > 0) fail(`console errors: ${consoleErrors.join(' | ')}`);
  console.log(
    `SMOKE PASS: ${bytes.length} bytes (metadata only), ${fullBytes.length} bytes (apply all), ${batchDownloads.length} copies of a batch; "${text.trim()}" / "${fullText.trim()}"`
  );
} finally {
  await browser.close();
}
