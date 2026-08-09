import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import en from './en.json'
import ur from './ur.json'

/**
 * react-i18next setup. SYSTEM_DESIGN §8 principle 4 — "Urdu is not an
 * afterthought. Shop-floor screens are Urdu-first; office screens are
 * English-first. Both are always available."
 */

export const SUPPORTED_LANGUAGES = ['en', 'ur'] as const
export type Language = (typeof SUPPORTED_LANGUAGES)[number]

const STORAGE_KEY = 'fst.language'

/** RTL is a property of the language, so it is derived here rather than stored. */
export function directionFor(language: string): 'ltr' | 'rtl' {
  return language === 'ur' ? 'rtl' : 'ltr'
}

/**
 * Sets `dir` and `lang` on `<html>`. SYSTEM_DESIGN §8 RTL: "Set dir on <html>
 * from the language."
 *
 * `lang` matters as much as `dir`: the `:lang(ur)` rule in index.css is what
 * switches the font stack to Noto Naskh Arabic, so a wrong `lang` renders Urdu
 * in Barlow Semi Condensed — which has no Arabic script at all, so the browser
 * falls through to whatever the device happens to have. On a cheap Android
 * tablet that is usually a Nastaliq face at a leading this layout does not
 * allow, and the line clips.
 */
export function applyDocumentLanguage(language: string): void {
  const root = document.documentElement
  root.setAttribute('lang', language)
  root.setAttribute('dir', directionFor(language))
}

function initialLanguage(): Language {
  const stored = localStorage.getItem(STORAGE_KEY)
  if (stored === 'en' || stored === 'ur') return stored
  return 'en'
}

void i18n.use(initReactI18next).init({
  resources: {
    en: { translation: en },
    ur: { translation: ur },
  },
  lng: initialLanguage(),
  fallbackLng: 'en',
  interpolation: {
    // React escapes for us; double-escaping mangles Urdu.
    escapeValue: false,
  },
})

applyDocumentLanguage(i18n.language)

i18n.on('languageChanged', (language) => {
  applyDocumentLanguage(language)
  localStorage.setItem(STORAGE_KEY, language)
})

export { i18n }
