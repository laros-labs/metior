import { TimeExpression } from '../time/index.ts'
import { readWholeNumbers } from './marks.ts'
import { localesOf } from './names.ts'
import { findAll, type Found, type Token } from './tokens.ts'

export const CLOCK_FIELDS = ['hour', 'minute', 'second'] as const
export const DATE_FIELDS = ['year', 'month', 'day'] as const
export type CalendarField = (typeof CLOCK_FIELDS)[number] | (typeof DATE_FIELDS)[number]
export type CalendarReading = Partial<Record<CalendarField, number>>
type Format = {
  fields: readonly CalendarField[]
  prefix: string
  separators: string[]
  suffix: string
  lengths?: readonly number[]
}

const isField = (type: string): type is CalendarField =>
  [...CLOCK_FIELDS, ...DATE_FIELDS].some((field) => field === type)
const clean = (text: string): string => text.replace(/\p{Bidi_Control}/gu, '').trim()
const PART_BITS = /^([^\p{Nd}]*)\p{Nd}+([^\p{Nd}]*)$/u
const DATE_WINDOW = 12
const DATE_OPTIONS: readonly Intl.DateTimeFormatOptions[] = [
  { day: 'numeric', month: 'numeric', year: 'numeric' },
  { dateStyle: 'short' },
  { dateStyle: 'medium' },
  { dateStyle: 'long' },
]
const ISO_DATE: Format = {
  fields: DATE_FIELDS,
  prefix: '',
  separators: ['-', '-'],
  suffix: '',
  lengths: [4, 2, 2],
}

/** Numeric fields and the literals before, between and after them, in the order the locale writes them. */
function formatOf(locale: string, options: Intl.DateTimeFormatOptions): Format | null {
  const fields: CalendarField[] = []
  const separators: string[] = []
  let prefix = ''
  let gap = ''
  const parts = new Intl.DateTimeFormat(locale, {
    ...options,
    calendar: 'gregory',
    timeZone: 'UTC',
  }).formatToParts(Date.UTC(2027, 2, 5, 19, 23, 41))
  for (const part of parts) {
    if (part.type === 'literal') {
      gap += part.value
      continue
    }
    if (!isField(part.type)) return null
    const bits = PART_BITS.exec(part.value)
    if (!bits) return null
    gap += bits[1] ?? ''
    if (fields.length === 0) prefix = clean(gap)
    else separators.push(clean(gap))
    fields.push(part.type)
    gap = bits[2] ?? ''
  }
  return fields.length === 0 ? null : { fields, prefix, separators, suffix: clean(gap) }
}

/** The zone-free clock and ISO date forms, plus each supplied locale's own clock and numeric date forms. */
function formatsOf(locales: readonly string[], clock: boolean): Format[] {
  const raw: (Format | null)[] = clock
    ? [
        { fields: CLOCK_FIELDS.slice(0, 2), prefix: '', separators: [':'], suffix: '' },
        { fields: CLOCK_FIELDS, prefix: '', separators: [':', ':'], suffix: '' },
      ]
    : [ISO_DATE]
  if (typeof Intl.DateTimeFormat.prototype.formatToParts === 'function') {
    for (const locale of localesOf(locales, Intl.DateTimeFormat)) {
      if (clock) {
        const common = { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' } as const
        raw.push(formatOf(locale, common), formatOf(locale, { ...common, second: '2-digit' }))
      } else {
        for (const opts of DATE_OPTIONS) raw.push(formatOf(locale, opts))
      }
    }
  }
  const seen = new Set<string>()
  const formats: Format[] = []
  for (const format of raw) {
    if (!format) continue
    const key = JSON.stringify(format)
    if (seen.has(key)) continue
    seen.add(key)
    formats.push(format)
  }
  return formats
}

function matchesFormat(
  runs: readonly RegExpMatchArray[],
  prefix: string,
  gaps: readonly string[],
  suffix: string,
  format: Format,
): boolean {
  if (
    format.fields.length !== runs.length ||
    format.prefix !== prefix ||
    format.suffix !== suffix ||
    format.separators.some((s, i) => s !== gaps[i])
  )
    return false
  return !format.lengths?.some(
    (len, i) => !/^\d+$/u.test(runs[i]?.[0] ?? '') || runs[i]?.[0].length !== len,
  )
}

function readFields(text: string, formats: readonly Format[], clock: boolean): CalendarReading[] {
  const raw = clean(text)
  const written = clock ? raw.replace(/^(\p{Nd}{1,2}:\p{Nd}{2}:\p{Nd}{2})[.,]\p{Nd}+$/u, '$1') : raw
  const runs = [...written.matchAll(/\p{Nd}+/gu)]
  const first = runs[0]
  const last = runs.at(-1)
  if (!first || !last) return []
  const numbers = runs.map(([run]) => readWholeNumbers(run)[0])
  if (numbers.some((n) => n === undefined)) return []
  const prefix = clean(written.slice(0, first.index))
  const suffix = clean(written.slice(last.index + last[0].length))
  const gaps = runs.slice(1).map(({ index }, i) => {
    const left = runs[i]
    return clean(written.slice(left ? left.index + left[0].length : index, index))
  })
  return formats.flatMap((format) => {
    if (!matchesFormat(runs, prefix, gaps, suffix, format)) return []
    const read = Object.fromEntries(format.fields.map((field, i) => [field, numbers[i]]))
    if (clock) {
      const { hour = -1, minute = -1, second = 0 } = read
      return TimeExpression.safeParse({ type: 'TIME', hour, minute, second }).success ? [read] : []
    }
    // A two-digit year is still evidence as written. The caller resolves its century.
    const { day = 0, month = 0 } = read
    return day >= 1 && day <= 31 && month >= 1 && month <= 12 ? [read] : []
  })
}

/** A whole written clock or numeric date, with each digit run assigned to its position. */
export function findCalendarFields(
  text: string,
  tokens: readonly Token[],
  locales: readonly string[],
  clock: boolean,
): Found<CalendarReading>[] {
  const formats = formatsOf(locales, clock)
  return findAll(text, tokens, (words) => readFields(words, formats, clock), DATE_WINDOW)
}
