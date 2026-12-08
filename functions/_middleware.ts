import type { PagesEventContext } from './api/_types';

/**
 * Runs before every Function, on the paths `public/_routes.json` sends to Functions: the three
 * language pages and `/api/*`. Static files never reach it.
 *
 * The project's own technical host, meta-data-2o8.pages.dev (Pages project `exifcleaner`),
 * answers a page request with a permanent redirect to the same path on the site (since 1.10.3), as
 * s.morgunov.tech and fprint.morgunov.tech do for theirs: noindex alone keeps a URL out of an
 * index only once a crawler comes back, and points nowhere. Only GET and HEAD move. A preview host
 * has one more label (`<hash|branch>.meta-data-2o8.pages.dev`) and stays reachable for checking a
 * branch. `/api/*` is not moved: a Function answers only its own origin (`isSameSite`), so a page
 * left open on the technical host keeps its requests, and every API answer already carries
 * noindex. Static files on the technical host keep the noindex of `public/_headers`. The host is
 * matched exactly (since 1.10.4): a copy someone deploys from this repo keeps its own pages.dev address.
 */
export const SITE = 'https://foundyou.morgunov.tech';
const TECHNICAL_HOST = 'meta-data-2o8.pages.dev';

export function technicalHostRedirect(request: Request): Response | null {
  const url = new URL(request.url);
  if (url.hostname !== TECHNICAL_HOST) return null;
  if (request.method !== 'GET' && request.method !== 'HEAD') return null;
  if (url.pathname.startsWith('/api/')) return null;
  return new Response(null, {
    status: 301,
    headers: {
      Location: SITE + url.pathname + url.search,
      'X-Robots-Tag': 'noindex',
      'Cache-Control': 'public, max-age=3600'
    }
  });
}

export type MiddlewareContext = PagesEventContext & { next(): Promise<Response> };

export async function onRequest({ request, next }: MiddlewareContext): Promise<Response> {
  return technicalHostRedirect(request) ?? next();
}
