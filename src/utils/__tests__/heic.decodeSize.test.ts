// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeHeicToJpegForPreview } from '../heic';

const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 27_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1';
const DESKTOP_UA = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/150.0.0.0 Safari/537.36';

/** Decodes a HEIC of the given size and answers the size of the canvas the JPEG was written from. */
async function decodedSize(width: number, height: number, userAgent: string) {
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: 0 });
  vi.stubGlobal('createImageBitmap', async () => ({ width, height, close: () => {} }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as never);
  let written = { width: 0, height: 0 };
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, done) {
    written = { width: this.width, height: this.height };
    done(new Blob([new Uint8Array([0xff, 0xd8])], { type: 'image/jpeg' }));
  });
  const result = await decodeHeicToJpegForPreview(new File([new Uint8Array(4)], 'IMG_1.HEIC', { type: 'image/heic' }));
  return { written, original: { width: result.width, height: result.height } };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('decodeHeicToJpegForPreview', () => {
  it('a 12 MP photo keeps every pixel, on an iPhone and on a desktop', async () => {
    for (const userAgent of [IPHONE_UA, DESKTOP_UA]) {
      const { written } = await decodedSize(3024, 4032, userAgent);
      expect(written).toEqual({ width: 3024, height: 4032 });
    }
  });

  it('a 24 MP photo is scaled to what the canvas of an iPhone holds and kept whole on a desktop', async () => {
    const phone = await decodedSize(4284, 5712, IPHONE_UA);
    expect(phone.written.width * phone.written.height).toBeLessThanOrEqual(16_000_000);
    expect(phone.written.width * phone.written.height).toBeGreaterThan(15_900_000);
    expect(phone.original).toEqual({ width: 4284, height: 5712 });
    const desktop = await decodedSize(4284, 5712, DESKTOP_UA);
    expect(desktop.written).toEqual({ width: 4284, height: 5712 });
  });
});
