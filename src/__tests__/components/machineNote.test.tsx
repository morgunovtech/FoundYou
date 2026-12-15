// @vitest-environment happy-dom
import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InfoBlock } from '../../components/InfoBlock';
import { LanguageSwitcher } from '../../components/LanguageSwitcher';
import { I18nProvider, messages } from '../../i18n';

/*
 * The Uzbek words are a machine translation, and /uz/ says so under the hero's lead — the
 * family's line, as on Good Pass and s.morgunov.tech/uz/privacy. The React hero draws it in Uzbek
 * only, so a switch in place shows and hides it (the static page: localePages.test.ts).
 */
function renderHero() {
  const view = render(
    <I18nProvider>
      <LanguageSwitcher />
      <InfoBlock scenariosActive={false} />
    </I18nProvider>
  );
  const note = () => view.container.querySelector('#machine-note');
  const link = (code: string) => view.container.querySelector(`a.v4-lang-link[hreflang="${code}"]`) as HTMLElement;
  return { note, link, ...view };
}

describe('the machine-translation note in the React hero', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));
  afterEach(() => {
    cleanup();
    document.body.innerHTML = '';
  });

  it('is shown under the lead on /uz/ and nowhere else', () => {
    window.history.replaceState(null, '', '/uz/');
    const { note } = renderHero();
    expect(note()?.textContent).toBe(messages.uz.machineNote);
    expect(note()?.previousElementSibling?.textContent).toBe(messages.uz.introLead);
  });

  it('comes and goes with a switch in place', () => {
    const { note, link } = renderHero();
    expect(note()).toBeNull();
    fireEvent.click(link('uz'));
    expect(note()?.textContent).toBe(messages.uz.machineNote);
    fireEvent.click(link('en'));
    expect(note()).toBeNull();
  });
});
