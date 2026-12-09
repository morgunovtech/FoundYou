import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { formatMessage, messages, type Language, type MessageKey, type MessagesMap } from './messages';
import { forgetStoredLanguage, languageOfAddress, localeFromPath, localePath } from './locale';

export type { Language, MessageKey, MessagesMap };
export { formatMessage, messages };

type Messages = typeof messages.ru;

type I18nContextValue = {
  lang: Language;
  messages: Messages;
  setLanguage: (lang: Language) => void;
};

const I18nContext = createContext<I18nContextValue | undefined>(undefined);

/**
 * The interface language of a visit is the one the address names (`locale.ts`): `/`, `/en/` and
 * `/uz/` are three pages, each indexed in its own language, and what the page says must be what
 * its address promises. The app reads no stored choice and no browser list: the one move, on `/`,
 * is made before the app starts by the layer's `lang-init.js` (`locale.ts`).
 * Without a window (a render in a test, on a server) it is Russian, the language of `/`.
 */
function languageOfVisit(): Language {
  return typeof window === 'undefined' ? 'ru' : languageOfAddress(window.location.pathname);
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLang] = useState<Language>(languageOfVisit);

  const setLanguage = useCallback((next: Language) => {
    setLang(next);
    // The address names the language (locale.ts): an in-place switch moves the address with it,
    // so a reload or a copied link opens this language. No navigation — a loaded photo stays
    // where it is. The pick is stored nowhere: the address is all that keeps it.
    try {
      if (typeof window !== 'undefined' && localeFromPath(window.location.pathname) !== null) {
        const { search, hash } = window.location;
        window.history.replaceState(window.history.state, '', `${localePath(next)}${search}${hash}`);
      }
    } catch {
      // A history that refuses (a sandboxed frame): the language still switches.
    }
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.lang = lang;
    }
  }, [lang]);

  // 1.12.0 kept the language picked in the menu for a day; the page stores the theme alone.
  useEffect(() => {
    forgetStoredLanguage();
  }, []);

  const value = useMemo<I18nContextValue>(
    () => ({
      lang,
      messages: messages[lang],
      setLanguage
    }),
    [lang, setLanguage]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
};

export const useI18n = () => {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    throw new Error('useI18n must be used within I18nProvider');
  }
  return ctx;
};

export const useT = () => {
  const { lang } = useI18n();
  return useCallback(
    (key: MessageKey, params?: Record<string, string | number>): string => formatMessage(lang, key, params),
    [lang]
  );
};
