import { calendarDateValid, isGregorianLeapYear } from '../metior.rules.canon.ts'
import { refuse } from './errors.ts'

/** A day of the proleptic Gregorian calendar, year 0 being 1 BCE. */
export type CivilDate = { year: number; month: number; day: number }
/** A day whose year may lie past what a number holds exactly. */
export type Day = { year: bigint; month: number; day: number }

/** Proleptic Gregorian arithmetic on whole days, exact in any era: days are counted from 1970-01-01. */
const DAYS_PER_ERA = 146_097n
const YEARS_PER_ERA = 400n

export const floorDiv = (a: bigint, b: bigint): bigint => {
  const q = a / b
  return a % b !== 0n && a < 0n !== b < 0n ? q - 1n : q
}
export const floorMod = (a: bigint, b: bigint): bigint => a - floorDiv(a, b) * b

/** A whole number as digits, padded with zeros to `length`: `padNumber(7)` is `07`. */
export const padNumber = (n: number | bigint, length = 2): string => String(n).padStart(length, '0')

const isLeapYear = (year: bigint): boolean => isGregorianLeapYear(Number(floorMod(year, 400n)))

const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31] as const

export const daysInMonth = (year: bigint, month: number): number =>
  month === 2 && isLeapYear(year) ? 29 : (MONTH_DAYS[month - 1] ?? 0)

const isWholeIn = (n: number, low: number, high: number): boolean =>
  Number.isInteger(n) && n >= low && n <= high

/**
 * The one calendar rule every reader of a date calls: `out_of_range` for a month outside 1 to 12 or
 * a day outside 1 to 31, `no_such_day` for one its month lacks ("2026-02-31"); null for a day that exists.
 */
export function validateDay({ year, month, day }: Day): 'out_of_range' | 'no_such_day' | null {
  if (!isWholeIn(month, 1, 12) || !isWholeIn(day, 1, 31)) return 'out_of_range'
  return day <= daysInMonth(year, month) ? null : 'no_such_day'
}

/** Whether the day exists in its year. */
export const isDay = (d: Day): boolean => validateDay(d) === null

/** The one clock rule every reader of a time of day calls: hours 0 to 23, minutes and seconds 0 to 59 (no leap second), whole. */
export const isClock = (c: {
  hour: number
  minute: number
  second: number
  ns?: number
}): boolean =>
  isWholeIn(c.hour, 0, 23) &&
  isWholeIn(c.minute, 0, 59) &&
  isWholeIn(c.second, 0, 59) &&
  (c.ns === undefined || isWholeIn(c.ns, 0, 999_999_999))

// Source: https://howardhinnant.github.io/date_algorithms.html#days_from_civil
export function daysFromCivil({ year, month, day }: Day): bigint {
  const y = month <= 2 ? year - 1n : year
  const era = floorDiv(y, YEARS_PER_ERA)
  const yoe = y - era * YEARS_PER_ERA
  const m = BigInt(month)
  const doy = (153n * (m > 2n ? m - 3n : m + 9n) + 2n) / 5n + BigInt(day) - 1n
  const doe = yoe * 365n + yoe / 4n - yoe / 100n + doy
  return era * DAYS_PER_ERA + doe - 719_468n
}

// Source: https://howardhinnant.github.io/date_algorithms.html#civil_from_days
export function civilFromDays(days: bigint): Day {
  const z = days + 719_468n
  const era = floorDiv(z, DAYS_PER_ERA)
  const doe = z - era * DAYS_PER_ERA
  const yoe = (doe - doe / 1460n + doe / 36_524n - doe / 146_096n) / 365n
  const doy = doe - (365n * yoe + yoe / 4n - yoe / 100n)
  const mp = (5n * doy + 2n) / 153n
  const day = Number(doy - (153n * mp + 2n) / 5n + 1n)
  const month = Number(mp < 10n ? mp + 3n : mp - 9n)
  return { year: yoe + era * YEARS_PER_ERA + (month <= 2 ? 1n : 0n), month, day }
}

/** A day of the week by ISO 8601: Monday is 1. */
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7

/** ISO 8601: Monday is 1. 1970-01-01 was a Thursday. */
export const weekdayOfDays = (days: bigint): Weekday =>
  Number(floorMod(days + 3n, 7n) + 1n) as Weekday

/** The Monday of ISO week 1: the week that holds 4 January. */
const firstMonday = (year: bigint): bigint => {
  const fourth = daysFromCivil({ year, month: 1, day: 4 })
  return fourth - BigInt(weekdayOfDays(fourth) - 1)
}

/** 53 when the ISO week year starts on a Thursday, or on a Wednesday in a leap year. */
const weeksInYear = (year: bigint): number =>
  Number((firstMonday(year + 1n) - firstMonday(year)) / 7n)

/** The Monday of an ISO week, or null when the year has no such week. */
export function mondayOfWeek(year: bigint, week: number): bigint | null {
  if (!Number.isInteger(week) || week < 1 || week > weeksInYear(year)) return null
  return firstMonday(year) + BigInt(week - 1) * 7n
}

/** The ISO week holding a day: the week year is the year holding the week's Thursday. */
export function weekOfDays(days: bigint): { year: bigint; week: number } {
  const thursday = days - BigInt(weekdayOfDays(days)) + 4n
  const { year } = civilFromDays(thursday)
  return { year, week: Number((thursday - firstMonday(year)) / 7n) + 1 }
}

/** `months` months after a month, as a year and a month. */
export function addMonths(
  year: bigint,
  month: number,
  months: bigint,
): { year: bigint; month: number } {
  const total = year * 12n + BigInt(month - 1) + months
  return { year: floorDiv(total, 12n), month: Number(floorMod(total, 12n)) + 1 }
}

const toDay = (d: CivilDate): Day => {
  if (!Number.isSafeInteger(d.year)) return refuse('invalid_calendar_date')
  const day = { year: BigInt(d.year), month: d.month, day: d.day }
  return isDay(day) ? day : refuse('invalid_calendar_date')
}
const toCivilDate = (d: Day): CivilDate => ({ year: Number(d.year), month: d.month, day: d.day })

/** The day exists in its year, in any era: 29 February only in a leap year. */
export const isDate = (d: CivilDate): boolean =>
  Number.isSafeInteger(d.year) &&
  Number.isSafeInteger(d.month) &&
  Number.isSafeInteger(d.day) &&
  calendarDateValid(d.year, d.month, d.day)

/** ISO 8601: Monday is 1. A day that does not exist is `invalid_calendar_date`. */
export const weekdayOf = (d: CivilDate): Weekday => weekdayOfDays(daysFromCivil(toDay(d)))

export function compareDays(a: CivilDate, b: CivilDate): -1 | 0 | 1 {
  const x = daysFromCivil(toDay(a))
  const y = daysFromCivil(toDay(b))
  return x < y ? -1 : x > y ? 1 : 0
}

/** The day `days` after a day, before it when negative. */
export function addDays(d: CivilDate, days: number): CivilDate {
  if (!Number.isSafeInteger(days)) return refuse('invalid_value')
  return toCivilDate(civilFromDays(daysFromCivil(toDay(d)) + BigInt(days)))
}
