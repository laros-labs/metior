import { TimeExpression } from '../time/index.ts'
import { readWholeNumbers } from './marks.ts'
import { localesOf } from './names.ts'
import { findAll, type Found, type Token } from './tokens.ts'

export const CLOCK_FIELDS = ['hour', 'minute', 'second'] as const
export const DATE_FIELDS = ['year', 'month', 'day'] as const
export type CalendarField = (typeof CLOCK_FIELDS)[number] | (typeof DATE_FIELDS)[number]
export type CalendarReading = Partial<Record<CalendarField, number>>
type Format = { fields: readonly CalendarField[]; separators: string[] }

const isField = (type: string): type is CalendarField =>
  [...CLOCK_FIELDS, ...DATE_FIELDS].some((field) => field === type)
const clean = (text: string): string => text.replace(/\p{Bidi_Control}/gu, '').trim()

/** Numeric fields and the literals between them, in the order the locale writes them. */
function formatOf(locale: string, options: Intl.DateTimeFormatOptions): Format {
  const fields: CalendarField[] = []
  const separators: string[] = []
  let gap = ''
  for (const part of new Intl.DateTimeFormat(locale, {
    ...options,
    calendar: 'gregory',
    timeZone: 'UTC',
  }).formatToParts(Date.UTC(2027, 2, 5, 19, 23, 41))) {
    if (part.type === 'literal') gap += part.value
    if (!isField(part.type)) continue
    if (fields.length > 0) separators.push(clean(gap))
    fields.push(part.type)
    gap = ''
  }
  return { fields, separators }
}

/** The zone-free clock form ISO uses, plus each supplied locale's own clock and numeric date forms. */
function formatsOf(locales: readonly string[], clock: boolean): Format[] {
  const formats: Format[] = clock
    ? [
        { fields: CLOCK_FIELDS.slice(0, 2), separators: [':'] },
        { fields: CLOCK_FIELDS, separators: [':', ':'] },
      ]
    : []
  if (typeof Intl.DateTimeFormat.prototype.formatToParts !== 'function') return formats
  for (const locale of localesOf(locales, Intl.DateTimeFormat)) {
    if (clock) {
      const common = { hour: 'numeric', minute: '2-digit', hourCycle: 'h23' } as const
      formats.push(formatOf(locale, common), formatOf(locale, { ...common, second: '2-digit' }))
    } else {
      formats.push(formatOf(locale, { day: 'numeric', month: 'numeric', year: 'numeric' }))
    }
  }
  return formats
}

function readFields(text: string, formats: readonly Format[], clock: boolean): CalendarReading[] {
  const written = clean(text)
  const runs = [...written.matchAll(/\p{Nd}+/gu)]
  const first = runs[0]
  const last = runs.at(-1)
  if (!first || !last || first.index !== 0 || last.index + last[0].length !== written.length)
    return []
  const numbers = runs.map(([run]) => readWholeNumbers(run)[0])
  if (numbers.some((n) => n === undefined)) return []
  const gaps = runs.slice(1).map(({ index }, i) => {
    const left = runs[i]
    return clean(written.slice(left ? left.index + left[0].length : index, index))
  })
  return formats.flatMap(({ fields, separators }) => {
    if (fields.length !== runs.length || separators.some((s, i) => s !== gaps[i])) return []
    const read = Object.fromEntries(fields.map((field, i) => [field, numbers[i]]))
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
  return findAll(text, tokens, (words) => readFields(words, formats, clock))
}
