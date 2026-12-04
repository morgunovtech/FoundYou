import { describe, expect, it } from 'vitest';
import { findPlateCandidates, joinPlatePieces, looksLikePlate, normalizePlateText } from '../plates';
import type { BoundingBox } from '../../types/detection';
import type { OCRRegion, OCRResult } from '../../hooks/useOCR';

const region = (text: string, box: Partial<OCRRegion> = {}): OCRRegion => ({
  text,
  x: 100,
  y: 100,
  width: 160,
  height: 40,
  confidence: 80,
  ...box
});
const ocr = (...regions: OCRRegion[]): OCRResult => ({ fullText: regions.map((r) => r.text).join(' '), regions });
const car = (box: Partial<BoundingBox> = {}): BoundingBox => ({
  x: 0,
  y: 0,
  width: 400,
  height: 300,
  score: 0.8,
  label: 'car',
  ...box
});
const image = { width: 1000, height: 800 };

describe('normalizePlateText', () => {
  it('maps Cyrillic look-alikes to Latin and drops separators', () => {
    expect(normalizePlateText('а 123 вс 77')).toBe('A123BC77');
    expect(normalizePlateText('01 A 123 BC')).toBe('01A123BC');
    expect(normalizePlateText('b-mw 1234')).toBe('BMW1234');
  });
});

describe('looksLikePlate', () => {
  it('accepts Russian, Uzbek, UK and German patterns', () => {
    for (const text of ['А123ВС77', '01A123BC', '01 123 ABC', 'AB12 CDE', 'B-MW 1234', 'KA 01 AB 1234'.slice(0, 11)]) {
      expect(looksLikePlate(text), text).toBe(true);
    }
  });

  it('rejects words, numbers, dates, prices and phone numbers', () => {
    for (const text of ['FOUND YOU', '12.06.2026', '1 003', '+998901234567', '24/7', '199 руб', 'abcd1', 'A1']) {
      expect(looksLikePlate(text), text).toBe(false);
    }
  });
});

describe('findPlateCandidates', () => {
  it('returns nothing without OCR', () => {
    expect(findPlateCandidates(null, [car()], image)).toEqual([]);
    expect(findPlateCandidates(ocr(), [car()], image)).toEqual([]);
  });

  it('flags a plate-shaped token that reads like a plate, even without a vehicle box', () => {
    const [plate] = findPlateCandidates(ocr(region('А123ВС77')), [], image);
    expect(plate).toMatchObject({ text: 'A123BC77', source: 'pattern', x: 100, width: 160 });
  });

  it('ignores plate-like text in a tall box (a poster, not a plate)', () => {
    expect(findPlateCandidates(ocr(region('А123ВС77', { width: 60, height: 60 })), [], image)).toEqual([]);
    expect(findPlateCandidates(ocr(region('А123ВС77', { width: 800, height: 200 })), [], image)).toEqual([]);
  });

  it('on a vehicle any short alphanumeric token counts: Tesseract misreads plates', () => {
    const misread = region('0IA1', { x: 150, y: 220, width: 100, height: 30 });
    const [plate] = findPlateCandidates(ocr(misread), [car()], image);
    expect(plate).toMatchObject({ source: 'vehicle', text: '0IA1' });
  });

  it('does not treat a roof sign or a word on the car as a plate', () => {
    const roofSign = region('0IA1', { x: 150, y: 10, width: 100, height: 30 }); // upper 30 % of the box: not where plates live
    const word = region('TOYOTA', { x: 150, y: 220, width: 100, height: 30 });
    expect(findPlateCandidates(ocr(roofSign, word), [car()], image)).toEqual([]);
  });

  it('needs a confident vehicle: a 0.2 "car" is scenery', () => {
    const token = region('0IA1', { x: 150, y: 220, width: 100, height: 30 });
    expect(findPlateCandidates(ocr(token), [car({ score: 0.2 })], image)).toEqual([]);
  });

  it('marks both signals when pattern and vehicle agree', () => {
    const [plate] = findPlateCandidates(
      ocr(region('01A123BC', { x: 150, y: 220, width: 120, height: 30 })),
      [car()],
      image
    );
    expect(plate.source).toBe('both');
  });
});

describe('joinPlatePieces', () => {
  const piece = (text: string, x: number, width: number, box: Partial<OCRRegion> = {}) =>
    region(text, { x, width, y: 400, height: 40, confidence: 94, ...box });

  it('puts a plate read in pieces back together', () => {
    const [plate] = joinPlatePieces([piece('BC', 300, 50), piece('01', 100, 50), piece('A123', 170, 110)]);
    expect(plate).toEqual({ text: '01A123BC', x: 100, y: 400, width: 250, height: 40, confidence: 94 });
  });

  it('reports the least sure piece as the confidence', () => {
    const [plate] = joinPlatePieces([piece('01', 100, 50), piece('A123', 170, 110, { confidence: 71 })]);
    expect(plate.confidence).toBe(71);
  });

  it('never takes pieces out of a sentence', () => {
    // «дом 12 А корпус 3» — «12» and «А» stand in a row with words at both ends.
    const sentence = [
      piece('дом', 100, 80),
      piece('12', 190, 40),
      piece('А', 240, 30),
      piece('корпус', 280, 120),
      piece('3', 410, 20)
    ];
    expect(joinPlatePieces(sentence)).toEqual([]);
  });

  it('needs the pieces in one row, of one height and close to each other', () => {
    expect(joinPlatePieces([piece('01', 100, 50), piece('A123', 170, 110, { y: 470 })])).toEqual([]);
    expect(joinPlatePieces([piece('01', 100, 50), piece('A123', 170, 110, { height: 90 })])).toEqual([]);
    expect(joinPlatePieces([piece('01', 100, 50), piece('A123', 400, 110)])).toEqual([]);
  });

  it('does not make a plate of digits alone, of lowercase or of long words', () => {
    expect(joinPlatePieces([piece('4510', 100, 80), piece('1234', 190, 80)])).toEqual([]);
    expect(joinPlatePieces([piece('ab', 100, 50), piece('1234', 170, 80)])).toEqual([]);
    expect(joinPlatePieces([piece('МОСКВА', 100, 140), piece('2026', 250, 80)])).toEqual([]);
  });
});

describe('findPlateCandidates — a plate in pieces', () => {
  it('offers the joined plate with the box of all its pieces', () => {
    const pieces = ocr(
      region('01', { x: 100, width: 50, y: 400, height: 40 }),
      region('A123', { x: 170, width: 110, y: 400, height: 40 }),
      region('BC', { x: 300, width: 50, y: 400, height: 40 })
    );
    expect(findPlateCandidates(pieces, [], image)).toEqual([
      { x: 100, y: 400, width: 250, height: 40, text: '01A123BC', confidence: 80, source: 'pattern' }
    ]);
  });
});

describe('findPlateCandidates — a screenshot', () => {
  it('does not call a booking code a plate', () => {
    expect(findPlateCandidates(ocr(region('QX7M4P')), [], image, { screenLike: true })).toEqual([]);
    expect(findPlateCandidates(ocr(region('QX7M4P')), [], image)).toHaveLength(1);
  });

  it('still finds a token with the layout of a real plate when no vehicle was detected', () => {
    // A listing's screenshot with the car cropped out, or a photo saved as PNG: the blur must still reach it.
    for (const text of ['А123ВС77', '01A123BC', '01123ABC', '123ABC01', 'AA1234BB', '1234AB7']) {
      const found = findPlateCandidates(ocr(region(text)), [], image, { screenLike: true });
      expect(found.map((plate) => plate.source)).toEqual(['pattern']);
    }
    for (const text of ['QX7M4P', 'R7TQ4N', 'XX204', 'AB12345']) {
      expect(findPlateCandidates(ocr(region(text)), [], image, { screenLike: true })).toEqual([]);
    }
  });

  it('still offers a token that sits on a vehicle', () => {
    const [plate] = findPlateCandidates(ocr(region('А123ВС77', { x: 120, y: 200 })), [car()], image, {
      screenLike: true
    });
    expect(plate.source).toBe('both');
  });
});
