import { isClock, isDay } from './calendar.ts'
import { addCalendarParts, exactNsOf, parseDuration } from './duration.ts'
import { refuse } from './errors.ts'
import {
  fromNs,
  hasClock,
  placeWall,
  toCivil,
  toNs,
  wallOf,
  type CivilTime,
  type Instant,
  type Wall,
} from './instant.ts'
import { formatAt, isSouthern, periodFrom, readPoint, startOf, type ReadPoint } from './point.ts'
import { holdsPrecision, isClockPrecision, nextCoarser, Precision } from './precision.ts'
import type { TimePoint } from './shapes.ts'
import { anchorOf, placePeriod, readContext, zoneFor } from './span.ts'
import { formatOffset, isOffset, parseKnownZone } from './zone.ts'

const readPrecision = (precision: Precision): Precision =>
  Precision.safeParse(precision).success ? precision : refuse('invalid_value')

/** The point at a precision whose period starts at `start`, keeping a zone when it has one. */
export function pointAt(
  start: Wall,
  precision: Precision,
  zone: string | undefined,
  south = false,
): TimePoint {
  const { at, daypart } = formatAt(start, precision, south)
  return {
    kind: 'point',
    at,
    precision,
    ...(daypart !== undefined && { daypart }),
    ...(zone !== undefined && { zone }),
  }
}

function wallOfCivil(t: CivilTime): Wall {
  if (!Number.isSafeInteger(t.year)) return refuse('year_out_of_range')
  const clock = { hour: t.hour ?? 0, minute: t.minute ?? 0, second: t.second ?? 0, ns: t.ns ?? 0 }
  if (!isClock(clock)) return refuse('invalid_value')
  const day = { year: BigInt(t.year), month: t.month, day: t.day }
  if (!isDay(day)) return refuse('invalid_calendar_date')
  return { ...day, ...clock }
}

/** A wall clock as a clock precision reads it: placed in the zone by RFC 5545's rule, then read back. */
function onTheClock(wall: Wall, zone: string | undefined): Wall {
  if (zone === undefined) return refuse('missing_zone')
  if (!hasClock(wall.year)) return refuse('precision_mismatch')
  return wallOf(placeWall(wall, zone), zone)
}

/**
 * The zone a point worked out from an instant keeps: its own, unless placing the point's wall clock by
 * that zone's name lands on the first pass of a repeated stretch while the instant is on the second;
 * then the fixed offset in force at the instant, so the point holds the instant.
 */
function zoneHolding(ns: bigint, start: Wall, precision: Precision, zone: string): string {
  if (!isClockPrecision(precision) || isOffset(zone)) return zone
  const placed = placePeriod(periodFrom(start, precision), precision, zone)
  if (ns >= placed.start && ns < placed.end) return zone
  return formatOffset(toCivil(fromNs(ns), zone).offsetMinutes)
}

/** The point at `precision` holding the instant on the zone's wall clock, the instant kept on a repeated stretch's second pass. */
function pointOfInstant(ns: bigint, precision: Precision, zone: string): TimePoint {
  const wall = wallOf(ns, zone)
  if (isClockPrecision(precision) && !hasClock(wall.year)) return refuse('precision_mismatch')
  const start = startOf(wall, precision)
  return pointAt(start, precision, zoneHolding(ns, start, precision, zone))
}

/**
 * The point at `precision` holding a wall clock, placed on the zone's clock first when finer than a day
 * (RFC 5545's rule); `south` writes a season's southern code.
 */
export function pointOfWall(
  wall: Wall,
  precision: Precision,
  zone: string | undefined,
  south = false,
): TimePoint {
  const placed = isClockPrecision(precision) ? onTheClock(wall, zone) : wall
  const point = pointAt(startOf(placed, precision), precision, zone, south)
  readPoint(point)
  return point
}

/** The point at `precision` holding t on the zone's wall clock. */
export function toPoint(t: Instant | CivilTime, precision: Precision, zone?: string): TimePoint {
  const known = zone === undefined ? undefined : parseKnownZone(zone)
  readPrecision(precision)
  if ('sec' in t) {
    if (known === undefined) return refuse('missing_zone')
    const point = pointOfInstant(toNs(t), precision, known)
    readPoint(point)
    return point
  }
  return pointOfWall(wallOfCivil(t), precision, known)
}

/**
 * The point at a coarser precision holding the time's anchor, `approx` dropped. A target finer than the
 * time's effective precision, or shorter than the period it covers as said, is `precision_mismatch`.
 */
export function coarsen(p: TimePoint, target: Precision, contextZone?: string): TimePoint {
  const context = readContext(contextZone)
  const read = readPoint(p)
  readPrecision(target)
  const effective = p.approx ? nextCoarser(p.precision) : p.precision
  if (!holdsPrecision(target, effective)) return refuse('precision_mismatch')
  const period = periodFrom(startOf(anchorOf(p, read), target), target)
  // Lengths only: a floating time with no context is measured on UTC's clock, never placed there.
  const zone = read.zone ?? context ?? 'UTC'
  const said = placePeriod(read.period, p.precision, zone)
  const into = placePeriod(period, target, zone)
  if (into.end - into.start < said.end - said.start) return refuse('precision_mismatch')
  return pointAt(period.start, target, p.zone, isSouthern(p) && target === 'season')
}

/** Where a duration is added from: a year's written year, else the anchor. */
const addedFrom = (p: TimePoint, read: ReadPoint): Wall =>
  p.sigDigits !== undefined ? read.written : anchorOf(p, read)

/**
 * A duration added: its calendar parts on the wall clock (31 January plus P1M is 28 February), then
 * hours, minutes and seconds as exact time. A part finer than the time is `precision_mismatch`.
 */
export function addCalendarDuration(
  p: TimePoint,
  duration: string,
  contextZone?: string,
): TimePoint {
  const context = readContext(contextZone)
  const read = readPoint(p)
  const parts = parseDuration(duration)
  if (parts.finest === undefined) return p
  if (!holdsPrecision(parts.finest, p.precision)) return refuse('precision_mismatch')
  const wall = addCalendarParts(addedFrom(p, read), parts)
  if (isClockPrecision(p.precision)) {
    const zone = zoneFor(read, context)
    const moved = pointOfInstant(placeWall(wall, zone) + exactNsOf(parts), p.precision, zone)
    // The zone as the caller wrote it, unless the instant needed the fixed offset.
    const kept: TimePoint = {
      ...p,
      ...moved,
      zone: moved.zone === zone ? (p.zone ?? zone) : (moved.zone ?? zone),
    }
    readPoint(kept)
    return kept
  }
  const start = p.sigDigits !== undefined ? wall : startOf(wall, p.precision)
  const { at, daypart } = formatAt(start, p.precision, isSouthern(p))
  const moved: TimePoint = { ...p, at, ...(daypart !== undefined && { daypart }) }
  readPoint(moved)
  return moved
}
