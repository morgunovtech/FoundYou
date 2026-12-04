import React, { useMemo } from 'react';
import { useI18n, useT } from '../i18n';
import type { BatchFactsState, BatchItem } from '../hooks/usePhotoBatch';
import { hasCommon, summariseBatch } from '../utils/batchCommon';
import { formatCompactDate, formatSecondsDuration, formatUptime } from '../utils/format';
import { FactRow } from './story/FactRow';

interface BatchCommonBlockProps {
  items: readonly BatchItem[];
  facts: Readonly<Record<string, BatchFactsState>>;
}

const positions = (photos: readonly number[]): string => photos.join(', ');

/**
 * «Общее в пакете»: what several files say together — a model or a body serial number that
 * repeats, how many distinct places, how long between the first shot and the last. Arithmetic
 * over the tags (`utils/batchCommon.ts`), shown as fact rows: no habit, no advice, no grade. A
 * row exists only when the files carry what it is about.
 */
export const BatchCommonBlock: React.FC<BatchCommonBlockProps> = ({ items, facts }) => {
  const t = useT();
  const { lang } = useI18n();

  const pending = items.some((item) => (facts[item.id]?.status ?? 'pending') === 'pending');
  const unread = items.flatMap((item, index) => (facts[item.id]?.status === 'failed' ? [index + 1] : []));
  const common = useMemo(
    () =>
      summariseBatch(
        items.map((item) => {
          const state = facts[item.id];
          return state?.status === 'ready' ? state.facts : null;
        })
      ),
    [items, facts]
  );

  const distance = (metres: number): string =>
    metres < 1000
      ? t('insightPoiDistance', { distance: Math.round(metres) })
      : t('insightPoiDistanceKm', {
          distance: new Intl.NumberFormat(lang, { maximumFractionDigits: 1 }).format(metres / 1000)
        });
  const duration = (seconds: number): string =>
    seconds < 3600 ? formatSecondsDuration(seconds, t) : formatUptime(seconds, t);
  const shotAt = (local: string): string => formatCompactDate(local, lang) ?? local;

  return (
    <section className="v4-section" aria-labelledby="sec-batch-common">
      <div className="v4-section-head">
        <h2 className="v4-h2" id="sec-batch-common">
          {t('batchCommonTitle')}
        </h2>
      </div>
      <p className="fy-hint">{t('batchCommonHint')}</p>
      {pending ? (
        <p className="fy-notice" role="status">
          {t('batchCommonPending')}
        </p>
      ) : (
        <>
          {unread.length > 0 ? (
            <p className="fy-notice" role="status">
              {t('batchCommonUnread', { photos: positions(unread) })}
            </p>
          ) : null}
          {hasCommon(common) ? (
            <div className="fy-facts">
              {common.serials.map((entry) => (
                <FactRow
                  key={`serial-${entry.serial}`}
                  title={t('batchCommonSerial')}
                  value={t('batchCommonSerialValue', { serial: entry.serial, photos: positions(entry.photos) })}
                  sub={t('batchCommonSerialNote')}
                />
              ))}
              {common.devices.map((entry) => (
                <FactRow
                  key={`device-${entry.label}`}
                  title={t('batchCommonDevice')}
                  value={t('batchCommonDeviceValue', { label: entry.label, photos: positions(entry.photos) })}
                  sub={t('batchCommonDeviceNote')}
                />
              ))}
              {common.places ? (
                <FactRow
                  title={t('batchCommonPlaces')}
                  value={t('batchCommonPlacesValue', { places: common.places.distinct.length })}
                  sub={[
                    t('batchCommonPlacesSub', { photos: positions(common.places.photos), total: common.total }),
                    common.places.maxDistanceM != null
                      ? t('batchCommonPlacesSpread', { distance: distance(common.places.maxDistanceM) })
                      : null
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <p className="fy-fact-sub">{t('batchCommonPlacesNote')}</p>
                </FactRow>
              ) : null}
              {common.span ? (
                <FactRow
                  title={t('batchCommonSpan')}
                  value={
                    common.span.seconds === 0
                      ? t('batchCommonSpanSame')
                      : t('batchCommonSpanValue', { duration: duration(common.span.seconds) })
                  }
                  sub={t('batchCommonSpanSub', {
                    firstPhoto: common.span.first.photo,
                    first: shotAt(common.span.first.local),
                    lastPhoto: common.span.last.photo,
                    last: shotAt(common.span.last.local)
                  })}
                >
                  <p className="fy-fact-sub">
                    {t(common.span.clock === 'instant' ? 'batchCommonSpanInstant' : 'batchCommonSpanCamera')}
                  </p>
                </FactRow>
              ) : null}
            </div>
          ) : (
            <p className="fy-notice">{t('batchCommonNone')}</p>
          )}
        </>
      )}
    </section>
  );
};
