/*
 * The five things section 03 can blur by itself, and the one rule that says which of the blurs a
 * reader switched on stand over a reading that failed. Shared by the export buttons of the open
 * photo and by the per-file lines of a batch export, so both name the same thing.
 */
import type { MessageKey } from '../i18n';

export type HideTarget = 'faces' | 'text' | 'plates' | 'qr' | 'documents';

export const HIDE_LABEL_KEYS: Record<HideTarget, MessageKey> = {
  faces: 'hideFacesLabel',
  text: 'hideTextLabel',
  plates: 'hidePlatesLabel',
  qr: 'hideQrLabel',
  documents: 'hideDocumentsLabel'
};

export interface BlurReadState {
  blurFaces: boolean;
  blurText: boolean;
  blurPlates: boolean;
  blurQr: boolean;
  blurDocuments: boolean;
  detectionFailed: boolean;
  detectionUnavailable: boolean;
  ocrFailed: boolean;
  qrFailed: boolean;
  plateCount: number;
}

/**
 * The blurs that are switched on over a pass that failed. The copy can still be taken — its
 * metadata go, what was found is blurred, the brush works — but the reading behind these is not
 * whole, and «nothing found» or a count alone would hide that.
 */
export function unreadBlurTargets(state: BlurReadState): HideTarget[] {
  const out: HideTarget[] = [];
  if (state.blurFaces && (state.detectionFailed || state.detectionUnavailable)) out.push('faces');
  if (state.blurText && state.ocrFailed) out.push('text');
  // A plate is a text token, or a vehicle with text on it: either pass failing leaves it unread.
  if (state.blurPlates && (state.ocrFailed || (state.plateCount === 0 && state.detectionFailed))) out.push('plates');
  if (state.blurQr && state.qrFailed) out.push('qr');
  if (state.blurDocuments && state.ocrFailed) out.push('documents');
  return out;
}

/** Lowercases a label's first letter unless it opens an acronym («QR-коды» stays as it is). */
export function uncapitalizeWord(label: string): string {
  const second = label[1] ?? '';
  if (second && second === second.toLocaleUpperCase() && second !== second.toLocaleLowerCase()) return label;
  return label.charAt(0).toLocaleLowerCase() + label.slice(1);
}

/** «лица, текст, QR-коды» for a sentence that already has its capital. */
export function hideTargetList(targets: readonly HideTarget[], t: (key: MessageKey) => string): string {
  return targets.map((target) => uncapitalizeWord(t(HIDE_LABEL_KEYS[target]))).join(', ');
}
