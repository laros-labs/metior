import { RelativeTimeUnit } from '../time/index.ts'
import { readWholeNumbers } from './marks.ts'
import { createNameReader, pluralSamples } from './names.ts'

export type RelativeTimeReading = { unit: RelativeTimeUnit; count: number; named: boolean }

/** Stands for the number in an indexed name: a private-use character no locale writes. */
const NUMBER = ''
const NUMBER_PARTS = new Set(['integer', 'group', 'decimal', 'fraction'])
const NUMERICS = ['auto', 'always'] as const
const STYLES = ['long', 'short', 'narrow'] as const
/** Counts a locale may write as a word, with no number: "tomorrow", or Arabic's dual "قبل يومين" even under `numeric: 'always'`. */
const NAMED_COUNTS = Array.from({ length: 21 }, (_, i) => i - 10)

/** A relative time's parts as one name, its number (with its groups and fraction) as one stand-in. */
function toPattern(parts: readonly Intl.RelativeTimeFormatPart[]): string {
  let pattern = ''
  for (const part of parts) {
    if (!NUMBER_PARTS.has(part.type)) pattern += part.value
    else if (!pattern.endsWith(NUMBER)) pattern += NUMBER
  }
  return pattern
}

/**
 * Each name Intl.RelativeTimeFormat gives the locale, keyed `unit|count|1` for a word with no number
 * ("tomorrow") and `unit|sign|0` for a pattern around one ("in # weeks").
 */
function* relativeNames(locale: string): Generator<[string, string]> {
  for (const numeric of NUMERICS) {
    for (const style of STYLES) {
      const format = new Intl.RelativeTimeFormat(locale, { numeric, style })
      for (const unit of RelativeTimeUnit.options) {
        for (const count of NAMED_COUNTS) {
          const parts = format.formatToParts(count, unit)
          if (!parts.some((p) => NUMBER_PARTS.has(p.type)))
            yield [toPattern(parts), `${unit}|${count}|1`]
        }
        for (const n of pluralSamples(locale)) {
          for (const sign of [1, -1]) {
            const parts = format.formatToParts(sign * n, unit)
            if (parts.some((p) => NUMBER_PARTS.has(p.type)))
              yield [toPattern(parts), `${unit}|${sign}|0`]
          }
        }
      }
    }
  }
}

const readRelativeNames: (text: string, locales: readonly string[]) => string[] = createNameReader(
  Intl.RelativeTimeFormat,
  relativeNames,
)

/** Runs of digits in any script, with the group and decimal marks between them. */
const NUMBER_RUN = /\p{Nd}+(?:[.,'’٫٬\p{Zs}]\p{Nd}+)*/gu

const DIGIT_RUN = /\p{Nd}+/gu

/** Each number written in the text: digit runs with the marks between them, and each digit run alone (Mongolian's week is "7 хоног"). */
function* numbersIn(text: string): Generator<RegExpExecArray> {
  const seen = new Set<string>()
  for (const pattern of [NUMBER_RUN, DIGIT_RUN])
    for (const run of text.matchAll(pattern)) {
      const key = `${run.index}:${run[0].length}`
      if (seen.has(key)) continue
      seen.add(key)
      yield run
    }
}

/**
 * Every relative time the text can be in one of the locales, by Intl.RelativeTimeFormat's own names:
 * a word ("yesterday", "कल") named, a pattern around a number ("in 3 weeks", "fa 3 dies") counted;
 * sorted by unit, count and named, never one picked.
 */
export function readRelativeTime(text: string, locales: readonly string[]): RelativeTimeReading[] {
  if (typeof Intl.RelativeTimeFormat !== 'function') return []
  const found = new Map<string, RelativeTimeReading>()
  const add = (reading: RelativeTimeReading) =>
    found.set(`${reading.unit}|${reading.count}|${reading.named}`, reading)
  for (const key of readRelativeNames(text, locales)) {
    const [unit, count, named] = key.split('|')
    if (named === '1')
      add({ unit: RelativeTimeUnit.parse(unit), count: Number(count), named: true })
  }
  for (const run of numbersIn(text)) {
    const at = run.index
    const pattern = `${text.slice(0, at)}${NUMBER}${text.slice(at + run[0].length)}`
    for (const key of readRelativeNames(pattern, locales)) {
      const [unit, sign, named] = key.split('|')
      if (named !== '0') continue
      for (const n of readWholeNumbers(run[0]))
        add({
          unit: RelativeTimeUnit.parse(unit),
          count: n === 0 ? 0 : Number(sign) * n,
          named: false,
        })
    }
  }
  return [...found.values()].sort(
    (a, b) =>
      (a.unit < b.unit ? -1 : a.unit > b.unit ? 1 : 0) ||
      a.count - b.count ||
      Number(a.named) - Number(b.named),
  )
}

/** Marks ungrounded calendar date fields as disagreed when an unconsumed relative time is present. */
export function rejectCalendarOnRelative(
  hasFreeRelative: boolean,
  prefix: string,
  status: Record<string, 'matched' | 'ungrounded' | 'disagreed'>,
): Record<string, 'matched' | 'ungrounded' | 'disagreed'> {
  if (!hasFreeRelative) return status
  for (const key of ['year', 'month', 'day'] as const) {
    const path = `${prefix}${key}`
    if (status[path] === 'ungrounded') status[path] = 'disagreed'
  }
  return status
}
