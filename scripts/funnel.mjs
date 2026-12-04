#!/usr/bin/env node
// The funnel, read from Cloudflare's own request log — the page has no analytics and gets none.
//
//   node scripts/funnel.mjs                 the last 14 days
//   node scripts/funnel.mjs --days 7 --own NL   and a second column without the requests from NL
//
// It needs `cf-api` in ~/.local/bin (the owner's read-only Cloudflare token). The numbers are requests, not
// people: nothing on the page identifies a reader, so a person cannot be counted. A stage is the
// request only that step of the page makes; what a browser already holds in its cache (the engines
// are `immutable`) is not requested again, so «photo opened» counts first runs. The export leaves
// no request at all and is not in the table. Keep the window short: over about two weeks Cloudflare
// answers from a 10 % sample and a stage of a few requests rounds to nothing.
import { execFileSync } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';

const HOST = 'foundyou.morgunov.tech';
const ZONE_NAME = 'morgunov.tech';

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 && args[at + 1] ? args[at + 1] : fallback;
};
const days = Number(option('days', '14'));
const own = option('own', '');
if (!Number.isFinite(days) || days <= 0 || (own && !/^[A-Z]{2}$/.test(own))) {
  console.error('usage: node scripts/funnel.mjs [--days N] [--own CC]');
  process.exit(2);
}

/** What each step of the page asks the site for, and nothing else does. */
const STAGES = [
  [
    'pages',
    'Страница отдана (все клиенты, с мониторами и ботами)',
    'clientRequestPath_in:["/","/en/","/uz/"],edgeResponseStatus:200'
  ],
  ['browsers', 'Скрипт страницы загружен (браузер)', 'clientRequestPath_like:"/assets/main-%.js"'],
  ['sample', 'Нажат пример (любой из двух)', 'clientRequestPath_like:"/images/demo%"'],
  [
    'photo',
    'Фото открыто впервые (загружен движок распознавания)',
    'clientRequestPath_like:"/mediapipe/%/vision_wasm%.wasm"'
  ],
  ['gps', 'В фото есть координаты (запрос адреса)', 'clientRequestPath:"/api/reverse-geocode"'],
  ['map', 'Открыта карта (запросы плиток)', 'clientRequestPath_like:"/api/tiles/%"']
];

/**
 * The owner's tool by its full path, so the command is not looked up on PATH (Sonar S4036): a
 * directory earlier on PATH that someone else can write to cannot stand in for it.
 */
const CF_API = join(homedir(), '.local/bin/cf-api');

/** `cf-api` exits 1 on an answer without `"success": true`, and a GraphQL answer has no such key: its text is still the answer. */
function cfApi(...params) {
  try {
    return execFileSync(CF_API, params, {
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe']
    });
  } catch (error) {
    if (typeof error.stdout === 'string' && error.stdout.trimStart().startsWith('{')) return error.stdout;
    console.error(error.stderr || error.message);
    process.exit(1);
  }
}

const zoneLine = cfApi('zones')
  .split('\n')
  .find((line) => line.split('\t')[0] === ZONE_NAME);
if (!zoneLine) {
  console.error(`cf-api zones does not list ${ZONE_NAME}`);
  process.exit(1);
}
const zone = zoneLine.split('\t')[1];

const until = new Date();
const since = new Date(until.getTime() - days * 24 * 3600 * 1000);
const base = `datetime_geq:"${since.toISOString()}",datetime_lt:"${until.toISOString()}",clientRequestHTTPHost:"${HOST}",requestSource:"eyeball"`;
const group = (alias, filter) =>
  `${alias}:httpRequestsAdaptiveGroups(limit:1,filter:{${base},${filter}}){count avg{sampleInterval}}`;
const fields = STAGES.flatMap(([id, , filter]) => [
  group(id, filter),
  ...(own ? [group(`${id}Other`, `${filter},clientCountryName_neq:"${own}"`)] : [])
]);
const query = `{viewer{zones(filter:{zoneTag:"${zone}"}){${fields.join(' ')}}}}`;
const answer = JSON.parse(cfApi('POST', '/graphql', JSON.stringify({ query })));
if (answer.errors?.length) {
  console.error(answer.errors.map((error) => error.message).join('\n'));
  process.exit(1);
}
const data = answer.data.viewer.zones[0];
const count = (id) => data[id]?.[0]?.count ?? 0;
// An interval of 1 is every request counted; anything above it is an estimate from a sample.
const sampled = Object.values(data).some((rows) => (rows[0]?.avg?.sampleInterval ?? 1) > 1);

console.log(`${HOST}, запросы за ${days} дн. (до ${until.toISOString().slice(0, 10)})\n`);
for (const [id, label] of STAGES) {
  const rest = own ? `  без ${own}: ${String(count(`${id}Other`)).padStart(6)}` : '';
  console.log(`${String(count(id)).padStart(7)}${rest}  ${label}`);
}
if (sampled) console.log('\nОтвет собран по выборке: сократите окно (--days), малые числа округлены.');
