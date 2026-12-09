import type { PagesEventContext } from './api/_types';
import { buildOf, technicalHostRedirect as redirectTo, withBuild } from './_lib/edge.js';

/**
 * Runs before every Function, on the paths `public/_routes.json` sends to Functions: the three
 * language pages and `/api/*`. Static files never reach it. What it does is the family's, from
 * the vendored `_lib/edge.js` (a copy of kit/v1/edge.js of s.morgunov.tech, kept by ds-sync).
 *
 * The project's own technical host, meta-data-2o8.pages.dev (Pages project `exifcleaner`),
 * answers a page request with a permanent redirect to the same path on the site (since 1.10.3):
 * noindex alone keeps a URL out of an index only once a crawler comes back, and points nowhere.
 * Only GET and HEAD move. A preview host has one more label
 * (`<hash|branch>.meta-data-2o8.pages.dev`) and stays reachable for checking a branch. `/api/*`
 * is not moved: a Function answers only its own origin (`sameOrigin`), so a page left open on the
 * technical host keeps its requests, and every API answer already carries noindex. Static files
 * on the technical host keep the noindex of `public/_headers`. The host is matched exactly (since
 * 1.10.4): a copy someone deploys from this repo keeps its own pages.dev address.
 *
 * Every answer that passes here carries `X-Build`, seven hex digits of the deployed commit
 * (since 1.11.0; Pages gives a Function `CF_PAGES_COMMIT_SHA`): the proof of a deploy is
 * `curl -I https://foundyou.morgunov.tech/`, as on every site of the family. Locally there is no
 * such variable and no header.
 */
export const SITE = 'https://foundyou.morgunov.tech';
export const TECHNICAL_HOST = 'meta-data-2o8.pages.dev';

export function technicalHostRedirect(request: Request): Response | null {
  return redirectTo(request, { site: SITE, host: TECHNICAL_HOST, skip: ['/api/'] });
}

export type MiddlewareContext = PagesEventContext & { next(): Promise<Response> };

export async function onRequest({ request, env, next }: MiddlewareContext): Promise<Response> {
  const moved = technicalHostRedirect(request);
  if (moved) return moved;
  return withBuild(await next(), buildOf(env as Record<string, unknown> | null));
}
