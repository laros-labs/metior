import type { Amount } from '../amounts/index.ts'
import {
  abs,
  cmp,
  formatDec,
  mul,
  mulRatios,
  powerOfTen,
  round,
  toDec,
  toWhole,
} from '../decimal/index.ts'
import {
  addCalendarDuration,
  CALENDAR_DESIGNATORS,
  formatDuration,
  parseDuration,
  TimeError,
  type DurationParts,
  type TimePoint,
} from '../time/index.ts'
import { readUnit, toBase } from '../units/index.ts'

/** The calendar units, counted on the wall clock as a duration's date parts: UCUM's code to its ISO 8601 designator. */

const NS_PER_SECOND = powerOfTen(9)

/** Non-calendar units accepted as exact durations: `s` with any UCUM prefix, `min` and `h`. */
function isElapsedDurationUnit(unit: string): boolean {
  if (unit === 'min' || unit === 'h' || unit === 's') return true
  return (
    /^[a-zA-Z]{1,2}s$/.test(unit) &&
    readUnit(unit)?.dimension === 's' &&
    readUnit(`${unit.slice(0, -1)}m`)?.dimension === 'm'
  )
}

/** A point of dimension `s` with no label, currency, scale or `approx`: what a duration can be. */
function durationValueOf(a: Amount): { value: string; unit: string } | null {
  const { magnitude } = a
  if (magnitude.kind !== 'point' || a.currency !== undefined || a.scale !== undefined) return null
  if (a.approx || a.isDelta) return null
  const unit = a.unit ?? '1'
  if (CALENDAR_DESIGNATORS[unit] === undefined && !isElapsedDurationUnit(unit)) return null
  const info = readUnit(unit)
  const labelled = info !== null && info.labels.over.length + info.labels.under.length > 0
  if (!info || info.dimension !== 's' || labelled) return null
  return { value: magnitude.value, unit }
}

/**
 * The amount as an ISO 8601 duration: d, wk, mo and a as whole numbers of days, weeks, months and
 * years; any other time unit as its exact seconds, when they end within nine places, in the normal
 * form ("PT1H30M"). A negative one has one leading "-", as Temporal writes it. Null for anything else.
 */
export function amountToCalendarDuration(a: Amount): string | null {
  const read = durationValueOf(a)
  if (!read) return null
  const value = toDec(read.value)
  const sign = cmp(value, toDec('0')) < 0 ? '-' : ''
  const designator = CALENDAR_DESIGNATORS[read.unit]
  if (designator !== undefined) {
    const whole = round(value, 0, 'halfAway')
    return cmp(whole, value) === 0 ? `${sign}P${toWhole(abs(value))}${designator}` : null
  }
  const info = readUnit(read.unit)
  if (!info) return null
  const ns = mulRatios(toBase(abs(value), info), NS_PER_SECOND)
  if (cmp(ns, round(ns, 0, 'halfAway')) !== 0) return null
  const seconds = formatDec(mul(toDec(String(toWhole(ns))), powerOfTen(-9)))
  try {
    return formatDuration(parseDuration(`${sign}PT${seconds}S`))
  } catch (error) {
    if (error instanceof TimeError) return null
    throw error
  }
}

const point = (value: bigint | string, unit: string): Amount => ({
  magnitude: { kind: 'point', value: String(value) },
  unit,
})

/** The parts of a duration, null when the text is not one. */
function readParts(d: string): DurationParts | null {
  try {
    return parseDuration(d)
  } catch (error) {
    if (error instanceof TimeError) return null
    throw error
  }
}

/** The designators a valid duration's text writes, a zero part included: "P0D" writes `D`; time ones as `TH`, `TM`, `TS`. */
function designatorsOf(d: string): Set<string> {
  const [date = '', time = ''] = d.toUpperCase().split('T')
  const letters = (text: string, prefix: string) =>
    [...text.matchAll(/[A-Z]/g)].map((m) => `${prefix}${m[0]}`).filter((l) => l !== 'P')
  return new Set([...letters(date, ''), ...letters(time, 'T')])
}

/**
 * A duration's magnitude in its one unit, by the parts it writes (zero ones too: "P0D" is 0 d): the
 * calendar parts it may join, or its exact seconds; null when it mixes others.
 */
function magnitudeOf(parts: DurationParts, written: Set<string>): Amount | null {
  const { years, months, weeks, days, timeNs } = parts
  const yearsOrMonths = written.has('Y') || written.has('M')
  const weeksOrDays = written.has('W') || written.has('D')
  if (['TH', 'TM', 'TS'].some((t) => written.has(t))) {
    if (yearsOrMonths || weeksOrDays) return null
    return point(formatDec(mul(toDec(String(timeNs)), powerOfTen(-9))), 's')
  }
  if (yearsOrMonths && weeksOrDays) return null
  if (yearsOrMonths) return written.has('M') ? point(years * 12n + months, 'mo') : point(years, 'a')
  return written.has('D') ? point(weeks * 7n + days, 'd') : point(weeks, 'wk')
}

/**
 * An ISO 8601 duration as an amount: one calendar part alone in a, mo, wk or d, years with months as
 * months, weeks with days as days, time parts alone as exact seconds in s; a leading "-" makes it
 * negative. Null for a duration mixing months or years with days or time, or days with time ("P1DT2H":
 * a day on the wall clock is not 86,400 s), or for text that is not a duration.
 */
export function calendarDurationToAmount(d: string): Amount | null {
  const parts = readParts(d)
  const amount = parts && magnitudeOf(parts, designatorsOf(d))
  if (!parts || !amount || amount.magnitude.kind !== 'point') return null
  if (parts.sign >= 0 || amount.magnitude.value === '0') return amount
  return { ...amount, magnitude: { kind: 'point', value: `-${amount.magnitude.value}` } }
}

/**
 * The time a duration amount later (earlier when negative): `addCalendarDuration` of the amount's
 * duration. An amount with none is `invalid_value`; the addition's own refusals pass through.
 */
export function addAmountToTime(p: TimePoint, a: Amount, contextZone?: string): TimePoint {
  const duration = amountToCalendarDuration(a)
  if (duration === null) throw new TimeError('invalid_value')
  return addCalendarDuration(p, duration, contextZone)
}
