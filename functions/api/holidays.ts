import { DAY, cacheControl, cacheKey, defineHandler, fetchUpstream, json, withCache } from './_geo';

const RAW_TTL = 30 * DAY; // Nager list per country+year
const MISS_TTL = DAY; // country or year Nager has no list for → empty list, asked again in a day
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export const onRequest = defineHandler(async ({ url, context }) => {
  const countryRaw = (url.searchParams.get('country') ?? '').trim();
  const date = (url.searchParams.get('date') ?? '').trim();
  const year = parseYear(date);
  if (!/^[A-Za-z]{2}$/.test(countryRaw) || year === null) {
    return json({ ok: false, error: 'invalid-params' }, 400);
  }
  const country = countryRaw.toUpperCase();

  // A country with a built-in table is cached under the table's version, which changes whenever the
  // table does, so a list cached for 30 days under the old one is not served; Nager's lists for the
  // other countries keep their key and their edge copies. v2 (2026-12-07): Ramazon hayit 2027 is no
  // longer listed as announced on 9 March — a v1 list would keep it as a fact. v3 (2026-12-15): the
  // Uzbek names write o‘ with the family's apostrophe (U+2018), not U+02BB — a v2 list would keep the old one.
  const name = STATIC_HOLIDAYS[country] ? 'holidays-table-v3' : 'holidays';
  const raw = await withCache(context, cacheKey(name, country, year), RAW_TTL, () => produce(country, year));
  if (!raw.ok) return raw;
  const cache = raw.headers.get('X-Cache') ?? 'MISS';

  let entries: unknown;
  try {
    entries = await raw.json();
  } catch {
    return json({ ok: false, error: 'upstream-invalid' }, 502);
  }

  const holidays = (Array.isArray(entries) ? entries : [])
    .filter((entry: any) => entry?.date === date)
    .map((entry: any) => ({
      date: String(entry.date),
      localName: String(entry.localName ?? entry.name ?? ''),
      name: String(entry.name ?? entry.localName ?? ''),
      global: entry.global === true,
      // Present only when true: an ordinary fixed holiday carries no flag, so the payload and
      // the endpoint's tests stay about what is actually being said.
      ...(entry.approximate === true ? { approximate: true } : {})
    }));

  // The per-day answer is built after the cache, so it is the browser's copy and carries no TTL:
  // only the raw per-year list is cached, at the edge. A country and a date say less than a
  // coordinate, but they are still the reader's photograph, and `/api/*` is never kept on disk.
  return json({ ok: true, data: { isHoliday: holidays.length > 0, holidays } }, 200, { 'X-Cache': cache });
});

/**
 * A calendar date in YYYY-MM-DD; returns its year. 1900–2100 is the range of a date a photo can
 * plausibly carry, not the range of the lists: the built-in table answers any year in it, and
 * what Nager has is Nager's to say (`produce`) — it used to be called «a range Nager can answer
 * for», and every year outside Nager's own window came back as a 502.
 */
function parseYear(date: string): number | null {
  const match = DATE_RE.exec(date);
  if (!match) return null;
  const [year, month, day] = match.slice(1).map(Number);
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  return year;
}

/**
 * Fixed-date public holidays for countries Nager.Date does not cover.
 * Uzbekistan is the product's home market and Nager answers 204 for UZ, so the
 * state holidays are kept here (month-day → names). The two movable religious
 * holidays follow the lunar calendar and are handled by `movableList` below.
 */
const STATIC_HOLIDAYS: Record<string, Array<{ md: string; localName: string; name: string }>> = {
  UZ: [
    { md: '01-01', localName: 'Yangi yil', name: "New Year's Day" },
    { md: '03-08', localName: 'Xotin-qizlar kuni', name: "International Women's Day" },
    { md: '03-21', localName: 'Navro‘z bayrami', name: 'Navruz' },
    { md: '05-09', localName: 'Xotira va qadrlash kuni', name: 'Day of Memory and Honour' },
    { md: '09-01', localName: 'Mustaqillik kuni', name: 'Independence Day' },
    { md: '10-01', localName: 'O‘qituvchi va murabbiylar kuni', name: "Teachers' Day" },
    { md: '12-08', localName: 'Konstitutsiya kuni', name: 'Constitution Day' }
  ]
};

/**
 * Ramazon hayit and Qurbon hayit, the two movable holidays of Uzbekistan.
 *
 * They follow the lunar calendar, and the calendar alone does not decide them: the exact day is
 * announced by the Muslim Board of Uzbekistan and set by a presidential decree days before the
 * holiday, and a public holiday exists because it was announced, not because a formula produced
 * it. So announced dates are listed here verbatim and anything else is computed from the tabular
 * (Kuwaiti) Islamic calendar and marked `approximate`, which the card then says out loud. Measured
 * against the announcements: the table reproduces 2026 exactly (Ramazon 20 March, Qurbon 27 May);
 * a day off either way is the error to expect, and why a computed date is never presented as a fact.
 *
 * A date goes in only once Uzbekistan has announced it; a neighbour's calendar is not an
 * announcement. Checked on 2026-12-07: nothing announced for 2027. The 9 March 2027 once listed
 * here is the expected Oraza ait of the Muslim Board of Kazakhstan (azattyq-ruhy.kz, 2026-10-19);
 * the table computes 10 March, flagged.
 *
 * Sources for the announced entries: kun.uz, «Официально: Рамазан хайит будет отмечаться 20 марта»
 * (2026-03-18); president.uz, «О праздновании священного Курбан хайита», presidential decree of
 * 2026-05-20 (https://president.uz/ru/lists/view/9233).
 */
const ANNOUNCED_UZ: Record<string, string> = {
  // <year>-<eid>: the announced Gregorian date.
  '2026-fitr': '2026-03-20',
  '2026-adha': '2026-05-27'
};

const MOVABLE_UZ = {
  fitr: { month: 10, day: 1, localName: 'Ramazon hayit', name: 'Eid al-Fitr' },
  adha: { month: 12, day: 10, localName: 'Qurbon hayit', name: 'Eid al-Adha' }
} as const;

/** Tabular (Kuwaiti) Islamic calendar → Julian day number. */
function hijriToJdn(year: number, month: number, day: number): number {
  return Math.floor((11 * year + 3) / 30) + 354 * year + 30 * month - Math.floor((month - 1) / 2) + day + 1948440 - 385;
}

function jdnToIsoDate(jdn: number): string {
  return new Date((jdn - 2440588) * 86_400_000).toISOString().slice(0, 10);
}

/** The two movable holidays that fall inside the given Gregorian year, announced or computed. */
function movableList(
  country: string,
  year: number
): Array<{ date: string; localName: string; name: string; approximate?: boolean }> {
  if (country !== 'UZ') return [];
  const out: Array<{ date: string; localName: string; name: string; approximate?: boolean }> = [];
  for (const [id, holiday] of Object.entries(MOVABLE_UZ)) {
    const announced = ANNOUNCED_UZ[`${year}-${id}`];
    if (announced) {
      out.push({ date: announced, localName: holiday.localName, name: holiday.name });
      continue;
    }
    // A Gregorian year overlaps two Hijri years; take whichever occurrence lands inside it.
    for (const hijriYear of hijriYearsFor(year)) {
      const date = jdnToIsoDate(hijriToJdn(hijriYear, holiday.month, holiday.day));
      if (date.startsWith(String(year))) {
        out.push({ date, localName: holiday.localName, name: holiday.name, approximate: true });
      }
    }
  }
  return out;
}

/** The Hijri years that can overlap a Gregorian one, from the ~33-year ratio between them. */
function hijriYearsFor(gregorianYear: number): number[] {
  const base = Math.floor((gregorianYear - 622) * (33 / 32));
  return [base - 1, base, base + 1];
}

function staticList(country: string, year: number): string {
  const entries = STATIC_HOLIDAYS[country] ?? [];
  return JSON.stringify([
    ...entries.map((entry) => ({
      date: `${year}-${entry.md}`,
      localName: entry.localName,
      name: entry.name,
      global: true
    })),
    ...movableList(country, year).map((entry) => ({ ...entry, global: true }))
  ]);
}

async function produce(country: string, year: number): Promise<Response> {
  // A country with a table of its own is answered from the table and Nager is not asked: the
  // table is what was shown in any case (Nager has no list for UZ), and the request that came
  // first made the answer wait for a public server and fail with it.
  if (STATIC_HOLIDAYS[country]) return rawList(staticList(country, year), RAW_TTL);

  const upstream = await fetchUpstream(`https://date.nager.at/api/v3/PublicHolidays/${year}/${country}`);

  if (!upstream.ok) {
    // No list is an answer, not a failure of the upstream: 404 is a country Nager does not know,
    // 400 a year it does not keep («The specified year '1970' is not supported» — it answers
    // the current year ± 50: 1976–2076 when measured on 2026-12-19, so the window moves and is
    // not repeated here). Both are an empty list for a day; 400 used to leave as a 502, which
    // the page retried twice for every photo dated outside the window.
    if (upstream.status === 404 || upstream.status === 400) return rawList('[]', MISS_TTL);
    return upstream.error;
  }
  // 204 = a country Nager knows and has no list for: the same answer.
  if (upstream.status === 204) return rawList('[]', MISS_TTL);

  const text = upstream.text;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json({ ok: false, error: 'upstream-invalid' }, 502);
  }
  if (!Array.isArray(parsed)) return json({ ok: false, error: 'upstream-invalid' }, 502);
  return rawList(text, RAW_TTL);
}

function rawList(body: string, ttl: number): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl(true, ttl)
    }
  });
}
