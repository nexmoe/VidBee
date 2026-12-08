import en from './locales/en.json'
import { type LanguageCode, normalizeLanguageCode } from './languages'

export type TranslationDictionary = typeof en

const loadedLocales = new Map<LanguageCode, TranslationDictionary>([['en', en]])
const inflightLocales = new Map<LanguageCode, Promise<TranslationDictionary>>()

const localeImporters: Record<LanguageCode, () => Promise<{ default: TranslationDictionary }>> = {
  ar: () => import('./locales/ar.json'),
  de: () => import('./locales/de.json'),
  en: () => Promise.resolve({ default: en }),
  es: () => import('./locales/es.json'),
  fr: () => import('./locales/fr.json'),
  id: () => import('./locales/id.json'),
  it: () => import('./locales/it.json'),
  ja: () => import('./locales/ja.json'),
  ko: () => import('./locales/ko.json'),
  pt: () => import('./locales/pt.json'),
  ru: () => import('./locales/ru.json'),
  tr: () => import('./locales/tr.json'),
  'zh-TW': () => import('./locales/zh-TW.json'),
  zh: () => import('./locales/zh.json')
}

/** Return the synchronously bundled English translation dictionary. */
export const englishDictionary: TranslationDictionary = en

/**
 * Return an already-loaded translation dictionary without triggering an import.
 *
 * @param language Raw or normalized language code.
 */
export const getLoadedLocaleDictionary = (language?: string): TranslationDictionary | undefined =>
  loadedLocales.get(normalizeLanguageCode(language))

/**
 * Lazily load and cache a single locale dictionary on demand, falling back to English.
 *
 * @param language Raw or normalized language code.
 */
export const loadLocaleDictionary = async (language?: string): Promise<TranslationDictionary> => {
  const code = normalizeLanguageCode(language)
  const cached = loadedLocales.get(code)
  if (cached) {
    return cached
  }
  const existing = inflightLocales.get(code)
  if (existing) {
    return existing
  }
  const importer = localeImporters[code]
  const pending = importer()
    .then((mod) => {
      const dictionary = mod.default ?? en
      loadedLocales.set(code, dictionary)
      return dictionary
    })
    .catch(() => en)
    .finally(() => {
      inflightLocales.delete(code)
    })
  inflightLocales.set(code, pending)
  return pending
}
