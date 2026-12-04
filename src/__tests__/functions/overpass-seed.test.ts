import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import exifr from 'exifr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { coordKey } from '../../../functions/api/_geo';
import { SEED_CELL, SEED_ELEMENTS } from '../../../functions/api/_overpassSeed';
import { onRequest as nearbyPoi } from '../../../functions/api/nearby-poi';
import { onRequest as placeContext } from '../../../functions/api/place-context';
import { onRequest as surveillance } from '../../../functions/api/surveillance-candidates';
import { callJson, installCaches, jsonResponse, mockFetch, urlOf } from './_harness';
import { overpassPayload } from './_overpassFixture';

const SAMPLE = { lat: SEED_CELL[0], lon: SEED_CELL[1] };

beforeEach(() => {
  installCaches();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the sample photo’s cell is answered from the stored copy', () => {
  it('all three endpoints answer 200 with X-Cache: SEED and no upstream call, even with Overpass down', async () => {
    const fetch = mockFetch(async () => new Response('at capacity', { status: 502 }));

    const poi = await callJson(nearbyPoi, urlOf('/api/nearby-poi', SAMPLE));
    const cctv = await callJson(surveillance, urlOf('/api/surveillance-candidates', SAMPLE));
    const context = await callJson(placeContext, urlOf('/api/place-context', SAMPLE));

    expect(fetch).not.toHaveBeenCalled();
    for (const { response, body } of [poi, cctv, context]) {
      expect(response.status).toBe(200);
      expect(response.headers.get('X-Cache')).toBe('SEED');
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(body.ok).toBe(true);
    }
    expect(poi.body.data.length).toBeGreaterThan(0);
    expect(poi.body.data.length).toBeLessThanOrEqual(5);
  });

  it('a point that rounds into the cell is served from the copy; the next cell asks Overpass', async () => {
    const fetch = mockFetch(async () => jsonResponse(overpassPayload()));

    const inside = await callJson(nearbyPoi, urlOf('/api/nearby-poi', { lat: '41.33634', lon: '69.29412' }));
    expect(inside.response.headers.get('X-Cache')).toBe('SEED');
    expect(fetch).not.toHaveBeenCalled();

    const next = await callJson(nearbyPoi, urlOf('/api/nearby-poi', { lat: '41.3364', lon: '69.2941' }));
    expect(next.response.headers.get('X-Cache')).toBe('MISS');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps the two separators that split the answer into its three sets', () => {
    expect(SEED_ELEMENTS.filter((element) => element.type === 'count')).toHaveLength(2);
  });

  it('is the cell written into public/images/demo.jpg', async () => {
    const gps = await exifr.gps(readFileSync(resolve(process.cwd(), 'public/images/demo.jpg')));
    expect(gps).toBeTruthy();
    expect(coordKey(gps!.latitude, gps!.longitude)).toEqual([...SEED_CELL]);
  });
});
