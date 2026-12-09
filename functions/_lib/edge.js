/**
 * edge.js — what the family's Cloudflare Pages Functions and Workers do the same way. A file of
 * the layer (https://s.morgunov.tech/kit/v1/edge.js): a service lists it in its ds.json with a
 * path of its own (`"paths": { "kit/v1/edge.js": "functions/_lib/edge.js" }`), kit/v1/ds-sync.mjs
 * keeps the copy, and the service imports the copy — nothing is fetched at run time.
 *
 * In here, because every service had its own copy and the copies had drifted:
 *   technicalHostRedirect   <project>.pages.dev → the site, by the exact host name
 *   buildOf, withBuild      the deployed commit as the X-Build header
 *   sameOrigin              «this request came from a page of this very origin»
 *   json                    a JSON answer the browser does not keep
 *   getOrHead               a GET handler that answers HEAD and refuses the rest
 *   fetchWithTimeout        an upstream call whose headers AND body have one deadline
 *   rateLimit, clientIp     a counter per key in KV
 *
 * Not in here, on purpose: the shape of an API answer (`{ ok, data }` in one service, a bare
 * object in another), the edge cache (each service keys it and tells the browser something
 * different), a CSP, anything that names one service. A function moves here when two services
 * have it, and leaves both in the same change.
 *
 * No dependencies; runs in a Pages Function, a Worker and Node >= 22 alike. Types are in the
 * JSDoc, so a TypeScript service reads them with `allowJs`.
 */

/**
 * The project's own technical host, `<project>.pages.dev`, answers a page request with a
 * permanent redirect to the same path on the site: `noindex` alone drops a URL from an index
 * only when its crawler comes back, and points nowhere. Only GET and HEAD move. A preview host
 * has one more label (`<hash|branch>.<project>.pages.dev`) and stays reachable for checking a
 * branch. The host is matched exactly: a copy someone deploys from the public repository gets
 * its own pages.dev address and must keep it, not send its visitors to this site.
 *
 * @param {Request} request
 * @param {{ site: string, host: string, skip?: string[] }} options `site` is the origin without a
 *   trailing slash; `host` the technical host; `skip` path prefixes that stay (an API a page left
 *   open on the technical host still calls)
 * @returns {Response | null} the redirect, or null when the request stays
 */
export function technicalHostRedirect(request, { site, host, skip = [] }) {
  const url = new URL(request.url);
  if (url.hostname !== host) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (skip.some((prefix) => url.pathname.startsWith(prefix))) return null;
  return new Response(null, {
    status: 301,
    headers: {
      Location: site + url.pathname + url.search,
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'public, max-age=3600',
    },
  });
}

/**
 * The commit actually deployed, seven hex digits: Pages gives a Function CF_PAGES_COMMIT_SHA.
 * `fallback` is what the repository stamped at release (local dev, a Worker with its own var).
 *
 * @param {Record<string, unknown> | null | undefined} env
 * @param {string} [fallback]
 * @returns {string}
 */
export function buildOf(env, fallback = '') {
  const sha = env?.CF_PAGES_COMMIT_SHA;
  return typeof sha === 'string' && /^[0-9a-f]{7,40}$/i.test(sha) ? sha.slice(0, 7).toLowerCase() : fallback;
}

/**
 * The same response with `X-Build: <build>` — the proof of a deploy, read with `curl -I`.
 * An empty build leaves the response as it is: no header is better than an empty one.
 *
 * @param {Response} response
 * @param {string} build
 * @returns {Response}
 */
export function withBuild(response, build) {
  if (!build) return response;
  const marked = new Response(response.body, response);
  marked.headers.set('X-Build', build);
  return marked;
}

function hostOf(value) {
  if (!value) return null;
  try {
    return new URL(value).host;
  } catch {
    return null;
  }
}

/**
 * True when the request came from a page of this very origin. Browsers send `Sec-Fetch-Site`,
 * and only `same-origin` passes: `same-site` is any other host under the registrable domain,
 * `none` a typed address or a tool — neither has business calling a service's API or an admin
 * mutation. Without that header (an older browser) the host of `Origin`, then of `Referer`, must
 * be this one. With none of the three the request is refused: a client that says nothing about
 * where it comes from is not the page.
 *
 * @param {Request} request
 * @returns {boolean}
 */
export function sameOrigin(request) {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const host = new URL(request.url).host;
  const origin = hostOf(request.headers.get('origin'));
  if (origin) return origin === host;
  const referer = hostOf(request.headers.get('referer'));
  if (referer) return referer === host;
  return false;
}

/**
 * A JSON answer. `Cache-Control: no-store` unless `headers` says otherwise: `_headers` never
 * reaches what a Function builds, and an API answer on the reader's disk is a record of what
 * they asked.
 *
 * @param {unknown} data
 * @param {number} [status]
 * @param {HeadersInit} [headers] added to, and winning over, the two defaults
 * @returns {Response}
 */
export function json(data, status = 200, headers) {
  const out = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  if (headers) new Headers(headers).forEach((value, name) => out.set(name, value));
  return new Response(JSON.stringify(data), { status, headers: out });
}

/**
 * A route that only ever produces GET content: HEAD gets the same status and headers with no
 * body (link checkers, uptime monitors and sitemap validators probe with HEAD, and a Function
 * exporting only onRequestGet answers them 404), every other method 405.
 *
 * @template C
 * @param {(context: C & { request: Request }) => Response | Promise<Response>} handler
 * @returns {(context: C & { request: Request }) => Promise<Response>}
 */
export function getOrHead(handler) {
  return async (context) => {
    const method = context.request.method;
    if (method !== 'GET' && method !== 'HEAD') {
      return new Response('Method Not Allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    }
    const response = await handler(context);
    return method === 'HEAD' ? new Response(null, response) : response;
  };
}

/**
 * The body, or the abort the moment the deadline fires. A hand-built Response (a test double, a
 * cached copy) has no link to the controller, so the read is raced against the signal instead of
 * trusted to reject on its own; a real fetch body rejects either way.
 */
function readBody(response, signal) {
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      response.body?.cancel().catch(() => undefined);
      reject(signal.reason ?? new DOMException('The operation was aborted.', 'AbortError'));
    };
    if (signal.aborted) {
      onAbort();
      return;
    }
    signal.addEventListener('abort', onAbort, { once: true });
    response
      .text()
      .then(resolve, reject)
      .finally(() => signal.removeEventListener('abort', onAbort));
  });
}

/**
 * @typedef {{ ok: true, status: number, text: string, headers: Headers }
 *   | { ok: false, reason: 'status', status: number }
 *   | { ok: false, reason: 'timeout' | 'network', status: null }} UpstreamResult
 */

/**
 * fetch() with one deadline for the headers and the body: an upstream that sends its headers and
 * then stalls is cut off like one that never answers. It never throws and never hands back the
 * upstream's error text — the caller gets a reason and maps it to its own answer (429 for a 429,
 * 504 for a timeout, 502 for the rest is the family's habit).
 *
 * @param {string | URL} url
 * @param {RequestInit} [init] headers, method, body; its `signal` is replaced
 * @param {number} [timeoutMs]
 * @returns {Promise<UpstreamResult>}
 */
export async function fetchWithTimeout(url, init = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...init, signal: controller.signal });
    if (!response.ok) {
      response.body?.cancel().catch(() => undefined);
      return { ok: false, reason: 'status', status: response.status };
    }
    const text = await readBody(response, controller.signal);
    return { ok: true, status: response.status, text, headers: response.headers };
  } catch (error) {
    const aborted = controller.signal.aborted || error?.name === 'AbortError';
    return { ok: false, reason: aborted ? 'timeout' : 'network', status: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The address Cloudflare saw the request come from. CF-Connecting-IP is set by the edge on every
 * request and a client cannot forge it; X-Forwarded-For is the client's own word and would let
 * it pick a fresh rate-limit key each time, so there is no fallback to it. `local` is local dev.
 *
 * @param {Request} request
 * @returns {string}
 */
export function clientIp(request) {
  return request.headers.get('cf-connecting-ip') || 'local';
}

/**
 * A counter per key in KV that expires `windowSec` after its last increment: true while the key
 * has made fewer than `max` calls, false from then on. Without a KV binding (local dev, a copy
 * deployed without one) every call passes. KV is eventually consistent, so this is a brake on a
 * flood, not an exact quota. The key must not be something the client chooses — see `clientIp`.
 *
 * @param {{ get(key: string): Promise<string | null>, put(key: string, value: string, options?: { expirationTtl?: number }): Promise<unknown> } | null | undefined} kv
 * @param {string} key the whole KV key, e.g. `rl:login:<ip>`
 * @param {number} max
 * @param {number} windowSec at least 60: KV refuses a shorter expirationTtl
 * @param {(promise: Promise<unknown>) => void} [waitUntil] when given, the write does not hold the answer
 * @returns {Promise<boolean>}
 */
export async function rateLimit(kv, key, max, windowSec, waitUntil) {
  if (!kv) return true;
  const count = Number.parseInt((await kv.get(key)) || '0', 10) || 0;
  if (count >= max) return false;
  const put = kv.put(key, String(count + 1), { expirationTtl: windowSec });
  if (waitUntil) waitUntil(Promise.resolve(put).catch(() => undefined));
  else await put;
  return true;
}
