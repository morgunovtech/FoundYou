import { readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { messages } from '../../i18n';
import { LANGUAGE_NAMES } from '../../site/chrome';

/**
 * One apostrophe for Uzbek across the family (about-me-page, kit/v1/tilmoch.mjs, `apostrophes()`):
 * o‘ and g‘ with U+2018, every other letter's glottal stop with U+2019. U+02BB and U+02BC are the
 * letters Unicode means, but IBM Plex draws them wide, and a page whose apostrophes come in two
 * shapes reads as two hands.
 */
const FOREIGN = /[ʻʼ]/u;

const ROOT = path.resolve(__dirname, '../../..');

/**
 * Files that hold ʻ or ʼ on purpose: they read what Tesseract returns from a photo, which may
 * spell o‘ any way at all, and never show it.
 */
const MATCHERS = new Set([
  'src/hooks/useOCR.ts',
  'src/utils/sceneText.ts',
  'src/__tests__/hooks/ocrFilters.test.ts',
  'src/__tests__/i18n/apostrophes.test.ts'
]);

function sources(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sources(full);
    return /\.(ts|tsx)$/.test(name) ? [full] : [];
  });
}

describe('Uzbek apostrophes', () => {
  it('the menu names the language «O‘zbekcha»', () => {
    expect(LANGUAGE_NAMES.uz).toBe('O‘zbekcha');
  });

  it('no Uzbek string uses ʻ or ʼ, and o‘ g‘ take U+2018 while every other letter takes U+2019', () => {
    const offenders: string[] = [];
    for (const [key, value] of Object.entries(messages.uz)) {
      const text = String(value);
      const wrong =
        FOREIGN.test(text) ||
        // o’ / g’ (an acronym such as PNG’da keeps ’)
        /(?:[og]|(?<!\p{Lu})[OG])’(?=\p{L})/u.test(text) ||
        // ‘ after any other letter
        /(?![oOgG])\p{L}‘(?=\p{L})/u.test(text);
      if (wrong) offenders.push(`${key}: ${text.slice(0, 60)}`);
    }
    expect(offenders).toEqual([]);
  });

  it('no source file outside the OCR matchers holds ʻ or ʼ (the holiday names, the inline tables)', () => {
    const offenders = [...sources(path.join(ROOT, 'src')), ...sources(path.join(ROOT, 'functions'))]
      .map((file) => path.relative(ROOT, file).split(path.sep).join('/'))
      .filter((file) => !MATCHERS.has(file))
      .filter((file) => FOREIGN.test(readFileSync(path.join(ROOT, file), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
