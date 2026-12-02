import { parsePositiveDuration } from './duration.ts'
import { codeOf, refuse, type TimeErrorCode } from './errors.ts'
import { readPartial } from './partial.ts'
import { formatAtYear, groupingOf, hasMonths, readPoint, readYear } from './point.ts'
import type { Precision } from './precision.ts'
import type { CalendarPartial, Daypart, TimeInterval, TimePoint, TimeValue } from './shapes.ts'
import { checkInterval } from './span.ts'
import { formatOffset, parseOffset, parseZone } from './zone.ts'

/** Precisions EDTF writes with a year alone, named after it so they read back. */
const YEAR_WORDS: ReadonlySet<Precision> = new Set(['decade', 'century', 'millennium'])
const DAYPARTS: ReadonlySet<string> = new Set(['night', 'morning', 'afternoon', 'evening'])
/** No time anyone writes is longer; a longer text is refused before it is read. */
const MAX_EDTF_LENGTH = 200
/** An exponent past this puts the year past every year a time can have. */
const MAX_EXPONENT = 12

function formatEnd(p: TimePoint | 'open'): string {
  if (p === 'open') return '..'
  readPoint(p)
  const words = [p.daypart, YEAR_WORDS.has(p.precision) ? p.precision : undefined, p.zone].filter(
    (word) => word !== undefined,
  )
  const sig = p.sigDigits === undefined ? '' : `S${p.sigDigits}`
  return [`${p.at}${sig}${p.approx ? '~' : ''}`, ...words].join(' ')
}

/**
 * EDTF (ISO 8601-2) text: `at` with `S` and `~`, then a daypart or a decade, century or millennium
 * word, then the zone; an interval's ends joined by "/", ".." for an open end; a partial as "--03-14".
 */
export function formatEdtf(t: TimeValue): string {
  if (t.kind === 'partial') {
    readPartial(t)
    return t.value
  }
  if (t.kind === 'point') return formatEnd(t)
  checkInterval(t)
  return 'duration' in t
    ? `${formatEnd(t.start)}/${t.duration}`
    : `${formatEnd(t.start)}/${formatEnd(t.end)}`
}

/** EDTF's `Y` year, its exponent form ("Y-17E7") included, or an ISO 8601 year. */
function readEdtfYear(text: string): bigint | null {
  const exponent = /^Y(-?[1-9]\d*)E([1-9]\d*)$/.exec(text)
  if (!exponent) return readYear(text)
  const [, digits = '', power = ''] = exponent
  if (power.length > 2 || Number(power) > MAX_EXPONENT) return refuse('year_out_of_range')
  return readYear(`Y${BigInt(digits) * 10n ** BigInt(power)}`)
}

const FRACTION_PRECISION = ['millisecond', 'microsecond', 'nanosecond'] as const
const CLOCK_DEPTHS = ['hour', 'minute', 'second'] as const

/** A date or date-time's canonical `at`, its precision and an offset written onto it. */
type DateText = { at: string; precision: Precision; offset?: string }

function readClock(day: string, clock: string): DateText | null {
  const parts = /^(\d{2})(?::(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?([Zz]|[+-][\d:]{1,5})?$/.exec(
    clock,
  )
  if (!parts) return null
  const [, , minute, second, fraction, written] = parts
  const minutes = written === undefined ? undefined : parseOffset(written)
  if (minutes === null) return null
  const depth = [minute, second].filter((part) => part !== undefined).length
  const fine =
    fraction === undefined ? undefined : FRACTION_PRECISION[Math.ceil(fraction.length / 3) - 1]
  const precision = fine ?? CLOCK_DEPTHS[depth] ?? 'second'
  const digits =
    fraction === undefined ? '' : `.${fraction.padEnd(Math.ceil(fraction.length / 3) * 3, '0')}`
  const at = `${day}T${clock.slice(0, [2, 5, 8][depth])}${digits}`
  return { at, precision, ...(minutes !== undefined && { offset: formatOffset(minutes) }) }
}

/** A month or an EDTF sub-year grouping; a northern season written 25 to 28 is read as its one form, 21 to 24. */
function readMonthCode(year: string, code: string): DateText | null {
  const n = Number(code)
  if (n >= 25 && n <= 28) return { at: `${year}-${n - 4}`, precision: 'season' }
  const precision = groupingOf(n)
  return precision === null ? null : { at: `${year}-${code}`, precision }
}

function readDate(text: string): DateText | null {
  const parts = /^(Y-?\d+(?:E\d+)?|[+-]?\d+)(.*)$/.exec(text)
  if (!parts) return null
  const [, yearText = '', rest = ''] = parts
  const year = readEdtfYear(yearText)
  if (year === null) return null
  const y = formatAtYear(year)
  if (rest === '') return { at: y, precision: 'year' }
  // A `Y` year past six digits goes on to readPoint, which refuses its month or day as `precision_mismatch`.
  if (yearText.startsWith('Y') && hasMonths(year)) return null
  const month = /^-(\d{2})$/.exec(rest)
  if (month) return readMonthCode(y, month[1] ?? '')
  const week = /^-W(\d{2})$/.exec(rest)
  if (week) return { at: `${y}-W${week[1]}`, precision: 'week' }
  const day = /^-(\d{2})-(\d{2})(?:T(.+))?$/.exec(rest)
  if (!day) return null
  const date = `${y}-${day[1]}-${day[2]}`
  return day[3] === undefined ? { at: date, precision: 'day' } : readClock(date, day[3])
}

const TAIL = /^(\S+?)(?:S(\d{1,3}))?(~)?$/

/** The words after a date: a daypart, or a decade, century or millennium, then a zone; null when they are not these. */
function readWords(
  words: readonly string[],
  date: DateText,
): { precision: Precision; daypart?: Daypart; zone?: string } | null {
  let precision = date.precision
  let daypart: Daypart | undefined
  const [first, ...rest] = words
  if (first !== undefined && DAYPARTS.has(first) && precision === 'day') {
    precision = 'daypart'
    daypart = first as Daypart
  } else if (first !== undefined && YEAR_WORDS.has(first as Precision) && precision === 'year') {
    precision = first as Precision
  } else if (first !== undefined) rest.unshift(first)
  if (rest.length > 1) return null
  const zoneText = rest[0]
  if (zoneText !== undefined && date.offset !== undefined) return null
  const zone = zoneText === undefined ? date.offset : parseZone(zoneText)
  if (zone === null) return null
  return {
    precision,
    ...(daypart !== undefined && { daypart }),
    ...(zone !== undefined && { zone }),
  }
}

/** One end of an EDTF text; null when it is not one, as when "/" splits a zone's name. */
function readEnd(text: string): TimePoint | 'open' | null {
  if (text === '..') return 'open'
  const [head = '', ...words] = text.split(' ')
  const tail = TAIL.exec(head)
  if (!tail || words.length > 2) return null
  const [, dateText = '', sig, approx] = tail
  const date = readDate(dateText)
  const read = date && readWords(words, date)
  if (!date || !read) return null
  const point: TimePoint = {
    kind: 'point',
    at: date.at,
    ...read,
    ...(approx !== undefined && { approx: true as const }),
    ...(sig !== undefined && { sigDigits: Number(sig) }),
  }
  readPoint(point)
  return point
}

const isDuration = (text: string): boolean => /^-?P/.test(text)

/** The interval a split at one "/" gives, or null when either side is not an end. */
function readSplit(left: string, right: string): TimeInterval | null {
  const start = readEnd(left)
  if (start === null) return null
  if (isDuration(right)) {
    if (start === 'open') return null
    parsePositiveDuration(right)
    return { kind: 'interval', start, duration: right }
  }
  const end = readEnd(right)
  return end === null ? null : { kind: 'interval', start, end }
}

type Attempt<T> = { value: T | null; code: TimeErrorCode | null }
function attempt<T>(read: () => T | null): Attempt<T> {
  let value: T | null = null
  const code = codeOf(() => (value = read()))
  return { value, code }
}

/** The first interval a "/" splits the text into, with the first refusal met on the way when none does. */
function readInterval(text: string): Attempt<TimeInterval> {
  let code: TimeErrorCode | null = null
  for (let i = text.indexOf('/'); i !== -1; i = text.indexOf('/', i + 1)) {
    const split = attempt(() => readSplit(text.slice(0, i), text.slice(i + 1)))
    if (split.value !== null) {
      checkInterval(split.value)
      return split
    }
    code ??= split.code
  }
  return { value: null, code }
}

/** EDTF text, as formatEdtf writes it and as EDTF's levels 0 and 1 write it; each refusal is a TimeError code. */
export function parseEdtf(text: string): TimeValue {
  if (typeof text !== 'string' || text.length > MAX_EDTF_LENGTH) return refuse('invalid_value')
  if (text.startsWith('--')) {
    const partial: CalendarPartial = {
      kind: 'partial',
      value: text,
      precision: text.length > 4 ? 'day' : 'month',
    }
    readPartial(partial)
    return partial
  }
  const whole = attempt(() => readEnd(text))
  if (whole.value !== null && whole.value !== 'open') return whole.value
  const interval = text.includes('/') ? readInterval(text) : { value: null, code: null }
  if (interval.value !== null) return interval.value
  return refuse(whole.code ?? interval.code ?? 'invalid_value')
}
