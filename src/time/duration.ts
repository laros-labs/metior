import { Temporal } from 'temporal-polyfill'
import { addMonths, civilFromDays, daysFromCivil, daysInMonth, padNumber } from './calendar.ts'
import { refuse } from './errors.ts'
import type { Wall } from './instant.ts'
import type { Precision } from './precision.ts'

/** The UCUM codes of the calendar units, each with its ISO 8601 designator; any other time unit is exact seconds. */
export const CALENDAR_DESIGNATORS: Readonly<Record<string, 'D' | 'W' | 'M' | 'Y'>> = {
  d: 'D',
  wk: 'W',
  mo: 'M',
  a: 'Y',
}

/** An ISO 8601 duration's parts: calendar parts go on the wall clock, the rest is exact time. */
export type DurationParts = {
  sign: -1 | 0 | 1
  years: bigint
  months: bigint
  weeks: bigint
  days: bigint
  /** Hours, minutes and seconds together, in nanoseconds. */
  timeNs: bigint
  /** The finest part written with a value other than zero; none for a zero duration. */
  finest?: Precision
}

/** No duration anyone writes is longer; a longer text is refused before it is read. */
const MAX_DURATION_LENGTH = 64

const FIELDS = [
  ['years', 'year'],
  ['months', 'month'],
  ['weeks', 'week'],
  ['days', 'day'],
  ['hours', 'hour'],
  ['minutes', 'minute'],
  ['seconds', 'second'],
  ['milliseconds', 'millisecond'],
  ['microseconds', 'microsecond'],
  ['nanoseconds', 'nanosecond'],
] as const

const TIME_NS = {
  hours: 3_600_000_000_000n,
  minutes: 60_000_000_000n,
  seconds: 1_000_000_000n,
  milliseconds: 1_000_000n,
  microseconds: 1_000n,
  nanoseconds: 1n,
} as const

/** An ISO 8601 duration ("P2W", "PT1H30M", "-P1D"); text that is not one is `invalid_value`. */
export function parseDuration(text: string): DurationParts {
  if (typeof text !== 'string' || text.length > MAX_DURATION_LENGTH) return refuse('invalid_value')
  let d: Temporal.Duration
  try {
    // Source: https://tc39.es/proposal-temporal/docs/duration.html#from (ISO 8601 durations, a sign included)
    d = Temporal.Duration.from(text)
  } catch (error) {
    if (error instanceof RangeError) return refuse('invalid_value')
    throw error
  }
  const size = (n: number): bigint => BigInt(Math.abs(n))
  const finest = FIELDS.findLast(([field]) => d[field] !== 0)?.[1]
  const timeNs = (Object.keys(TIME_NS) as (keyof typeof TIME_NS)[]).reduce(
    (sum, field) => sum + size(d[field]) * TIME_NS[field],
    0n,
  )
  return {
    sign: Math.sign(d.sign) as -1 | 0 | 1,
    years: size(d.years),
    months: size(d.months),
    weeks: size(d.weeks),
    days: size(d.days),
    timeNs,
    finest,
  }
}

/** A duration that is above zero, as an interval or a plan's length must be; else `invalid_value`. */
export function parsePositiveDuration(text: string): DurationParts {
  const parts = parseDuration(text)
  return parts.sign === 1 ? parts : refuse('invalid_value')
}

const part = (n: bigint, designator: string): string => (n === 0n ? '' : `${n}${designator}`)

function formatSeconds(ns: bigint): string {
  const whole = ns / TIME_NS.seconds
  const fraction = ns % TIME_NS.seconds
  if (fraction === 0n) return part(whole, 'S')
  return `${whole}.${padNumber(fraction, 9).replace(/0+$/, '')}S`
}

/**
 * The normal form two durations compare by: hours, minutes and seconds carried up as far as hours,
 * zero parts dropped, calendar parts kept as written, since a day is counted on the wall clock and an
 * hour in exact time: PT90M is PT1H30M, PT24H is not P1D.
 */
export function formatDuration(parts: DurationParts): string {
  if (parts.sign === 0) return 'PT0S'
  const hours = parts.timeNs / TIME_NS.hours
  const minutes = (parts.timeNs % TIME_NS.hours) / TIME_NS.minutes
  const time = `${part(hours, 'H')}${part(minutes, 'M')}${formatSeconds(parts.timeNs % TIME_NS.minutes)}`
  const date = `${part(parts.years, 'Y')}${part(parts.months, 'M')}${part(parts.weeks, 'W')}${part(parts.days, 'D')}`
  return `${parts.sign < 0 ? '-' : ''}P${date}${time ? `T${time}` : ''}`
}

/**
 * The comparison normal form: the written normal form with weeks folded to 7 days
 * and 12 months to a year, since both are exact on every calendar day: P1W is P7D, P12M is P1Y.
 */
export function durationKeyOf(text: string): string {
  const parts = parseDuration(text)
  return formatDuration({
    ...parts,
    years: parts.years + parts.months / 12n,
    months: parts.months % 12n,
    weeks: 0n,
    days: parts.days + parts.weeks * 7n,
  })
}

/**
 * The calendar parts added on the wall clock: years and months first, a day past the month's end
 * clamped to it (31 January plus P1M is 28 February), then weeks and days.
 */
export function addCalendarParts(w: Wall, parts: DurationParts): Wall {
  const sign = BigInt(parts.sign)
  const month = addMonths(w.year, w.month, sign * (parts.years * 12n + parts.months))
  const day = Math.min(w.day, daysInMonth(month.year, month.month))
  const days = daysFromCivil({ ...month, day }) + sign * (parts.weeks * 7n + parts.days)
  return { ...w, ...civilFromDays(days) }
}

/** The exact time a duration adds after its calendar parts, signed. */
export const exactNsOf = (parts: DurationParts): bigint => BigInt(parts.sign) * parts.timeNs
