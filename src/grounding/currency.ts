import { isCurrency } from '../units/index.ts'
import { createNameReader, pluralSamples, wordsOf } from './names.ts'

const DISPLAYS = ['symbol', 'narrowSymbol'] as const

/** Each currency's symbols and names in the locale, as Intl writes them: its display name, and its name beside a number of each plural category. */
function* currencyNames(locale: string): Generator<[string, string]> {
  const names = new Intl.DisplayNames(locale, { type: 'currency' })
  const samples = pluralSamples(locale)
  for (const code of Intl.supportedValuesOf('currency')) {
    // Fraction digits as the sample writes them, so "1" is "1 euro" and never "1.00", which takes another category.
    const named = new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      currencyDisplay: 'name',
      minimumFractionDigits: 0,
      maximumFractionDigits: 3,
    })
    for (const n of samples) yield [wordsOf(named.formatToParts(n)), code]
    const name = names.of(code)
    if (name !== undefined) yield [name, code]
    for (const currencyDisplay of DISPLAYS) {
      const format = new Intl.NumberFormat(locale, {
        style: 'currency',
        currency: code,
        currencyDisplay,
      })
      for (const part of format.formatToParts(1))
        if (part.type === 'currency') yield [part.value, code]
    }
  }
}

const readNamed = createNameReader(Intl.NumberFormat, currencyNames)

/** An ISO 4217 code's shape: three ASCII letters as written, so upper-casing never turns other text ("ſek", "ß", "ı") into one; an `i` flag would let "ſ" in. */
const CODE = /^[A-Za-z]{3}$/

/**
 * The ISO 4217 codes whose code (in any case: "cup" offers CUP), symbol, narrow symbol or name in one
 * of the locales the text is; sorted, no repeats. A code names its currency in every locale.
 */
export function readCurrencyName(text: string, locales: readonly string[]): string[] {
  const named = readNamed(text, locales)
  const trimmed = text.normalize('NFC').trim()
  const code = trimmed.toUpperCase()
  if (!CODE.test(trimmed) || !isCurrency(code) || named.includes(code)) return named
  return [...named, code].sort()
}
