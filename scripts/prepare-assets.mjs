#!/usr/bin/env node
/**
 * prepare-assets.mjs — self-hosts the heavy runtime assets so the app never
 * loads anything from third-party CDNs at run time:
 *
 *   public/ocr/                tesseract.js worker + tesseract.js-core wasm builds
 *   public/ocr/lang/           rus / eng traineddata (LSTM "4.0.0_best_int" variant)
 *   public/mediapipe/wasm/     @mediapipe/tasks-vision runtime (loader + wasm; the no-SIMD pair while the package ships one)
 *   public/zxing/              zxing-wasm reader (Aztec, PDF417, DataMatrix, Code 128 …)
 *   public/mediapipe/models/   BlazeFace short-range (faces) + EfficientDet-Lite2 (COCO objects)
 *
 * Idempotent: a copy is skipped when the destination already has the source's
 * size and is not older than it; a download is skipped when the destination
 * exists with the pinned size and SHA-256. Fails loudly on missing sources, HTTP
 * errors, a stalled download, or a size/hash mismatch. Node >= 22.13 (the
 * `engines` field in package.json), ESM, no deps.
 *
 * Wired into `npm run build` so Cloudflare Pages regenerates the assets on
 * every deploy — nothing produced here is committed (see .gitignore).
 */
import { createHash } from 'node:crypto';
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readVersions } from './asset-versions.mjs';

/** Mirrors `engines.node` in package.json. */
const MIN_NODE = { major: 22, minor: 13 };

/** A model download that has not finished in this long is abandoned rather than left hanging. */
const DOWNLOAD_TIMEOUT_MS = 120_000;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const NODE_MODULES = path.join(ROOT, 'node_modules');
const PUBLIC_DIR = path.join(ROOT, 'public');

/**
 * Every runtime asset lives under a directory named after the installed package version
 * (`public/mediapipe/1.0.1/…`), and `_headers` serves those paths as immutable for a year. The
 * roots used to be unversioned with a one-day cache, which made every returning visitor fetch
 * the 33 MB of models again the next day; a version in the path is what lets the cache be long
 * and a package update still reach everyone. `src/assetPaths.ts` builds the same paths from the
 * versions Vite injects (`__ASSET_VERSIONS__`), so the two sides cannot drift apart.
 */
const versions = readAssetVersions();

const OCR_DIR = path.join(PUBLIC_DIR, 'ocr', versions.ocr);
const OCR_LANG_DIR = path.join(OCR_DIR, 'lang');

const MEDIAPIPE_DIR = path.join(PUBLIC_DIR, 'mediapipe', versions.mediapipe);
const MEDIAPIPE_WASM_DIR = path.join(MEDIAPIPE_DIR, 'wasm');
const MEDIAPIPE_MODEL_DIR = path.join(MEDIAPIPE_DIR, 'models');
const C2PA_DIR = path.join(PUBLIC_DIR, 'c2pa', versions.c2pa);
const ZXING_DIR = path.join(PUBLIC_DIR, 'zxing', versions.zxing);

/** Older versioned directories under each root, removed so the build never ships two copies. */
const VERSIONED_ROOTS = [
  [path.join(PUBLIC_DIR, 'ocr'), versions.ocr],
  [path.join(PUBLIC_DIR, 'mediapipe'), versions.mediapipe],
  [path.join(PUBLIC_DIR, 'c2pa'), versions.c2pa],
  [path.join(PUBLIC_DIR, 'zxing'), versions.zxing]
];

/** Output of the previous detection stack (tfjs COCO-SSD); removed so stale weights never ship. */
const STALE_OUTPUT_DIRS = [path.join(PUBLIC_DIR, 'models')];

/**
 * The installed versions of the packages the assets come from. Shared with `vite.config.ts`
 * through `scripts/asset-versions.mjs`, which is the one place that reads them.
 */
function readAssetVersions() {
  return readVersions(ROOT);
}

/** Languages requested by src/hooks/useOCR.ts — createWorker('rus+eng', OEM.LSTM_ONLY). */
const OCR_LANGS = ['rus', 'eng'];

/**
 * tesseract.js v7 fetches `${langPath}/${lang}.traineddata.gz`. With OEM.LSTM_ONLY and
 * no explicit langPath it would default to `@tesseract.js-data/${lang}/4.0.0_best_int`
 * on jsDelivr (node_modules/tesseract.js/src/worker-script/index.js), so we mirror
 * exactly that variant from the npm data packages.
 */
const OCR_LANG_VARIANT = '4.0.0_best_int';

/**
 * The browser worker (node_modules/tesseract.js/src/worker-script/browser/getCore.js)
 * treats `corePath` as a directory and picks one of these by SIMD support + OEM:
 *   tesseract-core[-relaxedsimd|-simd][-lstm].wasm.js
 * The `.wasm.js` builds embed the wasm binary as base64 (Emscripten SINGLE_FILE), so
 * the standalone `.wasm` files are never requested. Set PREPARE_ASSETS_RAW_WASM=1 to
 * copy them anyway (+~19 MB).
 */
const CORE_FILE_PATTERN = /^tesseract-core(-relaxedsimd|-simd)?-lstm\.wasm\.js$/; // OEM 1 (LSTM only) never loads the legacy-engine builds
const RAW_WASM_PATTERN = /^tesseract-core.*\.wasm$/;
const INCLUDE_RAW_WASM = process.env.PREPARE_ASSETS_RAW_WASM === '1';

/**
 * `FilesetResolver.forVisionTasks(basePath)` (node_modules/@mediapipe/tasks-vision/vision_bundle.mjs)
 * requests `${basePath}/vision_wasm_internal.js` + `.wasm`. The `vision_wasm_module_*` builds are
 * only used with the `useModule = true` argument, which src/hooks/useImageAnalysis.ts never passes.
 */
const MEDIAPIPE_WASM_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

/**
 * Up to 1.2.0 the resolver probed for WebAssembly SIMD and asked for this pair on a browser
 * without it. 1.2.2, the next stable release, dropped both the probe and the pair from the package
 * (its release notes: «Remove non-SIMD WebAssembly builds from the MediaPipe Tasks Web SDK»; every
 * current engine has SIMD, Safari since 16.4), so from there the SIMD build is the only one and a
 * browser without SIMD ends in «detection unavailable». The pair is copied when the installed
 * package ships it and skipped when it does not; half a pair is a broken install and fails.
 */
const MEDIAPIPE_WASM_NOSIMD_FILES = ['vision_wasm_nosimd_internal.js', 'vision_wasm_nosimd_internal.wasm'];

/**
 * Model files from the MediaPipe model bucket, pinned to version directory `1` (byte-identical
 * to `latest` as of 2026-09-15) and verified by size + SHA-256 (taken on 2026-11-25 from
 * the files that matched the MD5 GCS publishes as the ETag / `x-goog-hash`, which was the pin
 * until then). To move to a newer revision, bump the URL, size and hash here deliberately;
 * the runtime itself only ever fetches from /mediapipe/models on the app's own origin.
 */
const MEDIAPIPE_MODELS_BASE_URL = 'https://storage.googleapis.com/mediapipe-models/';
const MEDIAPIPE_MODELS = [
  {
    file: 'blaze_face_short_range.tflite',
    url: `${MEDIAPIPE_MODELS_BASE_URL}face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite`,
    size: 229_746,
    sha256: 'b4578f35940bf5a1a655214a1cce5cab13eba73c1297cd78e1a04c2380b0152f'
  },
  {
    // The far pass: BlazeFace full range sees faces that are small in the frame (a group photo),
    // which the short-range model misses entirely; the short-range one owns the close-up it
    // cannot see. Both are loaded, see `useImageAnalysis`.
    file: 'blaze_face_full_range.tflite',
    url: `${MEDIAPIPE_MODELS_BASE_URL}face_detector/blaze_face_full_range/float16/1/blaze_face_full_range.tflite`,
    size: 1_083_786,
    sha256: '3698b18f063835bc609069ef052228fbe86d9c9a6dc8dcb7c7c2d69aed2b181b'
  },
  {
    // Lite2 (448×448 input) over Lite0 (320×320): noticeably better on small and partly hidden
    // objects such as a dog behind two people, at 12 MB instead of 7 MB and a slower pass.
    file: 'efficientdet_lite2.tflite',
    url: `${MEDIAPIPE_MODELS_BASE_URL}object_detector/efficientdet_lite2/float16/1/efficientdet_lite2.tflite`,
    size: 12_138_859,
    sha256: '5d4ebec1029bc9907aeadb9e7b4ac9cb1da6a19d01ad375210a9ae18ba173302'
  }
];

/* ── helpers ───────────────────────────────────────────────── */

const rel = (p) => path.relative(ROOT, p);

function formatBytes(n) {
  if (n >= 1024 * 1024) return `${(n / 1024 / 1024).toFixed(2)} MB`;
  if (n >= 1024) return `${(n / 1024).toFixed(1)} kB`;
  return `${n} B`;
}

/** Stats of a regular file, or null when it does not exist (or is not a file). */
async function fileStat(p) {
  try {
    const s = await stat(p);
    return s.isFile() ? s : null;
  } catch {
    return null;
  }
}

/** Size of a regular file, or -1 when it does not exist. */
async function fileSize(p) {
  return (await fileStat(p))?.size ?? -1;
}

function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/**
 * Copies `src` over `dest` unless the copy already has the source's size and is not older
 * than it. Size alone let a package update with a same-sized file (a rebuilt worker, a
 * patched wasm loader) keep serving the previous build; the copy's mtime is the time of the
 * copy, so a source installed later than that is what "newer" means here.
 */
async function copyIfNeeded(src, dest, summary) {
  const source = await fileStat(src);
  if (!source) {
    throw new Error(`Missing source ${rel(src)} — run \`npm install\` first`);
  }
  const existing = await fileStat(dest);
  if (existing && existing.size === source.size && existing.mtimeMs >= source.mtimeMs) {
    summary.push({ file: rel(dest), size: source.size, action: 'kept' });
    return;
  }
  await mkdir(path.dirname(dest), { recursive: true });
  await copyFile(src, dest);
  summary.push({ file: rel(dest), size: source.size, action: 'copied' });
}

/**
 * Downloads `url` to `dest` unless a file with the expected size and SHA-256 is already there.
 * A wrong size or hash (truncated earlier run, upstream change) is re-fetched once and, if
 * still wrong, aborts the build — better than shipping a model that will not load.
 */
async function downloadIfNeeded({ url, size, sha256: expected }, dest, summary) {
  if ((await fileSize(dest)) === size && sha256(await readFile(dest)) === expected) {
    summary.push({ file: rel(dest), size, action: 'kept' });
    return;
  }
  if ((await fileSize(dest)) >= 0) {
    console.warn(`[prepare-assets] ${rel(dest)} has an unexpected size or hash; re-downloading`);
    await rm(dest, { force: true });
  }
  await mkdir(path.dirname(dest), { recursive: true });
  // A `.part` left by an interrupted run is never the file we want; start clean.
  const tmp = `${dest}.part`;
  await rm(tmp, { force: true });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DOWNLOAD_TIMEOUT_MS);
  let buf;
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} ${res.statusText} while fetching ${url}`);
    }
    buf = Buffer.from(await res.arrayBuffer());
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw new Error(`${url}: no complete answer within ${DOWNLOAD_TIMEOUT_MS / 1000} s`, { cause: err });
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
  if (buf.byteLength !== size) {
    throw new Error(`${url}: expected ${size} bytes, got ${buf.byteLength} — pinned model changed upstream?`);
  }
  const actual = sha256(buf);
  if (actual !== expected) {
    throw new Error(`${url}: SHA-256 ${actual} does not match pinned ${expected}`);
  }
  // Write to a temp name and rename so an interrupted run never leaves a
  // truncated file behind under the final name.
  await writeFile(tmp, buf);
  await rename(tmp, dest);
  summary.push({ file: rel(dest), size: buf.byteLength, action: 'downloaded' });
}

/* ── tesseract.js runtime ──────────────────────────────────── */

async function prepareTesseract(summary) {
  await copyIfNeeded(
    path.join(NODE_MODULES, 'tesseract.js', 'dist', 'worker.min.js'),
    path.join(OCR_DIR, 'worker.min.js'),
    summary
  );

  const coreDir = path.join(NODE_MODULES, 'tesseract.js-core');
  const entries = await readdir(coreDir).catch(() => {
    throw new Error(`Missing ${rel(coreDir)} — run \`npm install\` first`);
  });
  const coreFiles = entries
    .filter((f) => CORE_FILE_PATTERN.test(f) || (INCLUDE_RAW_WASM && RAW_WASM_PATTERN.test(f)))
    .sort();
  if (coreFiles.length === 0) {
    throw new Error(`No tesseract-core*.wasm.js files found in ${rel(coreDir)}`);
  }
  for (const f of coreFiles) {
    await copyIfNeeded(path.join(coreDir, f), path.join(OCR_DIR, f), summary);
  }

  for (const lang of OCR_LANGS) {
    const fileName = `${lang}.traineddata.gz`;
    await copyIfNeeded(
      path.join(NODE_MODULES, '@tesseract.js-data', lang, OCR_LANG_VARIANT, fileName),
      path.join(OCR_LANG_DIR, fileName),
      summary
    );
  }
}

/* ── MediaPipe Tasks Vision runtime + models ───────────────── */

async function prepareMediaPipe(summary) {
  const wasmSrcDir = path.join(NODE_MODULES, '@mediapipe', 'tasks-vision', 'wasm');
  const nosimdPresent = await Promise.all(
    MEDIAPIPE_WASM_NOSIMD_FILES.map(async (f) => (await fileStat(path.join(wasmSrcDir, f))) !== null)
  );
  const shipsNoSimd = nosimdPresent.every(Boolean);
  if (!shipsNoSimd && nosimdPresent.some(Boolean)) {
    const missing = MEDIAPIPE_WASM_NOSIMD_FILES.filter((_, i) => !nosimdPresent[i]).map((f) =>
      rel(path.join(wasmSrcDir, f))
    );
    throw new Error(`Missing source ${missing.join(', ')} — run \`npm install\` first`);
  }
  if (!shipsNoSimd) {
    console.log(
      `[prepare-assets] @mediapipe/tasks-vision ${versions.mediapipe} ships no no-SIMD runtime; SIMD build only`
    );
  }
  const wasmFiles = shipsNoSimd ? [...MEDIAPIPE_WASM_FILES, ...MEDIAPIPE_WASM_NOSIMD_FILES] : MEDIAPIPE_WASM_FILES;
  for (const f of wasmFiles) {
    await copyIfNeeded(path.join(wasmSrcDir, f), path.join(MEDIAPIPE_WASM_DIR, f), summary);
  }
  await Promise.all(
    MEDIAPIPE_MODELS.map((model) => downloadIfNeeded(model, path.join(MEDIAPIPE_MODEL_DIR, model.file), summary))
  );
}

/* ── Content Credentials (c2pa) toolkit: worker + WASM ─────── */

async function prepareC2pa(summary) {
  const dist = path.join(NODE_MODULES, 'c2pa', 'dist');
  await copyIfNeeded(path.join(dist, 'c2pa.worker.min.js'), path.join(C2PA_DIR, 'c2pa.worker.min.js'), summary);
  await copyIfNeeded(
    path.join(dist, 'assets', 'wasm', 'toolkit_bg.wasm'),
    path.join(C2PA_DIR, 'toolkit_bg.wasm'),
    summary
  );
}

/* ── zxing-wasm reader: the barcode formats jsQR cannot read ── */

/**
 * zxing-wasm fetches its `.wasm` from a CDN unless told otherwise, and this project serves
 * every runtime asset from its own origin (privacy invariant 3). The file is copied here and
 * `utils/barcodes.ts` points the module at `/zxing/zxing_reader.wasm`.
 */
async function prepareZxing(summary) {
  const src = path.join(NODE_MODULES, 'zxing-wasm', 'dist', 'reader', 'zxing_reader.wasm');
  await copyIfNeeded(src, path.join(ZXING_DIR, 'zxing_reader.wasm'), summary);
}

/* ── main ──────────────────────────────────────────────────── */

async function removeStaleOutputs() {
  for (const dir of STALE_OUTPUT_DIRS) {
    try {
      await stat(dir);
    } catch {
      continue;
    }
    await rm(dir, { recursive: true, force: true });
    console.log(`[prepare-assets] removed stale ${rel(dir)}/`);
  }
  // Anything under a root that is not the current version directory: a previous version, or the
  // unversioned layout from before 2026-09-24 (files straight under `public/mediapipe/`).
  for (const [root, current] of VERSIONED_ROOTS) {
    let entries;
    try {
      entries = await readdir(root, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (entry.name === current || entry.name === '.gitkeep') continue;
      await rm(path.join(root, entry.name), { recursive: true, force: true });
      console.log(`[prepare-assets] removed stale ${rel(path.join(root, entry.name))}`);
    }
  }
}

function printSummary(summary) {
  const byDir = new Map();
  for (const entry of summary) {
    const dir = path.dirname(entry.file);
    const acc = byDir.get(dir) ?? { files: 0, bytes: 0 };
    acc.files += 1;
    acc.bytes += entry.size;
    byDir.set(dir, acc);
  }
  const width = Math.max(...summary.map((s) => s.file.length));
  console.log('\n[prepare-assets] files:');
  for (const entry of [...summary].sort((a, b) => a.file.localeCompare(b.file))) {
    console.log(`  ${entry.file.padEnd(width)}  ${formatBytes(entry.size).padStart(10)}  ${entry.action}`);
  }
  console.log('\n[prepare-assets] totals:');
  let total = 0;
  for (const [dir, acc] of [...byDir.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    total += acc.bytes;
    console.log(`  ${dir.padEnd(width)}  ${formatBytes(acc.bytes).padStart(10)}  (${acc.files} files)`);
  }
  console.log(`  ${'all'.padEnd(width)}  ${formatBytes(total).padStart(10)}  (${summary.length} files)`);
  const counts = summary.reduce((acc, s) => ({ ...acc, [s.action]: (acc[s.action] ?? 0) + 1 }), {});
  console.log(
    `\n[prepare-assets] done: ${Object.entries(counts)
      .map(([k, v]) => `${v} ${k}`)
      .join(', ')}\n`
  );
}

async function main() {
  const [major, minor] = process.versions.node.split('.').map(Number);
  if (major < MIN_NODE.major || (major === MIN_NODE.major && minor < MIN_NODE.minor)) {
    throw new Error(`Node >= ${MIN_NODE.major}.${MIN_NODE.minor} is required (running ${process.versions.node})`);
  }
  await removeStaleOutputs();
  const summary = [];
  await Promise.all([
    prepareTesseract(summary),
    prepareMediaPipe(summary),
    prepareC2pa(summary),
    prepareZxing(summary)
  ]);
  printSummary(summary);
}

main().catch((err) => {
  console.error(`\n[prepare-assets] FAILED: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
