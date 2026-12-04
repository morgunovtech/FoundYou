import React from 'react';
import { useI18n, useT } from '../i18n';
import type { BatchExportEntry } from '../types/cleanup';
import { hideTargetList } from '../utils/hideTargets';
import { describeVerify } from '../utils/verifyMessage';

interface BatchResultsProps {
  entries: readonly BatchExportEntry[];
  /** Megapixels of the platform's canvas limit, for the line of a copy that was scaled down to it. */
  platformCapMegapixels?: number;
  /** Web Share with files works here: each copy gets its own «Отправить». */
  shareSupported: boolean;
  busy: boolean;
  onDownload: (entry: BatchExportEntry) => void;
  onShare: (entry: BatchExportEntry) => void;
}

function mimeLabel(mime: string): string {
  const sub = mime.replace(/^image\//, '');
  if (sub === 'jpeg' || sub === 'jpg') return 'JPEG';
  if (sub === 'webp') return 'WebP';
  return sub.toUpperCase();
}

/**
 * The result of a batch export, one line per photo: the copy's name, what the re-parse of that
 * very copy found («было N полей, осталось 0» is said per file, never once for the batch), and a
 * button that hands over that one file — the way out wherever the browser will not take several
 * downloads or several shared files at once.
 */
export const BatchResults: React.FC<BatchResultsProps> = ({
  entries,
  platformCapMegapixels,
  shareSupported,
  busy,
  onDownload,
  onShare
}) => {
  const t = useT();
  const { lang } = useI18n();
  const ready = entries.filter((entry) => entry.file !== null).length;

  return (
    <div className="fy-card fy-batch-results" id="batch-results" data-smoke="batch-results">
      <h3 className="v4-h3" role="status">
        {t('batchResultsTitle', { ready, total: entries.length })}
      </h3>
      <ul className="fy-batch-result-list">
        {entries.map((entry) => {
          const verify = entry.verify ? describeVerify(entry.verify, t, lang) : null;
          return (
            <li key={entry.id} className="fy-batch-result">
              <p className="fy-batch-result-name">
                {entry.file
                  ? t('batchResultName', { index: entry.position, source: entry.sourceName, name: entry.file.name })
                  : t('batchResultSource', { index: entry.position, source: entry.sourceName })}
              </p>
              {entry.failure ? (
                <p className="fy-notice fy-notice--negative">
                  {t(entry.failure === 'open' ? 'batchResultNotOpened' : 'batchResultFailed')}
                </p>
              ) : null}
              {verify ? (
                <p
                  className={`fy-notice fy-verify${
                    verify.tone === 'positive'
                      ? ' fy-notice--positive'
                      : verify.tone === 'negative'
                        ? ' fy-notice--negative'
                        : ''
                  }`}
                >
                  {verify.text}
                </p>
              ) : null}
              {verify?.extra.map((line) => (
                <p key={line} className="fy-hint">
                  {line}
                </p>
              ))}
              {entry.unread.length > 0 ? (
                <p className="fy-notice">{t('cleanBlurUnread', { labels: hideTargetList(entry.unread, t) })}</p>
              ) : null}
              {entry.format ? (
                <p className="fy-hint">
                  {t('formatFallback', {
                    from: mimeLabel(entry.format.requested),
                    to: mimeLabel(entry.format.actual)
                  })}
                </p>
              ) : null}
              {entry.platformCapped && platformCapMegapixels ? (
                <p className="fy-hint">{t('privacyDiffPlatformCap', { mp: platformCapMegapixels })}</p>
              ) : null}
              {entry.file ? (
                <div className="fy-toolbar-actions">
                  <button type="button" className="v4-btn v4-btn--sm" disabled={busy} onClick={() => onDownload(entry)}>
                    {t('batchResultDownload')}
                  </button>
                  {shareSupported ? (
                    <button type="button" className="v4-btn v4-btn--sm" disabled={busy} onClick={() => onShare(entry)}>
                      {t('batchResultShare')}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
};
