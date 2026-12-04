import { detect } from 'tinyld'

import { languageCatalogSingleton } from '#src/shared/language/language-catalog'

const SUPPORTED_LANGUAGE_CODES = new Set<string>(
  languageCatalogSingleton()
    .list()
    .map((language) => {
      return language.code
    }),
)

export const langUtil = {
  detectLang(params: { text: string }): string | null {
    const code = detect(params.text)
    if (!SUPPORTED_LANGUAGE_CODES.has(code)) {
      return null
    }

    return code
  },
}
