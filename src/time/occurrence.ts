import { resolveHourCount } from '../metior.rules.canon.ts'
import {
  addMonths,
  civilFromDays,
  daysFromCivil,
  daysInMonth,
  isDay,
  mondayOfWeek,
  weekdayOfDays,
  type Weekday,
} from './calendar.ts'
import { refuse } from './errors.ts'
import { SEASONS, type TimeExpression, type TimePolicy } from './expression.ts'
import { midnight, utcNs, utcWall, type Wall } from './instant.ts'
import {
  DAYPART_HOURS,
  dayWall,
  groupingMonth,
  periodFrom,
  startOf,
  unitNs,
  yearWall,
} from './point.ts'
import { toWeekday } from './weekday.ts'
import type { Precision } from './precision.ts'

/** A period to be written as a point: where it starts on the wall clock, its precision, and its zone. */
export type Slot = { start: Wall; precision: Precision; zone: string; south?: boolean }

/** One reading of the clock the words give: an hour (with minutes and seconds), or a daypart's start. */
export type ClockReading = {
  hour: number
  minute: number
  second: number
  precision: Precision
  half?: 'am' | 'pm'
}

/** How far a search for a yearless date or a weekday walks, in periods: the Gregorian calendar repeats in 400 years. */
export const SEARCH_LIMIT = 400

export const daysOf = (w: Wall): bigint => daysFromCivil(w)
export const isBefore = (a: Wall, b: Wall): boolean => utcNs(a) < utcNs(b)

/** An hour of 1 to 12 settled by a daypart: morning before noon, afternoon and evening after it, night 6 to 11 in the evening and 12 to 5 after midnight. */
export function settleByDaypart(hour: number, daypart: TimeExpression['daypart']): number {
  if (daypart === undefined || hour === 0 || hour > 12) return hour
  if (daypart === 'morning') return hour % 12
  if (daypart === 'night') return hour === 12 ? 0 : hour >= 6 ? hour + 12 : hour
  return hour === 12 ? 12 : hour + 12
}

/** The clock readings of an expression: none, one, or both halves of a 12-hour clock left open. */
export function readClocks(e: TimeExpression, policy: TimePolicy): ClockReading[] {
  if (e.hour === undefined) {
    if (e.minute !== undefined || e.second !== undefined || e.meridiem !== undefined)
      return refuse('invalid_value')
    if (e.daypart === undefined) return []
    return [{ hour: DAYPART_HOURS[e.daypart], minute: 0, second: 0, precision: 'daypart' }]
  }
  const precision: Precision =
    e.second !== undefined ? 'second' : e.minute !== undefined ? 'minute' : 'hour'
  const at = (hour: number, half?: 'am' | 'pm'): ClockReading => ({
    hour,
    minute: e.minute ?? 0,
    second: e.second ?? 0,
    precision,
    ...(half && { half }),
  })
  const h = e.hour
  if (e.meridiem !== undefined) {
    if (h < 1 || h > 12) return refuse('invalid_value')
    return [at((h % 12) + (e.meridiem === 'pm' ? 12 : 0))]
  }
  if (e.daypart !== undefined) return [at(settleByDaypart(h, e.daypart))]
  const count = resolveHourCount(
    h,
    false,
    false,
    e.clock24 === true,
    policy.hourCycle ?? 'ambiguous_12h',
  )
  if (count === 2) return [at(h % 12, 'am'), at((h % 12) + 12, 'pm')]
  return [at(h)]
}

/** A day's slot with a clock reading on it; hour 24 is the next day's midnight. */
export function attachClock(day: Slot, clock: ClockReading | undefined): Slot {
  if (!clock) return day
  const seconds = BigInt(clock.hour * 3600 + clock.minute * 60 + clock.second)
  const start = utcWall(utcNs(day.start) + seconds * (unitNs('second') ?? 0n))
  return { ...day, start, precision: clock.precision }
}

/** The date fields of an expression, the year with its era applied (`bce` N is 1 - N). */
export type DateFields = {
  year?: bigint
  century?: bigint
  decade?: bigint
  grouping?: { precision: Precision; index: number; south: boolean }
  month?: number
  week?: number
  day?: number
  weekday?: Weekday
  ordinal?: number
}

/** The period a whole cycle of the words repeats in, or `absolute` when a year, decade or century is given. */
export type Cycle = 'absolute' | 'year' | 'month' | 'week' | 'day'

export function readGrouping(e: TimeExpression, policy: TimePolicy): DateFields['grouping'] {
  const named = [
    e.season === undefined ? undefined : (['season', SEASONS.indexOf(e.season)] as const),
    e.quarter === undefined ? undefined : (['quarter', e.quarter - 1] as const),
    e.quadrimester === undefined ? undefined : (['quadrimester', e.quadrimester - 1] as const),
    e.semester === undefined ? undefined : (['semester', e.semester - 1] as const),
  ].filter((g) => g !== undefined)
  if (named.length > 1) return refuse('invalid_value')
  const [found] = named
  if (!found) return undefined
  const south = found[0] === 'season' && (e.hemisphere ?? policy.hemisphere) === 'south'
  return { precision: found[0], index: found[1], south }
}

const eraYear = (n: number, era: TimeExpression['era']): bigint => BigInt(era === 'bce' ? 1 - n : n)

/** The date fields read and checked: each finer field needs the ones it is counted in. */
export function readDateFields(e: TimeExpression, policy: TimePolicy): DateFields {
  const f: DateFields = {
    ...(e.year !== undefined && { year: eraYear(e.year, e.era) }),
    ...(e.century !== undefined && {
      century: e.era === 'bce' ? 1n - 100n * BigInt(e.century) : 100n * BigInt(e.century - 1) + 1n,
    }),
    ...(e.decade !== undefined && {
      decade: startOf(yearWall(eraYear(e.decade, e.era)), 'decade').year,
    }),
    grouping: readGrouping(e, policy),
    month: e.month,
    week: e.week,
    day: e.day,
    weekday: e.weekday,
    ordinal: e.ordinal,
  }
  const finer =
    f.grouping ?? f.month ?? f.week ?? f.day ?? (f.ordinal === undefined ? f.weekday : undefined)
  const placed = f.grouping !== undefined || f.month !== undefined
  if (f.week !== undefined && (placed || f.day !== undefined)) return refuse('invalid_value')
  if (f.grouping !== undefined && (f.month !== undefined || f.day !== undefined))
    return refuse('invalid_value')
  if (f.year === undefined && (f.decade ?? f.century) !== undefined && finer !== undefined)
    return refuse('invalid_value')
  if (f.year !== undefined && f.day !== undefined && f.month === undefined)
    return refuse('invalid_value')
  for (const [given, size] of [
    [f.decade, 'decade'],
    [f.century, 'century'],
  ] as const)
    if (
      f.year !== undefined &&
      given !== undefined &&
      startOf(yearWall(f.year), size).year !== given
    )
      return refuse('invalid_value')
  return f
}

/** Whether any date field is given. */
export const hasDateFields = (f: DateFields): boolean =>
  Object.values(f).some((v) => v !== undefined)

export function cycleOf(f: DateFields): Cycle {
  if (f.year !== undefined || f.decade !== undefined || f.century !== undefined) return 'absolute'
  if (f.month !== undefined || f.grouping !== undefined || f.week !== undefined) return 'year'
  if (f.day !== undefined || f.ordinal !== undefined) return 'month'
  return f.weekday === undefined ? 'day' : 'week'
}

/**
 * Apply a weekday to an already located period. On a day it must agree; on a week it selects
 * the day; on a longer period the ordinal counts from the first day or back from the last.
 */
export function selectDay(period: Slot | null, f: DateFields): Slot | null {
  if (period === null || f.weekday === undefined) return period
  const { weekday, ordinal } = f
  const first = daysOf(period.start)
  const asDay = (days: bigint): Slot => ({ ...period, start: dayWall(days), precision: 'day' })
  if (period.precision === 'day' || period.precision === 'week') {
    if (ordinal !== undefined) return refuse('invalid_value')
    if (period.precision === 'week') return asDay(first + BigInt(weekday - 1))
    return weekdayOfDays(first) === weekday ? period : null
  }
  if (ordinal === undefined) return refuse('invalid_value')
  const next = daysOf(periodFrom(period.start, period.precision).next)
  const from = civilFromDays(ordinal > 0 ? first - 1n : next)
  const date = toWeekday(
    { year: Number(from.year), month: from.month, day: from.day },
    weekday,
    ordinal,
  )
  const days = daysFromCivil({ year: BigInt(date.year), month: date.month, day: date.day })
  return days >= first && days < next ? asDay(days) : null
}

/** The fields filled into one month: its day, when that day exists. */
export function fillMonth(year: bigint, month: number, f: DateFields, zone: string): Slot | null {
  if (f.day === undefined)
    return { start: midnight({ year, month, day: 1 }), precision: 'month', zone }
  const day = f.day < 0 ? daysInMonth(year, month) + f.day + 1 : f.day
  if (!isDay({ year, month, day })) return null
  return { start: midnight({ year, month, day }), precision: 'day', zone }
}

/** An ISO week located by its first day. */
export const fillWeek = (monday: bigint, zone: string): Slot => ({
  start: dayWall(monday),
  precision: 'week',
  zone,
})

/** The fields filled into one year: an ISO week, a grouping, a month or a day; null when that year has none. */
export function fillYear(year: bigint, f: DateFields, zone: string): Slot | null {
  if (f.week !== undefined) {
    const monday = mondayOfWeek(year, f.week)
    return monday === null ? null : fillWeek(monday, zone)
  }
  if (f.grouping) {
    const { precision, index, south } = f.grouping
    const month = groupingMonth(precision, index, south)
    return { start: midnight({ year, month, day: 1 }), precision, zone, south }
  }
  if (f.month !== undefined) return fillMonth(year, f.month, f, zone)
  return { start: yearWall(year), precision: 'year', zone }
}

/** The slot of an absolute date: a year and what it holds, or a decade or century alone. */
function fillAbsolute(f: DateFields, zone: string): Slot | null {
  if (f.year !== undefined) return fillYear(f.year, f, zone)
  if (f.decade !== undefined) return { start: yearWall(f.decade), precision: 'decade', zone }
  return { start: yearWall(f.century ?? 1n), precision: 'century', zone }
}

/** The date the words name in the k-th cycle from the anchor's own (0), or null when that cycle has none. */
export function fillCycle(
  cycle: Cycle,
  k: number,
  anchor: Wall,
  f: DateFields,
  zone: string,
): Slot | null {
  const days = daysOf(anchor)
  switch (cycle) {
    case 'year':
      return fillYear(anchor.year + BigInt(k), f, zone)
    case 'month': {
      const { year, month } = addMonths(anchor.year, anchor.month, BigInt(k))
      return fillMonth(year, month, f, zone)
    }
    case 'week':
      return fillWeek(days - BigInt(weekdayOfDays(days) - 1) + 7n * BigInt(k), zone)
    case 'day':
      return { start: dayWall(days + BigInt(k)), precision: 'day', zone }
    default:
      return fillAbsolute(f, zone)
  }
}
