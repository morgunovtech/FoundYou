// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LocationDetails } from '../../components/story/LocationDetails';
import { useGeoContext } from '../../hooks/useGeoContext';
import { I18nProvider, messages } from '../../i18n';
import type { StructuredMetadata } from '../../types/metadata';

/*
 * The camera list and the facts about the place appear only with data, so until 1.13.5 a failed
 * lookup looked exactly like an empty one: no block, no word. Here the real hook asks a stubbed
 * network. The failure is a 429, which the hook never repeats on its own.
 */
vi.mock('../../components/MapBlock', () => ({ MapBlock: () => null }));

const METADATA: StructuredMetadata = {
  groups: { exif: {}, xmp: {}, iptc: {}, icc: {} },
  gps: { lat: 41.3111, lon: 69.2797 },
  completeness: 0.5
};

const CAMERAS = '/api/surveillance-candidates';
const PLACE = '/api/place-context';
const NO_PLACE = { sensitive: [], transport: [] };

/** Endpoint → what it answers now. Absent: a 429 for these two, an empty list for the rest. */
let answers: Record<string, unknown>;
let asked: string[];

const json = (body: unknown, status = 200) =>
  Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));

function Card() {
  const geo = useGeoContext(METADATA);
  return <LocationDetails geo={geo} metadata={METADATA} ocrResult={null} platform={null} remote accuracyLabel={null} />;
}

const renderCard = () =>
  render(
    <I18nProvider>
      <Card />
    </I18nProvider>
  );

const PAGES = [
  ['ru', '/'],
  ['en', '/en/'],
  ['uz', '/uz/']
] as const;

describe('a failed lookup in the location card', () => {
  beforeEach(() => {
    answers = {};
    asked = [];
    vi.stubGlobal('fetch', (url: string) => {
      const path = String(url).split('?')[0];
      asked.push(path);
      if (path in answers) return json({ ok: true, data: answers[path] });
      if (path !== CAMERAS && path !== PLACE) return json({ ok: true, data: [] });
      return json({ ok: false, error: 'rate-limited' }, 429);
    });
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    window.history.replaceState(null, '', '/');
  });

  it.each(PAGES)(
    '%s: says that the cameras and the place did not load, each with its own retry',
    async (lang, path) => {
      window.history.replaceState(null, '', path);
      renderCard();
      const m = messages[lang];
      const cameras = await screen.findByText(m.insightSurveillanceError);
      const place = await screen.findByText(m.insightPlaceContextError);
      expect(screen.getByText(m.insightSurveillanceTitle)).toBeTruthy();
      expect(screen.getByText(m.insightCompactPlaceContext)).toBeTruthy();
      expect(within(cameras.parentElement as HTMLElement).getByRole('button', { name: m.retry })).toBeTruthy();
      expect(within(place.parentElement as HTMLElement).getByRole('button', { name: m.retry })).toBeTruthy();
    }
  );

  it('a retry that brings data replaces the message with it', async () => {
    window.history.replaceState(null, '', '/en/');
    renderCard();
    const m = messages.en;
    const cameras = await screen.findByText(m.insightSurveillanceError);
    const place = await screen.findByText(m.insightPlaceContextError);
    answers[CAMERAS] = [{ name: 'Gate camera', category: 'surveillance', distance: 40 }];
    answers[PLACE] = { ...NO_PLACE, sensitive: [{ kind: 'school', name: 'No. 1', distance: 120 }] };
    asked = [];
    fireEvent.click(within(cameras.parentElement as HTMLElement).getByRole('button'));
    fireEvent.click(within(place.parentElement as HTMLElement).getByRole('button'));

    expect(await screen.findByText('Gate camera')).toBeTruthy();
    expect(await screen.findByText(m.insightCompactSensitive)).toBeTruthy();
    expect(screen.queryByText(m.insightSurveillanceError)).toBeNull();
    expect(screen.queryByText(m.insightCompactPlaceContext)).toBeNull();
    expect(asked.sort()).toEqual([PLACE, CAMERAS]);
  });

  it('a retry that finds nothing names what was not found, next to places from the same map', async () => {
    answers['/api/nearby-poi'] = [{ name: 'Corner cafe', category: 'cafe', distance: 30 }];
    window.history.replaceState(null, '', '/en/');
    renderCard();
    const m = messages.en;
    const cameras = await screen.findByText(m.insightSurveillanceError);
    const place = await screen.findByText(m.insightPlaceContextError);
    answers[CAMERAS] = [];
    answers[PLACE] = NO_PLACE;
    fireEvent.click(within(cameras.parentElement as HTMLElement).getByRole('button'));
    fireEvent.click(within(place.parentElement as HTMLElement).getByRole('button'));

    expect(await screen.findByText(m.insightSurveillanceEmpty)).toBeTruthy();
    expect(await screen.findByText(m.insightPlaceContextEmpty)).toBeTruthy();
    // The map does have something here, so the line must not say it has nothing.
    expect(screen.getByText('Corner cafe')).toBeTruthy();
    expect(m.insightPlaceContextEmpty).toContain('land use');
    // The same regions that announced the failure announce the outcome.
    expect(cameras.isConnected && cameras.getAttribute('role')).toBe('status');
    expect(place.isConnected && place.getAttribute('role')).toBe('status');
    expect(cameras.textContent).toBe(m.insightSurveillanceEmpty);
    expect(place.textContent).toBe(m.insightPlaceContextEmpty);
  });

  it('control: an answer with nothing in it leaves no block', async () => {
    window.history.replaceState(null, '', '/en/');
    answers[CAMERAS] = [];
    answers[PLACE] = NO_PLACE;
    renderCard();
    const m = messages.en;
    await waitFor(() => expect(screen.queryByText(m.insightCompactLoading)).toBeNull());
    expect(screen.getByText(m.insightPoiEmpty)).toBeTruthy();
    expect(screen.queryByText(m.insightSurveillanceTitle)).toBeNull();
    expect(screen.queryByText(m.insightCompactPlaceContext)).toBeNull();
  });
});
