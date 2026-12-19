import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequest } from '../../../functions/api/holidays';
import type { ApiResponse, HolidaysResult } from '../../../src/types/api';
import { call, callJson, fetchCall, installCaches, jsonResponse, mockFetch, rejectAborted, urlOf } from './_harness';

const PATH = '/api/holidays';

/** Nager.Date v3 shape for DE 2024 (trimmed). */
const NAGER_DE_2024 = [
  {
    date: '2024-01-01',
    localName: 'Neujahr',
    name: "New Year's Day",
    countryCode: 'DE',
    fixed: true,
    global: true,
    counties: null,
    launchYear: null,
    types: ['Public']
  },
  {
    date: '2024-10-03',
    localName: 'Tag der Deutschen Einheit',
    name: 'German Unity Day',
    countryCode: 'DE',
    fixed: true,
    global: true,
    counties: null,
    launchYear: 1990,
    types: ['Public']
  },
  {
    date: '2024-11-01',
    localName: 'Allerheiligen',
    name: "All Saints' Day",
    countryCode: 'DE',
    fixed: true,
    global: false,
    counties: ['DE-BW', 'DE-BY'],
    launchYear: null,
    types: ['Public']
  },
  {
    date: '2024-11-01',
    localName: 'Reformationstag (regional)',
    name: 'Reformation Day',
    countryCode: 'DE',
    fixed: true,
    global: false,
    counties: ['DE-SN'],
    launchYear: null,
    types: ['Public']
  }
];

beforeEach(() => {
  installCaches();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('holidays: guards', () => {
  it('405 for POST', async () => {
    const fetch = mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const response = await call(onRequest, urlOf(PATH, { country: 'DE', date: '2024-10-03' }), { method: 'POST' });
    expect(response.status).toBe(405);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('403 without same-site evidence, 200 with Sec-Fetch-Site / Origin', async () => {
    mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const url = urlOf(PATH, { country: 'DE', date: '2024-10-03' });
    expect((await call(onRequest, url, { headers: {} })).status).toBe(403);
    expect((await call(onRequest, url, { headers: { 'Sec-Fetch-Site': 'same-origin' } })).status).toBe(200);
    expect((await call(onRequest, url, { headers: { Origin: 'https://foundyou.test' } })).status).toBe(200);
  });

  it.each([
    ['missing country', { date: '2024-10-03' }],
    ['empty country', { country: '', date: '2024-10-03' }],
    ['3-letter country', { country: 'DEU', date: '2024-10-03' }],
    ['digits in country', { country: 'D1', date: '2024-10-03' }],
    ['missing date', { country: 'DE' }],
    ['date not ISO', { country: 'DE', date: '03.10.2024' }],
    ['month 13', { country: 'DE', date: '2024-13-01' }],
    ['Feb 30', { country: 'DE', date: '2024-02-30' }],
    ['year 1899', { country: 'DE', date: '1899-12-31' }],
    ['year 2101', { country: 'DE', date: '2101-01-01' }]
  ])('400 invalid-params: %s', async (_label, params) => {
    const fetch = mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const { response, body } = await callJson(onRequest, urlOf(PATH, params));
    expect(response.status).toBe(400);
    expect(body).toEqual({ ok: false, error: 'invalid-params' });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('holidays: Nager 200', () => {
  it('maps the matching entries to HolidaysResult', async () => {
    const fetch = mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const { response, body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'de', date: '2024-10-03' })
    );

    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(response.headers.get('X-Cache')).toBe('MISS');
    expect(body).toEqual({
      ok: true,
      data: {
        isHoliday: true,
        holidays: [
          { date: '2024-10-03', localName: 'Tag der Deutschen Einheit', name: 'German Unity Day', global: true }
        ]
      }
    });
    // Country is upper-cased in the upstream URL.
    expect(fetchCall(fetch).url).toBe('https://date.nager.at/api/v3/PublicHolidays/2024/DE');
  });

  it('returns every entry of the day and keeps global:false', async () => {
    mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'DE', date: '2024-11-01' })
    );
    expect(body.data!.isHoliday).toBe(true);
    expect(body.data!.holidays).toHaveLength(2);
    expect(body.data!.holidays.every((h) => h.global === false)).toBe(true);
    expect(body.data!.holidays.map((h) => h.name)).toEqual(["All Saints' Day", 'Reformation Day']);
  });

  it('isHoliday:false with an empty list on an ordinary day', async () => {
    mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const { response, body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'DE', date: '2024-10-04' })
    );
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, data: { isHoliday: false, holidays: [] } });
  });

  it('fills a missing localName/name from the other field', async () => {
    mockFetch(async () =>
      jsonResponse([
        { date: '2024-05-01', name: 'Labour Day', global: true },
        { date: '2024-05-01', localName: 'Mehnat kuni' }
      ])
    );
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'XX', date: '2024-05-01' })
    );
    expect(body.data!.holidays).toEqual([
      { date: '2024-05-01', localName: 'Labour Day', name: 'Labour Day', global: true },
      { date: '2024-05-01', localName: 'Mehnat kuni', name: 'Mehnat kuni', global: false }
    ]);
  });

  it('caches the raw list per country+year: a second date in the same year is a HIT', async () => {
    const fetch = mockFetch(async () => jsonResponse(NAGER_DE_2024));
    const first = await call(onRequest, urlOf(PATH, { country: 'DE', date: '2024-10-03' }));
    const second = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'DE', date: '2024-01-01' })
    );
    expect(first.headers.get('X-Cache')).toBe('MISS');
    expect(second.response.headers.get('X-Cache')).toBe('HIT');
    expect(second.body.data!.holidays[0].localName).toBe('Neujahr');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('a different year or country fetches again', async () => {
    const fetch = mockFetch(async () => jsonResponse(NAGER_DE_2024));
    await call(onRequest, urlOf(PATH, { country: 'DE', date: '2024-10-03' }));
    await call(onRequest, urlOf(PATH, { country: 'DE', date: '2023-10-03' }));
    await call(onRequest, urlOf(PATH, { country: 'AT', date: '2024-10-03' }));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetchCall(fetch, 1).url).toContain('/2023/DE');
    expect(fetchCall(fetch, 2).url).toContain('/2024/AT');
  });
});

describe('holidays: the built-in table', () => {
  /** Nager as it answers for UZ; the table must not wait for it. */
  const nager = () => mockFetch(async () => new Response(null, { status: 204 }));

  it('UZ is answered from the table and Nager is not asked', async () => {
    const fetch = nager();
    const { response, body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'uz', date: '2026-09-01' })
    );
    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      data: {
        isHoliday: true,
        holidays: [{ date: '2026-09-01', localName: 'Mustaqillik kuni', name: 'Independence Day', global: true }]
      }
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('the table answers while Nager is down or refuses the year', async () => {
    // The request used to come first: a 500 or a timeout of a public server failed an answer
    // that never needed it, and a year outside Nager's window (400) was a 502 for UZ too.
    const fetch = mockFetch(async () => jsonResponse({ title: 'SECRET' }, 500));
    const navruz = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2026-03-21' })
    );
    expect(navruz.response.status).toBe(200);
    expect(navruz.body.data!.holidays[0]).toMatchObject({ date: '2026-03-21', name: 'Navruz', global: true });
    const old = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '1950-01-01' })
    );
    expect(old.response.status).toBe(200);
    expect(old.body.data!.holidays[0]).toMatchObject({ date: '1950-01-01', localName: 'Yangi yil' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('UZ ordinary day → isHoliday:false', async () => {
    nager();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2026-09-02' })
    );
    expect(body.data).toEqual({ isHoliday: false, holidays: [] });
  });

  it('the static year follows the requested date', async () => {
    nager();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2031-12-08' })
    );
    expect(body.data!.holidays).toEqual([
      { date: '2031-12-08', localName: 'Konstitutsiya kuni', name: 'Constitution Day', global: true }
    ]);
  });

  it('the static list is cached: the second UZ lookup in the year is a HIT', async () => {
    const fetch = nager();
    await call(onRequest, urlOf(PATH, { country: 'UZ', date: '2026-09-01' }));
    const second = await call(onRequest, urlOf(PATH, { country: 'UZ', date: '2026-01-01' }));
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('holidays: no list is an answer', () => {
  it.each([204, 404])('unknown country on %d → isHoliday:false, 200', async (status) => {
    mockFetch(async () => new Response(status === 204 ? null : '{}', { status }));
    const { response, body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'XX', date: '2026-09-01' })
    );
    expect(response.status).toBe(200);
    expect(body).toEqual({ ok: true, data: { isHoliday: false, holidays: [] } });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('a year Nager does not keep (400) → an empty list, not a 502', async () => {
    // Nager answers the current year ± 50; a scan dated 1970 got «upstream-400» as a 502,
    // which the page retried twice. The body Nager sends with it does not leave.
    const caches = installCaches();
    const fetch = mockFetch(async () =>
      jsonResponse({ status: 400, errors: { year: ["SECRET The specified year '1970' is not supported."] } }, 400)
    );
    const first = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'US', date: '1970-01-01' })
    );
    expect(first.response.status).toBe(200);
    expect(first.body).toEqual({ ok: true, data: { isHoliday: false, holidays: [] } });
    expect(first.text).not.toContain('SECRET');
    expect(fetchCall(fetch).url).toBe('https://date.nager.at/api/v3/PublicHolidays/1970/US');

    // Kept for a day, not for the thirty of a real list: the window moves with the calendar.
    const stored = caches.store.get('https://cache.foundyou.internal/holidays/US/1970');
    expect(stored?.body).toBe('[]');
    expect(new Map(stored?.headers).get('cache-control')).toContain('max-age=86400');
    const second = await call(onRequest, urlOf(PATH, { country: 'US', date: '1970-07-04' }));
    expect(second.headers.get('X-Cache')).toBe('HIT');
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['1900-01-01', '2100-12-31'])('%s is a date: 200 with what there is, never invalid-params', async (date) => {
    mockFetch(async () => jsonResponse({ status: 400 }, 400));
    const { response, body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'DE', date })
    );
    expect(response.status).toBe(200);
    expect(body.data).toEqual({ isHoliday: false, holidays: [] });
  });
});

describe('holidays: upstream failures', () => {
  const url = () => urlOf(PATH, { country: 'DE', date: '2024-10-03' });

  it.each([
    [500, 502, 'upstream-500'],
    [503, 502, 'upstream-503'],
    [429, 429, 'upstream-429']
  ])('upstream %d → %d %s without leaking the body', async (upstreamStatus, clientStatus, code) => {
    mockFetch(async () => jsonResponse({ error: { message: 'SECRET Nager message' } }, upstreamStatus));
    const { response, body, text } = await callJson(onRequest, url());
    expect(response.status).toBe(clientStatus);
    expect(body).toEqual({ ok: false, error: code });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(text).not.toContain('SECRET');
  });

  it('timeout → 504 upstream-timeout', async () => {
    mockFetch(rejectAborted);
    const { response, body } = await callJson(onRequest, url());
    expect(response.status).toBe(504);
    expect(body).toEqual({ ok: false, error: 'upstream-timeout' });
  });

  it('non-JSON or non-array payload → 502 upstream-invalid', async () => {
    mockFetch(async () => new Response('<html>SECRET</html>', { status: 200 }));
    const html = await callJson(onRequest, url());
    expect(html.response.status).toBe(502);
    expect(html.body).toEqual({ ok: false, error: 'upstream-invalid' });
    expect(html.text).not.toContain('SECRET');

    vi.unstubAllGlobals();
    installCaches();
    mockFetch(async () => jsonResponse({ message: 'SECRET object instead of list' }));
    const object = await callJson(onRequest, url());
    expect(object.response.status).toBe(502);
    expect(object.body).toEqual({ ok: false, error: 'upstream-invalid' });
    expect(object.text).not.toContain('SECRET');
  });

  it('errors are not cached', async () => {
    const fetch = mockFetch(async () => jsonResponse({}, 500));
    await call(onRequest, url());
    await call(onRequest, url());
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('holidays: the movable holidays of Uzbekistan', () => {
  /*
   * Nager answers 204 for UZ, and the two Eids are not fixed dates. They are set by the Muslim
   * Board of Uzbekistan, so an announced date is listed verbatim and anything else is computed
   * from the tabular calendar and flagged — the card then says the day may differ.
   */
  const noCoverage = () => mockFetch(async () => new Response(null, { status: 204 }));

  it('an announced date is a fact, with no caveat', async () => {
    noCoverage();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2026-03-20' })
    );
    expect(body.data!.isHoliday).toBe(true);
    expect(body.data!.holidays[0].localName).toBe('Ramazon hayit');
    expect(body.data!.holidays[0].approximate).toBeUndefined();
  });

  it('the other announced date too', async () => {
    noCoverage();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2026-05-27' })
    );
    expect(body.data!.holidays[0].localName).toBe('Qurbon hayit');
    expect(body.data!.holidays[0].approximate).toBeUndefined();
  });

  it('a year with no announcement is computed and says so', async () => {
    // Tabular calendar: 10 Dhu al-Hijjah 1448 lands on 2027-05-17. The flag is what keeps it
    // from being printed as a fact.
    noCoverage();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2027-05-17' })
    );
    expect(body.data!.isHoliday).toBe(true);
    expect(body.data!.holidays[0].localName).toBe('Qurbon hayit');
    expect(body.data!.holidays[0].approximate).toBe(true);
  });

  it('a neighbour’s date is not an announcement: Ramazon hayit 2027 stays computed', async () => {
    // Uzbekistan had announced nothing for 2027 on 2026-12-07. 9 March 2027 is the expected date
    // of the Muslim Board of Kazakhstan, so it is not listed; the table computes 10 March, flagged.
    noCoverage();
    const computed = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2027-03-10' })
    );
    expect(computed.body.data!.isHoliday).toBe(true);
    expect(computed.body.data!.holidays[0].localName).toBe('Ramazon hayit');
    expect(computed.body.data!.holidays[0].approximate).toBe(true);
    const neighbour = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2027-03-09' })
    );
    expect(neighbour.body.data!.isHoliday).toBe(false);
  });

  it('the built-in table is cached under its version; a Nager list keeps its own key', async () => {
    // A change to the table must not wait out a 30-day edge copy, and bumping its version must not
    // throw away the lists Nager answered for every other country.
    const caches = installCaches();
    noCoverage();
    await call(onRequest, urlOf(PATH, { country: 'UZ', date: '2027-03-10' }));
    mockFetch(async () => jsonResponse(NAGER_DE_2024));
    await call(onRequest, urlOf(PATH, { country: 'DE', date: '2024-10-03' }));
    expect([...caches.store.keys()].sort()).toEqual([
      'https://cache.foundyou.internal/holidays-table-v3/UZ/2027',
      'https://cache.foundyou.internal/holidays/DE/2024'
    ]);
  });

  it('an ordinary day is still not a holiday', async () => {
    noCoverage();
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'UZ', date: '2026-03-25' })
    );
    expect(body.data!.isHoliday).toBe(false);
  });

  it('no movable holidays are invented for another country', async () => {
    mockFetch(async () => new Response(null, { status: 404 }));
    const { body } = await callJson<ApiResponse<HolidaysResult>>(
      onRequest,
      urlOf(PATH, { country: 'KZ', date: '2026-03-20' })
    );
    expect(body.data!.isHoliday).toBe(false);
  });
});
