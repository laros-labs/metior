import {
  addDays,
  daysFromCivil,
  weekdayOf as civilWeekday,
  weekdayOfDays,
  type CivilDate,
  type Weekday,
} from './calendar.ts'
import { refuse } from './errors.ts'
import { fromNs, hasClock, placeWall, toCivil, type Instant } from './instant.ts'
import { readPoint } from './point.ts'
import { isZonedPrecision } from './precision.ts'
import type { TimePoint } from './shapes.ts'
import { readContext, zoneFor } from './span.ts'

/** ISO 8601 weekday (Monday is 1) of a civil date, or of a TimePoint placed in its zone (or context zone). */
export function weekdayOf(d: CivilDate): Weekday
export function weekdayOf(p: TimePoint, contextZone?: string): Weekday
export function weekdayOf(d: CivilDate | TimePoint, contextZone?: string): Weekday {
  if (!('kind' in d)) return civilWeekday(d)
  const context = readContext(contextZone)
  const read = readPoint(d)
  if (!isZonedPrecision(d.precision) || !hasClock(read.period.start.year))
    return weekdayOfDays(daysFromCivil(read.period.start))
  const zone = zoneFor(read, context)
  const start = fromNs(placeWall(read.period.start, zone))
  const civil = toCivil(start, context ?? zone)
  return civilWeekday({ year: civil.year, month: civil.month, day: civil.day })
}

const isWeekday = (n: number): n is Weekday => Number.isInteger(n) && n >= 1 && n <= 7

/** The civil date of a day or an instant, the instant read on the zone's wall clock. */
function dateOf(from: Instant | CivilDate, zone: string | undefined): CivilDate {
  if (!('sec' in from)) return from
  if (zone === undefined) return refuse('missing_zone')
  const { year, month, day } = toCivil(from, zone)
  return { year, month, day }
}

/**
 * The |count|-th day of `weekday` strictly after `from` (count above zero) or strictly before it
 * (below zero), counted in whole calendar days; an instant is first its date in `zone`.
 */
export function toWeekday(
  from: Instant | CivilDate,
  weekday: Weekday,
  count: number,
  zone?: string,
): CivilDate {
  if (!Number.isSafeInteger(count) || count === 0 || !isWeekday(weekday))
    return refuse('invalid_value')
  const date = dateOf(from, zone)
  const today = civilWeekday(date)
  if (count > 0) return addDays(date, ((weekday - today + 6) % 7) + 1 + 7 * (count - 1))
  return addDays(date, -(((today - weekday + 6) % 7) + 1) + 7 * (count + 1))
}
