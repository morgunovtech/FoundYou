import { describe, expect, it } from 'vitest';
import { unreadBlurTargets, hideTargetList, uncapitalizeWord } from '../hideTargets';
import { pickBodySerial } from '../photoFacts';

describe('pickBodySerial', () => {
  it('reads the body number under any of its tag names, in either case of the first letter', () => {
    expect(pickBodySerial({ BodySerialNumber: '043021001234' })).toBe('043021001234');
    expect(pickBodySerial({ SerialNumber: ' 5501 ' })).toBe('5501');
    expect(pickBodySerial({ serialNumber: 77012 })).toBe('77012');
    expect(pickBodySerial({}, { InternalSerialNumber: 'XK-9' })).toBe('XK-9');
  });

  it('takes the first record that has one', () => {
    expect(pickBodySerial({ SerialNumber: 'exif' }, { SerialNumber: 'xmp' })).toBe('exif');
    expect(pickBodySerial(undefined, { SerialNumber: 'xmp' })).toBe('xmp');
  });

  it('a lens number or a per-shot id is not the camera: they repeat across bodies or never repeat', () => {
    expect(pickBodySerial({ LensSerialNumber: '9001', ImageUniqueID: 'abc123' })).toBeNull();
    expect(pickBodySerial({ SerialNumber: '   ' })).toBeNull();
    expect(pickBodySerial({ SerialNumber: Number.NaN })).toBeNull();
    expect(pickBodySerial()).toBeNull();
  });
});

describe('unreadBlurTargets', () => {
  const read = {
    blurFaces: false,
    blurText: false,
    blurPlates: false,
    blurQr: false,
    blurDocuments: false,
    detectionFailed: false,
    detectionUnavailable: false,
    ocrFailed: false,
    qrFailed: false,
    plateCount: 0
  };

  it('names nothing when every pass answered, whatever is switched on', () => {
    expect(
      unreadBlurTargets({
        ...read,
        blurFaces: true,
        blurText: true,
        blurPlates: true,
        blurQr: true,
        blurDocuments: true
      })
    ).toEqual([]);
  });

  it('names nothing for a failed pass whose blur is off', () => {
    expect(unreadBlurTargets({ ...read, ocrFailed: true, detectionFailed: true, qrFailed: true })).toEqual([]);
  });

  it('a failed text pass leaves text, plates and documents unread', () => {
    expect(
      unreadBlurTargets({
        ...read,
        blurText: true,
        blurPlates: true,
        blurDocuments: true,
        blurQr: true,
        ocrFailed: true
      })
    ).toEqual(['text', 'plates', 'documents']);
  });

  it('a failed detection leaves faces unread, and plates only when the text pass found none', () => {
    expect(unreadBlurTargets({ ...read, blurFaces: true, blurPlates: true, detectionFailed: true })).toEqual([
      'faces',
      'plates'
    ]);
    expect(
      unreadBlurTargets({ ...read, blurFaces: true, blurPlates: true, detectionFailed: true, plateCount: 1 })
    ).toEqual(['faces']);
    expect(unreadBlurTargets({ ...read, blurFaces: true, detectionUnavailable: true })).toEqual(['faces']);
  });

  it('a failed code pass leaves the codes unread', () => {
    expect(unreadBlurTargets({ ...read, blurQr: true, qrFailed: true })).toEqual(['qr']);
  });
});

describe('hideTargetList', () => {
  it('lowercases a word and keeps an acronym', () => {
    expect(uncapitalizeWord('Лица')).toBe('лица');
    expect(uncapitalizeWord('QR-коды')).toBe('QR-коды');
    const labels: Record<string, string> = { hideFacesLabel: 'Лица', hideQrLabel: 'QR-коды' };
    expect(hideTargetList(['faces', 'qr'], (key) => labels[key] ?? key)).toBe('лица, QR-коды');
  });
});
