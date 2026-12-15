import React from 'react';
import { useI18n, useT } from '../i18n';
import { CHANGELOG_URL, thanksUrl } from '../site/siteContent';

/**
 * The family footer, the same on every morgunov.tech page (ds/v1/USAGE.md, «Service chrome» and
 * «Build mark»): name · year · the build mark · «say thanks or report a bug» on the left, the privacy line on the right, and
 * nothing else. The build mark is the release as a link to the changelog on GitHub — the history
 * of versions — not a date and not a commit.
 */
export const SiteFooter: React.FC = () => {
  const t = useT();
  const { lang } = useI18n();
  const year = new Date().getFullYear();
  return (
    <footer className="v4-foot">
      <span>
        morgunov.tech / found you&nbsp;· {year}&nbsp;·{' '}
        <a className="v4-build" href={CHANGELOG_URL} target="_blank" rel="noopener noreferrer">
          v{__VERSION__}
        </a>
        &nbsp;· <a href={thanksUrl(lang)}>{t('footerThanks')}</a>
      </span>
      <span className="v4-foot-privacy">{t('footerPrivacy')}</span>
    </footer>
  );
};
