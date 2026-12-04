import React, { useState } from 'react';
import { useI18n, useT } from '../i18n';
import type { BatchFactsState, BatchItem } from '../hooks/usePhotoBatch';
import { stripFacts } from '../utils/batchCommon';
import { formatCompactDate } from '../utils/format';

interface BatchStripProps {
  items: readonly BatchItem[];
  facts: Readonly<Record<string, BatchFactsState>>;
  /** Small previews by photo id; a photo the browser could not decode for the strip has none. */
  thumbs: Readonly<Record<string, string>>;
  /** The photo sections 01–03 show. */
  openId: string | null;
  /** The photo being opened right now, while the sections still show another. */
  openingId: string | null;
  /** Why a photo could not be opened here, in the reader's language. */
  refused: Readonly<Record<string, string>>;
  /** The page is walking the batch for an export: the strip shows, it does not switch. */
  disabled?: boolean;
  onOpen: (id: string) => void;
}

/**
 * The photos of a batch above section 01. Each is a button that opens the photo in the sections
 * below; under it are up to two facts read from the file itself — coordinates, the device, the
 * date. Data only: no colour, icon or word grades a photo. The open one is marked the way the
 * family marks the current item (`aria-current`, the orange rule) and by the word «Открыт».
 *
 * What came of a click — opening, open, would not open — is also said in a status line outside
 * the buttons: a change inside a button's name is not announced, and a refused photo's button
 * becomes disabled, so the reason would otherwise reach a screen reader never.
 */
export const BatchStrip: React.FC<BatchStripProps> = ({
  items,
  facts,
  thumbs,
  openId,
  openingId,
  refused,
  disabled = false,
  onOpen
}) => {
  const t = useT();
  const { lang } = useI18n();
  // The photo the reader last asked for; nothing is announced for photos the page opened itself.
  const [askedId, setAskedId] = useState<string | null>(null);
  const askedIndex = items.findIndex((item) => item.id === askedId);
  let announcement = '';
  if (askedIndex >= 0 && askedId) {
    const title = t('batchItemTitle', { index: askedIndex + 1 });
    if (refused[askedId]) announcement = `${title}. ${t('batchItemRefused', { reason: refused[askedId] })}`;
    else if (askedId === openId) announcement = `${title} · ${t('batchItemOpen')}`;
    else if (askedId === openingId) announcement = `${title} · ${t('batchItemOpening')}`;
  }

  const factLines = (id: string): string[] => {
    const state = facts[id];
    if (!state || state.status === 'pending') return [t('batchFactsPending')];
    if (state.status === 'failed') return [t('batchFactsFailed')];
    const lines = stripFacts(state.facts).map((fact) => {
      if (fact.kind === 'gps') return t('batchFactGps');
      if (fact.kind === 'device') return fact.label;
      return formatCompactDate(fact.local, lang) ?? fact.local;
    });
    return lines.length > 0 ? lines : [t('batchFactNone')];
  };

  return (
    <section className="fy-card fy-batch" id="batch-strip" aria-labelledby="batch-strip-title">
      <h2 className="v4-h3" id="batch-strip-title" tabIndex={-1}>
        {t('batchStripTitle', { count: items.length })}
      </h2>
      <p className="fy-hint">{t('batchStripHint')}</p>
      <ul className="fy-batch-strip">
        {items.map((item, index) => {
          const open = item.id === openId;
          const opening = item.id === openingId && !open;
          const refusal = refused[item.id];
          const thumb = thumbs[item.id];
          return (
            <li key={item.id}>
              <button
                type="button"
                className="fy-batch-item"
                data-smoke="batch-item"
                aria-current={open ? 'true' : undefined}
                disabled={disabled || Boolean(refusal)}
                onClick={() => {
                  setAskedId(item.id);
                  onOpen(item.id);
                }}
              >
                <span className="fy-batch-thumb">
                  {thumb ? (
                    <img src={thumb} alt="" />
                  ) : (
                    <span className="fy-batch-thumb-empty" aria-hidden="true">
                      {index + 1}
                    </span>
                  )}
                </span>
                <span className="fy-batch-label">
                  {t('batchItemTitle', { index: index + 1 })}
                  {open ? ` · ${t('batchItemOpen')}` : opening ? ` · ${t('batchItemOpening')}` : ''}
                </span>
                <span className="fy-batch-name">{item.file.name}</span>
                {refusal ? <span className="fy-batch-fact">{t('batchItemRefused', { reason: refusal })}</span> : null}
                {factLines(item.id).map((line) => (
                  <span key={line} className="fy-batch-fact">
                    {line}
                  </span>
                ))}
              </button>
            </li>
          );
        })}
      </ul>
      <p className="sr-only" role="status" data-smoke="batch-status">
        {announcement}
      </p>
    </section>
  );
};
