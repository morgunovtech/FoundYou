/*
 * The sentence under an export: what the re-parse of the copy found. One function for the open
 * photo and for every line of a batch export.
 */
import type { MessageKey } from '../i18n';
import type { VerifyResult } from '../types/cleanup';
import { ANTI_SEARCH_AVAILABLE } from './cleanup';
import { formatBytes } from './format';
import { PHASH_SAME_PICTURE } from './phash';

export interface VerifyMessage {
  tone: 'positive' | 'negative' | 'neutral';
  text: string;
  /** Beyond the metadata count: the index, the perceptual fingerprint and any vendor trailer. */
  extra: string[];
}

type Translate = (key: MessageKey, params?: Record<string, string | number>) => string;

export function describeVerify(verify: VerifyResult, t: Translate, lang: 'ru' | 'en' | 'uz'): VerifyMessage {
  const extra: string[] = [];
  // The index of the copy next to the field count: the arithmetic the cleanup was aimed at.
  if (verify.leakBefore != null && verify.leakAfter != null) {
    extra.push(t('verifyLeakIndex', { before: verify.leakBefore, after: verify.leakAfter }));
  }
  if (ANTI_SEARCH_AVAILABLE && verify.phashDistance != null) {
    // «поиск найдёт копию» a second after «файл готов» read as a failure of an export that had
    // not asked for the anti-search pass; with it off the distance is a plain fact.
    extra.push(
      !verify.antiSearchApplied
        ? t('verifyPhashNeutral', { distance: verify.phashDistance })
        : verify.phashDistance >= PHASH_SAME_PICTURE
          ? t('verifyPhashChanged', { distance: verify.phashDistance })
          : t('verifyPhashSame', { distance: verify.phashDistance })
    );
  }
  if (verify.trailingBytesBefore) {
    extra.push(t('verifyTrailer', { size: formatBytes(verify.trailingBytesBefore, lang) }));
  }
  if (verify.thumbnailBytesBefore) {
    extra.push(t('verifyThumbnail', { size: formatBytes(verify.thumbnailBytesBefore, lang) }));
  }
  if (verify.after == null) {
    return { tone: 'neutral', text: t('verifyUnavailable', { before: verify.before }), extra };
  }
  if (verify.after > 0) {
    return {
      tone: 'negative',
      text: t('verifyResultWarning', { before: verify.before, after: verify.after }),
      extra
    };
  }
  return { tone: 'positive', text: t('verifyResult', { before: verify.before }), extra };
}
