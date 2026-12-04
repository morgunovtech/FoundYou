import { describe, expect, it, vi } from 'vitest';
import { canShareFiles, shareFile, shareFiles } from '../share';

const file = new File([new Uint8Array([1, 2, 3])], 'photo.jpg', { type: 'image/jpeg' });
const nav = (overrides: Partial<Navigator>): Navigator => ({ ...overrides }) as Navigator;

describe('canShareFiles', () => {
  it('is false without the API or when files are not shareable', () => {
    expect(canShareFiles(undefined)).toBe(false);
    expect(canShareFiles(nav({}))).toBe(false);
    expect(canShareFiles(nav({ share: vi.fn() }))).toBe(false);
    expect(canShareFiles(nav({ share: vi.fn(), canShare: () => false }))).toBe(false);
    expect(
      canShareFiles(
        nav({
          share: vi.fn(),
          canShare: () => {
            throw new TypeError('bad data');
          }
        })
      )
    ).toBe(false);
  });

  it('is true when the browser accepts a file payload', () => {
    expect(canShareFiles(nav({ share: vi.fn(), canShare: () => true }))).toBe(true);
  });
});

describe('shareFile', () => {
  it('reports success and passes the file', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await shareFile(file, 'title', nav({ share, canShare: () => true }))).toBe('shared');
    expect(share).toHaveBeenCalledWith({ files: [file], title: 'title' });
  });

  it('maps the browser errors to outcomes the UI can act on', async () => {
    const failing = (name: string) =>
      nav({ share: vi.fn().mockRejectedValue(Object.assign(new Error(name), { name })), canShare: () => true });
    expect(await shareFile(file, undefined, failing('AbortError'))).toBe('cancelled');
    expect(await shareFile(file, undefined, failing('NotAllowedError'))).toBe('needs-gesture');
    expect(await shareFile(file, undefined, failing('InvalidStateError'))).toBe('needs-gesture');
    expect(await shareFile(file, undefined, failing('TypeError'))).toBe('failed');
  });

  it('is unsupported without the API or for a payload the browser refuses', async () => {
    expect(await shareFile(file, undefined, undefined)).toBe('unsupported');
    expect(await shareFile(file, undefined, nav({ share: vi.fn(), canShare: () => false }))).toBe('unsupported');
  });
});

describe('shareFiles', () => {
  const second = new File([new Uint8Array([4, 5, 6])], 'photo-2.jpg', { type: 'image/jpeg' });

  it('hands every file over in one call', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    expect(await shareFiles([file, second], 'title', nav({ share, canShare: () => true }))).toBe('shared');
    expect(share).toHaveBeenCalledTimes(1);
    expect(share).toHaveBeenCalledWith({ files: [file, second], title: 'title' });
  });

  it('asks the browser about this very set: one file may pass where several do not', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const canShare = vi.fn((data?: ShareData) => (data?.files?.length ?? 0) <= 1);
    expect(await shareFiles([file, second], undefined, nav({ share, canShare }))).toBe('unsupported');
    expect(share).not.toHaveBeenCalled();
    expect(canShare).toHaveBeenLastCalledWith({ files: [file, second] });
  });

  it('is unsupported for an empty list and keeps the error outcomes of one file', async () => {
    const share = vi.fn().mockRejectedValue(Object.assign(new Error('abort'), { name: 'AbortError' }));
    expect(await shareFiles([], undefined, nav({ share, canShare: () => true }))).toBe('unsupported');
    expect(await shareFiles([file, second], undefined, nav({ share, canShare: () => true }))).toBe('cancelled');
  });
});
