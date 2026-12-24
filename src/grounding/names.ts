/** One locale's names, each folded and without a final dot: what Intl writes bare by it, and what it writes either way. */
interface NameIndex<T> {
  bare: Map<string, Set<T>>
  any: Map<string, Set<T>>
}

type Constructor = { supportedLocalesOf(locales: string): string[] }

/** A name as it is compared: bidi format marks stripped, NFC, lower-cased in the locale, a curly apostrophe as `'`, every run of spaces one space. */
export const foldName = (text: string, locale: string): string =>
  text
    .replace(/\p{Bidi_Control}/gu, '')
    .normalize('NFC')
    .toLocaleLowerCase(locale)
    .replace(/\u2019/gu, "'")
    .replace(/\s+/gu, ' ')
    .trim()

/** The locales passed in that the host's Intl holds for that kind of name, never its default one; a tag that is not one adds nothing. */
export function localesOf(locales: readonly string[], intl: Constructor): string[] {
  const held = new Set<string>()
  for (const locale of locales) {
    try {
      for (const found of intl.supportedLocalesOf(locale)) held.add(found)
    } catch {
      continue
    }
  }
  return [...held]
}

const addTo = <T>(map: Map<string, Set<T>>, name: string, value: T): void => {
  map.set(name, (map.get(name) ?? new Set<T>()).add(value))
}

/** Each name per reading: a value Intl writes only with a final dot ("m." for one unit) is never one a bare "m" names. */
function createIndex<T>(locale: string, entries: Iterable<[string, T]>): NameIndex<T> {
  const bare = new Map<string, Set<T>>()
  const any = new Map<string, Set<T>>()
  for (const [written, value] of entries) {
    const folded = foldName(written, locale)
    if (folded === '') continue
    const name = folded.replace(/\.$/, '')
    addTo(any, name, value)
    if (name === folded) addTo(bare, name, value)
  }
  return { bare, any }
}

/**
 * A reader of the names one kind of Intl call gives, cached per locale: what the text names in any of
 * the locales, sorted, no repeats. A name Intl writes only with a final dot matches only with it.
 */
export function createNameReader<T extends string | number>(
  intl: Constructor,
  entriesOf: (locale: string) => Iterable<[string, T]>,
): (text: string, locales: readonly string[]) => T[] {
  const indexes = new Map<string, NameIndex<T>>()
  const indexOf = (locale: string): NameIndex<T> => {
    const known = indexes.get(locale)
    if (known) return known
    const index = createIndex(locale, entriesOf(locale))
    indexes.set(locale, index)
    return index
  }
  return (text, locales) => {
    const found = new Set<T>()
    for (const locale of localesOf(locales, intl)) {
      const folded = foldName(text, locale)
      const name = folded.replace(/\.$/, '')
      const { bare, any } = indexOf(locale)
      for (const value of (name === folded ? bare : any).get(name) ?? []) found.add(value)
    }
    return [...found].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  }
}

/** The parts of a formatted date or number that are not the number's own digits and signs. */
const NUMBER_PARTS = new Set([
  'integer',
  'group',
  'decimal',
  'fraction',
  'plusSign',
  'minusSign',
  'exponentSeparator',
  'exponentMinusSign',
  'exponentInteger',
  'compact',
])

/** A formatted number with its own digits taken out: the words around it. */
export const wordsOf = (parts: readonly Intl.NumberFormatPart[]): string =>
  parts
    .filter((part) => !NUMBER_PARTS.has(part.type))
    .map((part) => part.value)
    .join('')
    .trim()

/** After the small whole numbers, the ones some plural categories need: a million, or a fraction. */
const LARGE = [1e6, 0.5, 1.5]

/** One number for each plural category the locale has: "1 meter" and "2 meters" are two names. */
export function pluralSamples(locale: string): number[] {
  const rules = new Intl.PluralRules(locale)
  const wanted = new Set(rules.resolvedOptions().pluralCategories)
  const samples: number[] = []
  for (const n of [...Array.from({ length: 200 }, (_, i) => i), ...LARGE]) {
    if (!wanted.delete(rules.select(n))) continue
    samples.push(n)
    if (wanted.size === 0) break
  }
  return samples
}

/** A name holds a letter: Intl writing a month as "12" in a date gives no name. */
export const hasLetter = (name: string): boolean => /\p{L}/u.test(name)
