import { describe, expect, it } from 'vitest';
import { exportSize, fitPixels } from '../exportSize';

const IPHONE = 16_000_000;

describe('fitPixels', () => {
  it('a picture within the limit keeps its size', () => {
    expect(fitPixels(3024, 4032, IPHONE)).toEqual({ width: 3024, height: 4032 });
  });

  it('a larger one keeps its proportions and never exceeds the limit', () => {
    for (const [width, height] of [
      [4284, 5712],
      [6048, 8064],
      [8064, 6048],
      [16000, 1001]
    ]) {
      const fit = fitPixels(width, height, IPHONE);
      expect(fit.width * fit.height).toBeLessThanOrEqual(IPHONE);
      expect(fit.width * fit.height).toBeGreaterThan(IPHONE * 0.99);
      expect(fit.width / fit.height).toBeCloseTo(width / height, 1);
    }
  });

  it('never answers a side of 0', () => {
    expect(fitPixels(100_000_000, 1, IPHONE).height).toBe(1);
  });
});

describe('exportSize', () => {
  const base = { downscaleMax: 0, maxPixels: IPHONE };

  it('a photo within the limit leaves at its own size', () => {
    expect(exportSize({ ...base, width: 3024, height: 4032 })).toEqual({ exportScale: 1, platformCapped: false });
  });

  it('a photo above the limit is scaled down and says so', () => {
    const { exportScale, platformCapped } = exportSize({ ...base, width: 6048, height: 8064 });
    expect(exportScale).toBeCloseTo(Math.sqrt(IPHONE / (6048 * 8064)), 6);
    expect(platformCapped).toBe(true);
  });

  it('a HEIC the device already scaled down while opening says so too', () => {
    const opened = fitPixels(6048, 8064, IPHONE);
    expect(exportSize({ ...base, ...opened, originalWidth: 6048 })).toEqual({ exportScale: 1, platformCapped: true });
    expect(exportSize({ ...base, width: 3024, height: 4032, originalWidth: 3024 }).platformCapped).toBe(false);
  });

  it('the reader’s own smaller size is not the device’s limit', () => {
    const opened = fitPixels(6048, 8064, IPHONE);
    const small = exportSize({ ...opened, originalWidth: 6048, downscaleMax: 1920, maxPixels: IPHONE });
    expect(small.platformCapped).toBe(false);
    expect(Math.round(opened.height * small.exportScale)).toBe(1920);
  });
});
