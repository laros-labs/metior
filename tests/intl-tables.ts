import { formatDec, ratio, toDec } from '@laros/metior/decimal'
import type { Dec, Ratio } from '@laros/metior/decimal'
import { readUnit } from '@laros/metior/units'
import { ratOfText, rat, type Rat } from './ucum-table.ts'

const EXTRA = [
  'en-GB',
  'es-MX',
  'es-US',
  'ar-EG',
  'ar-SA',
  'zh-Hant',
  'zh-Hans',
  'pt-PT',
  'fr-CA',
  'de-AT',
  'en-IN',
  'hi-Latn',
  'sr-Latn',
]

/** Candidate tags for `supportedLocalesOf`: every 2- and 3-letter language code and a few regional ones; the host's Intl decides which hold. */
function candidates(): string[] {
  const letters = 'abcdefghijklmnopqrstuvwxyz'.split('')
  const tags: string[] = [...EXTRA]
  for (const a of letters)
    for (const b of letters) {
      tags.push(a + b)
      for (const c of letters) tags.push(a + b + c)
    }
  return tags
}

/** Every locale the host's `supportedLocalesOf` gives for an Intl API, sorted: the full grid table (sample mode subsets it). */
const localesOf = (api: { supportedLocalesOf(l: string[]): string[] }): string[] =>
  [...new Set(api.supportedLocalesOf(candidates()))].sort()
export const numberLocales = (): string[] => localesOf(Intl.NumberFormat)
export const relativeLocales = (): string[] => localesOf(Intl.RelativeTimeFormat)
export const dateLocales = (): string[] => localesOf(Intl.DateTimeFormat)

export const foldName = (text: string, locale: string): string =>
  text
    .normalize('NFC')
    .replace(/\p{Bidi_Control}/gu, '')
    .toLocaleLowerCase(locale)
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim()

const NUMBER_PARTS = new Set([
  'integer',
  'group',
  'decimal',
  'fraction',
  'minusSign',
  'plusSign',
  'nan',
  'infinity',
  'exponentInteger',
  'exponentMinusSign',
  'exponentSeparator',
  'compact',
])

/** The names Intl writes for a sanctioned unit in a locale, number removed (`readUnitName`). */
export function intlUnitNames(unit: string, locale: string): Set<string> {
  const names = new Set<string>()
  for (const unitDisplay of ['long', 'short', 'narrow'] as const) {
    let nf: Intl.NumberFormat
    try {
      nf = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay })
    } catch {
      continue
    }
    const samples = new Set<number>([0, 1, 2, 3, 5, 6, 11, 21, 100, 1.5, 0.5])
    for (const n of samples) {
      const parts = nf.formatToParts(n).filter((p) => !NUMBER_PARTS.has(p.type))
      const text = parts.map((p) => p.value).join('')
      const name = foldName(text, locale)
      if (name) names.add(name)
    }
  }
  return names
}

export const SANCTIONED = Intl.supportedValuesOf('unit')

/** Reduced rational of an exact Dec or Ratio. */
export const asRat = (r: Dec | Ratio): Rat => {
  const q = 'n' in r ? r : ratio(r, toDec('1'))
  const n = ratOfText(formatDec(q.n))
  const d = ratOfText(formatDec(q.d))
  return rat(n.n * d.d, n.d * d.n)
}

/** Two codes are the same unit when kind, dimension, factor and offset agree. */
export const sameUnit = (a: string, b: string): boolean => {
  const ua = readUnit(a)
  const ub = readUnit(b)
  if (!ua || !ub || ua.kind !== ub.kind || ua.dimension !== ub.dimension) return false
  const fa = asRat(ua.factor)
  const fb = asRat(ub.factor)
  const oa = asRat(ua.offset)
  const ob = asRat(ub.offset)
  return fa.n === fb.n && fa.d === fb.d && oa.n === ob.n && oa.d === ob.d
}
