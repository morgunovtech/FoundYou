import { describe, expect, it } from 'vitest';
import {
  EMPTY_FACTS,
  MAX_BATCH_FILES,
  deviceLabel,
  distanceMetres,
  hasCommon,
  isHandoverReady,
  pickBatch,
  roundPlace,
  splitHandover,
  stripFacts,
  summariseBatch,
  type PhotoFacts
} from '../batchCommon';

const facts = (patch: Partial<PhotoFacts>): PhotoFacts => ({ ...EMPTY_FACTS, ...patch });
const file = (name: string, type = 'image/jpeg') => new File(['x'], name, { type });
const isImage = (f: File) => f.type.startsWith('image/');

describe('pickBatch', () => {
  it('takes the first five images and counts the rest', () => {
    const files = Array.from({ length: 7 }, (_, i) => file(`p${i + 1}.jpg`));
    const pick = pickBatch(files, isImage);
    expect(MAX_BATCH_FILES).toBe(5);
    expect(pick.taken.map((f) => f.name)).toEqual(['p1.jpg', 'p2.jpg', 'p3.jpg', 'p4.jpg', 'p5.jpg']);
    expect(pick.overLimit).toBe(2);
    expect(pick.notImages).toBe(0);
  });

  it('leaves non-images out before the limit is counted', () => {
    const files = [
      file('notes.txt', 'text/plain'),
      ...Array.from({ length: 5 }, (_, i) => file(`p${i + 1}.jpg`)),
      file('doc.pdf', 'application/pdf')
    ];
    const pick = pickBatch(files, isImage);
    expect(pick.taken).toHaveLength(5);
    expect(pick.overLimit).toBe(0);
    expect(pick.notImages).toBe(2);
  });

  it('a single file is a batch of one, nothing skipped', () => {
    const pick = pickBatch([file('one.jpg')], isImage);
    expect(pick).toEqual({ taken: [expect.any(File)], overLimit: 0, notImages: 0 });
  });

  it('nothing but non-images takes nothing', () => {
    const pick = pickBatch([file('a.txt', 'text/plain')], isImage);
    expect(pick.taken).toEqual([]);
    expect(pick.notImages).toBe(1);
  });
});

describe('deviceLabel', () => {
  it('joins maker and model, and does not repeat a maker the model already opens with', () => {
    expect(deviceLabel({ make: 'Apple', model: 'iPhone 15 Pro' })).toBe('Apple iPhone 15 Pro');
    expect(deviceLabel({ make: 'Canon', model: 'Canon EOS R6' })).toBe('Canon EOS R6');
    expect(deviceLabel({ make: null, model: 'Pixel 8' })).toBe('Pixel 8');
    expect(deviceLabel({ make: 'samsung', model: null })).toBe('samsung');
    expect(deviceLabel({ make: ' ', model: '' })).toBeNull();
  });
});

describe('stripFacts', () => {
  it('shows two facts at most: coordinates first, then the device', () => {
    const out = stripFacts(
      facts({ gps: { lat: 41.3, lon: 69.2 }, make: 'Apple', model: 'iPhone 15', shotLocal: '2026-05-01T10:00:00' })
    );
    expect(out).toEqual([{ kind: 'gps' }, { kind: 'device', label: 'Apple iPhone 15' }]);
  });

  it('falls through to the date when there are no coordinates', () => {
    expect(stripFacts(facts({ model: 'Pixel 8', shotLocal: '2026-05-01T10:00:00' }))).toEqual([
      { kind: 'device', label: 'Pixel 8' },
      { kind: 'date', local: '2026-05-01T10:00:00' }
    ]);
  });

  it('is empty for a file that carries none of them', () => {
    expect(stripFacts(EMPTY_FACTS)).toEqual([]);
  });
});

describe('roundPlace and distanceMetres', () => {
  it('rounds to four decimals, as the place requests do', () => {
    expect(roundPlace(41.311151)).toBe(41.3112);
    expect(roundPlace(-0.00004)).toBe(-0);
  });

  it('measures a degree of latitude as about 111 km', () => {
    const metres = distanceMetres({ lat: 0, lon: 0 }, { lat: 1, lon: 0 });
    expect(metres).toBeGreaterThan(111_000);
    expect(metres).toBeLessThan(111_400);
    expect(distanceMetres({ lat: 41.3, lon: 69.2 }, { lat: 41.3, lon: 69.2 })).toBe(0);
  });
});

describe('summariseBatch', () => {
  it('names a device and a serial only when two or more photos carry them', () => {
    const common = summariseBatch([
      facts({ make: 'Canon', model: 'Canon EOS R6', serial: '0123' }),
      facts({ make: 'Apple', model: 'iPhone 15' }),
      facts({ make: 'CANON', model: 'canon eos r6', serial: '0123' }),
      facts({ model: 'Pixel 8', serial: '777' })
    ]);
    expect(common.total).toBe(4);
    expect(common.devices).toEqual([{ label: 'Canon EOS R6', photos: [1, 3] }]);
    expect(common.serials).toEqual([{ serial: '0123', photos: [1, 3] }]);
  });

  it('counts distinct places after rounding and measures the widest gap', () => {
    const common = summariseBatch([
      facts({ gps: { lat: 41.311161, lon: 69.279737 } }),
      facts({ gps: { lat: 41.311172, lon: 69.279741 } }),
      facts({}),
      facts({ gps: { lat: 41.3264, lon: 69.2285 } })
    ]);
    expect(common.places?.photos).toEqual([1, 2, 4]);
    expect(common.places?.distinct).toHaveLength(2);
    expect(common.places?.distinct[0]).toEqual({ lat: 41.3112, lon: 69.2797, photos: [1, 2] });
    expect(common.places?.maxDistanceM).toBeGreaterThan(4000);
    expect(common.places?.maxDistanceM).toBeLessThan(5000);
  });

  it('one place has no distance; no coordinates means no place line at all', () => {
    expect(summariseBatch([facts({ gps: { lat: 1, lon: 2 } }), facts({})]).places).toEqual({
      photos: [1],
      distinct: [{ lat: 1, lon: 2, photos: [1] }],
      maxDistanceM: null
    });
    expect(summariseBatch([facts({}), facts({})]).places).toBeNull();
  });

  it('compares true moments when every dated photo carries an offset', () => {
    const common = summariseBatch([
      facts({ shotLocal: '2026-05-01T12:00:00', utcOffset: '+05:00' }),
      facts({ shotLocal: '2026-05-01T09:30:00', utcOffset: '+02:00' }),
      facts({})
    ]);
    // 12:00 +05:00 is 07:00 UTC; 09:30 +02:00 is 07:30 UTC.
    expect(common.span).toEqual({
      first: { photo: 1, local: '2026-05-01T12:00:00' },
      last: { photo: 2, local: '2026-05-01T09:30:00' },
      seconds: 1800,
      clock: 'instant'
    });
  });

  it('compares camera clocks digit for digit when an offset is missing', () => {
    const common = summariseBatch([
      facts({ shotLocal: '2026-05-03T08:00:00', utcOffset: '+05:00' }),
      facts({ shotLocal: '2026-05-01T08:00:00' })
    ]);
    expect(common.span?.clock).toBe('camera');
    expect(common.span?.first.photo).toBe(2);
    expect(common.span?.last.photo).toBe(1);
    expect(common.span?.seconds).toBe(2 * 24 * 3600);
  });

  it('needs two dated photos for a span; an unread photo is a photo without tags', () => {
    const common = summariseBatch([facts({ shotLocal: '2026-05-01T08:00:00' }), null]);
    expect(common.span).toBeNull();
    expect(common.total).toBe(2);
    expect(hasCommon(common)).toBe(false);
  });

  it('hasCommon is true as soon as one line can be shown', () => {
    expect(hasCommon(summariseBatch([facts({ gps: { lat: 1, lon: 2 } }), facts({})]))).toBe(true);
    expect(hasCommon(summariseBatch([facts({ model: 'A' }), facts({ model: 'B' })]))).toBe(false);
  });

  describe('what the two batch buttons hand over', () => {
    const copy = new File([new Uint8Array([1])], 'clean.jpg');

    it('a copy that was made and whose blurs were all read is handed over', () => {
      expect(isHandoverReady({ file: copy, unread: [] })).toBe(true);
    });

    it('a copy over a reading that failed waits for its own button; a copy that was not made is not counted', () => {
      expect(isHandoverReady({ file: copy, unread: ['text'] })).toBe(false);
      expect(isHandoverReady({ file: null, unread: [] })).toBe(false);
      const other = new File([new Uint8Array([2])], 'other.jpg');
      expect(
        splitHandover([
          { file: copy, unread: [] },
          { file: other, unread: ['faces', 'text'] },
          { file: null, unread: [] }
        ])
      ).toEqual({ files: [copy], held: 1 });
    });

    it('a batch with every copy held back hands nothing over and says how many wait', () => {
      expect(splitHandover([{ file: copy, unread: ['qr'] }])).toEqual({ files: [], held: 1 });
      expect(splitHandover([])).toEqual({ files: [], held: 0 });
    });
  });
});
