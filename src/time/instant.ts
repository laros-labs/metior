import { Temporal } from 'temporal-polyfill'
import {
  civilFromDays,
  daysFromCivil,
  floorDiv,
  floorMod,
  isClock,
  padNumber,
  validateDay,
  type CivilDate,
} from './calendar.ts'
import { refuse } from './errors.ts'
import { rankOf, type Precision } from './precision.ts'
import { parseKnownZone, parseOffset } from './zone.ts'

/** An exact instant: whole seconds since 1970-01-01T00:00Z, and 0 <= ns < 1e9. */
export type Instant = { sec: bigint; ns: number }
/** An input: the parts a time names. */
export type CivilTime = CivilDate & { hour?: number; minute?: number; second?: number; ns?: number }
/** An output: a whole wall clock and the zone's offset there, in minutes east of UTC. */
export type CivilClock = Required<CivilTime> & { offsetMinutes: number }

/** A wall clock whose year may lie past what a number holds exactly. */
export type Wall = {
  year: bigint
  month: number
  day: number
  hour: number
  minute: number
  second: number
  ns: number
}

const NS_PER_SECOND = 1_000_000_000n
export const NS_PER_DAY = 86_400n * NS_PER_SECOND
const NS_PER_MS = 1_000_000n
/** Past this year either side no zone's clock runs: times there are whole days, on UTC's calendar. */
export const CLOCK_YEARS = 270_000n

export const hasClock = (year: bigint): boolean => year >= -CLOCK_YEARS && year <= CLOCK_YEARS

export const midnight = (day: { year: bigint; month: number; day: number }): Wall => ({
  ...day,
  hour: 0,
  minute: 0,
  second: 0,
  ns: 0,
})

/** An instant as nanoseconds since the epoch; an instant that is not one is `invalid_instant`. */
export function toNs(i: Instant): bigint {
  const valid =
    typeof i?.sec === 'bigint' && Number.isInteger(i.ns) && i.ns >= 0 && i.ns < 1_000_000_000
  if (!valid) return refuse('invalid_instant')
  return i.sec * NS_PER_SECOND + BigInt(i.ns)
}

export const fromNs = (ns: bigint): Instant => ({
  sec: floorDiv(ns, NS_PER_SECOND),
  ns: Number(floorMod(ns, NS_PER_SECOND)),
})

const timeNs = (w: Wall): bigint =>
  BigInt(w.hour * 3600 + w.minute * 60 + w.second) * NS_PER_SECOND + BigInt(w.ns)

/** A wall clock read as if it were UTC's: the arithmetic of a calendar with no clock change. */
export const utcNs = (w: Wall): bigint => daysFromCivil(w) * NS_PER_DAY + timeNs(w)

const plainOf = (w: Wall): Temporal.PlainDateTime =>
  new Temporal.PlainDateTime(
    Number(w.year),
    w.month,
    w.day,
    w.hour,
    w.minute,
    w.second,
    Math.floor(w.ns / 1e6),
    Math.floor(w.ns / 1e3) % 1000,
    w.ns % 1000,
  )

/**
 * The instant of a wall clock in a zone, by RFC 5545: a clock that occurs twice is its first
 * occurrence, one that does not occur is read with the offset before the gap.
 */
export function placeWall(w: Wall, zone: string): bigint {
  if (!hasClock(w.year)) return utcNs(w)
  // Source: https://tc39.es/proposal-temporal/docs/plaindatetime.html#toZonedDateTime ('compatible' is RFC 5545's rule)
  return plainOf(w).toZonedDateTime(zone, { disambiguation: 'compatible' }).epochNanoseconds
}

/** The last instant a wall clock names in a zone: a repeated stretch's second pass, else where `placeWall` puts it. */
export function placeWallLast(w: Wall, zone: string): bigint {
  if (!hasClock(w.year)) return utcNs(w)
  return plainOf(w).toZonedDateTime(zone, { disambiguation: 'later' }).epochNanoseconds
}

/** The wall clock of nanoseconds since the epoch on UTC's calendar. */
export const utcWall = (ns: bigint): Wall => {
  const days = floorDiv(ns, NS_PER_DAY)
  const rest = Number(ns - days * NS_PER_DAY)
  const seconds = Math.floor(rest / 1e9)
  return {
    ...civilFromDays(days),
    hour: Math.floor(seconds / 3600),
    minute: Math.floor(seconds / 60) % 60,
    second: seconds % 60,
    ns: rest % 1e9,
  }
}

function zonedOf(ns: bigint, zone: string): Temporal.ZonedDateTime {
  try {
    return Temporal.Instant.fromEpochNanoseconds(ns).toZonedDateTimeISO(zone)
  } catch (error) {
    if (error instanceof RangeError) return refuse('year_out_of_range')
    throw error
  }
}

const wallOfZoned = (z: Temporal.ZonedDateTime): Wall => ({
  year: BigInt(z.year),
  month: z.month,
  day: z.day,
  hour: z.hour,
  minute: z.minute,
  second: z.second,
  ns: z.millisecond * 1e6 + z.microsecond * 1e3 + z.nanosecond,
})

/** The wall clock of an instant in a zone; past the years a clock runs, UTC's calendar, as placeWall reads it. */
export function wallOf(ns: bigint, zone: string): Wall {
  const utc = utcWall(ns)
  return hasClock(utc.year) ? wallOfZoned(zonedOf(ns, zone)) : utc
}

/**
 * Whole days, weeks, months or years from one instant to another on a zone's wall clock, signed and
 * truncated toward zero, as Temporal's `until` counts them with that unit as both largest and smallest.
 */
export function countCalendarUnits(
  from: Instant,
  to: Instant,
  unit: 'day' | 'week' | 'month' | 'year',
  zone: string,
): bigint {
  const known = parseKnownZone(zone)
  const start = zonedOf(toNs(from), known).toPlainDateTime()
  const end = zonedOf(toNs(to), known).toPlainDateTime()
  // Source: https://tc39.es/proposal-temporal/docs/plaindatetime.html#until
  const counted = start.until(end, { largestUnit: unit, smallestUnit: unit, roundingMode: 'trunc' })
  return BigInt(counted[`${unit}s`])
}

/** A year as ISO 8601 writes it: four digits for 0000 to 9999, else a sign and at least six. */
export const formatYear = (year: bigint): string =>
  year >= 0n && year <= 9999n
    ? padNumber(year, 4)
    : `${year < 0n ? '-' : '+'}${padNumber(year < 0n ? -year : year, 6)}`

export const formatDay = (d: { year: bigint; month: number; day: number }): string =>
  `${formatYear(d.year)}-${padNumber(d.month)}-${padNumber(d.day)}`

/** The fraction digits a precision finer than a second writes. */
export const FRACTION_DIGITS: Partial<Record<Precision, number>> = {
  millisecond: 3,
  microsecond: 6,
  nanosecond: 9,
}

/** A wall clock's time of day at a precision: hh, hh:mm, hh:mm:ss or with 3, 6 or 9 fraction digits. */
export function formatClock(w: Wall, precision: Precision): string {
  if (precision === 'hour') return padNumber(w.hour)
  const minutes = `${padNumber(w.hour)}:${padNumber(w.minute)}`
  if (precision === 'minute') return minutes
  const digits = FRACTION_DIGITS[precision]
  const seconds = `${minutes}:${padNumber(w.second)}`
  return digits ? `${seconds}.${padNumber(w.ns, 9).slice(0, digits)}` : seconds
}

/** ISO 8601 with the zone's offset at that instant; omitted precision writes the shortest exact form. */
export function formatInstant(i: Instant, zone: string, precision?: Precision): string {
  const z = zonedOf(toNs(i), parseKnownZone(zone))
  const w = wallOfZoned(z)
  let clock: string
  if (precision === undefined) {
    clock =
      w.ns !== 0
        ? `${formatClock(w, 'second')}.${padNumber(w.ns, 9).replace(/0+$/, '')}`
        : formatClock(w, w.second === 0 ? 'minute' : 'second')
  } else {
    const fine = rankOf(precision) <= rankOf('second')
    clock = fine ? formatClock(w, precision) : formatClock(w, w.second === 0 ? 'minute' : 'second')
  }
  return `${formatDay(w)}T${clock}${z.offset}`
}

/** Floored to the millisecond; `year_out_of_range` past what a number holds exactly. */
export function toEpochMs(i: Instant): number {
  const ms = floorDiv(toNs(i), NS_PER_MS)
  const safe = BigInt(Number.MAX_SAFE_INTEGER)
  return ms > safe || ms < -safe ? refuse('year_out_of_range') : Number(ms)
}

/** `invalid_instant` for a number that is not a whole, finite millisecond. */
export function fromEpochMs(ms: number): Instant {
  if (!Number.isInteger(ms)) return refuse('invalid_instant')
  return fromNs(BigInt(ms) * NS_PER_MS)
}

/** The wall clock of the instant in the zone, with the zone's offset there. */
export function toCivil(i: Instant, zone: string): CivilClock {
  const z = zonedOf(toNs(i), parseKnownZone(zone))
  const w = wallOfZoned(z)
  return { ...w, year: z.year, offsetMinutes: z.offsetNanoseconds / 60e9 }
}

const INSTANT =
  /^(\d{4}|[+-]\d{6})(?:-(\d{2})(?:-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:[.,](\d+))?)?([Zz]|[+-][\d:]{1,5})?)?)?)?$/
/** No instant's text is longer, so a longer one is refused before the pattern reads it. */
const MAX_INSTANT_LENGTH = 48

/** Minutes east of UTC of an instant's written offset, by the one offset grammar; `invalid_instant` else. */
const writtenOffset = (text: string): number => parseOffset(text) ?? refuse('invalid_instant')

/** The written parts of an instant's text, checked against the grammar; the day's existence is not checked here. */
function readWritten(text: string): { wall: Wall; offset?: string } {
  const parts = text.length <= MAX_INSTANT_LENGTH ? INSTANT.exec(text) : null
  if (!parts || parts[1] === '-000000') return refuse('invalid_instant')
  const [
    ,
    year = '',
    month = '01',
    day = '01',
    hour = '00',
    minute = '00',
    second = '00',
    fraction = '',
    offset,
  ] = parts
  if (fraction.length > 9) return refuse('invalid_instant')
  const wall: Wall = {
    year: BigInt(year),
    month: Number(month),
    day: Number(day),
    hour: Number(hour),
    minute: Number(minute),
    second: Number(second),
    ns: Number(fraction.padEnd(9, '0')),
  }
  const grammar = validateDay(wall) !== 'out_of_range' && isClock(wall)
  return grammar ? { wall, offset } : refuse('invalid_instant')
}

function zonedWall(wall: Wall, zone: string): bigint {
  try {
    return plainOf(wall).toZonedDateTime(zone, { disambiguation: 'compatible' }).epochNanoseconds
  } catch (error) {
    if (error instanceof RangeError) return refuse('year_out_of_range')
    throw error
  }
}

/**
 * ISO 8601: with "Z", "z" or an offset, that instant; a date alone, or a time with no offset, on the
 * zone's wall clock by RFC 5545's rule.
 */
export function parseInstant(text: string, zone?: string): Instant {
  const known = zone === undefined ? undefined : parseKnownZone(zone)
  const { wall, offset } = readWritten(typeof text === 'string' ? text : '')
  if (validateDay(wall) !== null) return refuse('invalid_calendar_date')
  if (offset !== undefined) {
    const ns = utcNs(wall) - BigInt(writtenOffset(offset)) * 60n * NS_PER_SECOND
    // An instant past Temporal's range has no wall clock in any zone.
    zonedOf(ns, 'UTC')
    return fromNs(ns)
  }
  if (known === undefined) return refuse('missing_zone')
  return fromNs(zonedWall(wall, known))
}
