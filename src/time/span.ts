import {
  addCalendarParts,
  exactNsOf,
  parsePositiveDuration,
  type DurationParts,
} from './duration.ts'
import { refuse } from './errors.ts'
import { fromNs, placeWall, utcNs, type Instant, type Wall } from './instant.ts'
import {
  blockStart,
  periodFrom,
  readPoint,
  yearWall,
  sigStep,
  startOf,
  unitNs,
  type Period,
  type ReadPoint,
} from './point.ts'
import { nextCoarser, type Precision } from './precision.ts'
import type { LocatedTime, TimeInterval, TimePoint } from './shapes.ts'
import { parseKnownZone } from './zone.ts'

/** Half-open exact instants; null is an open end. */
export type Span = { start: Instant | null; end: Instant | null }
/** A span in nanoseconds since the epoch, as the comparisons work on it. */
export type NsSpan = { start: bigint | null; end: bigint | null }
type Bounded = { start: bigint; end: bigint }

/** A context zone, checked when given: every function that takes a zone refuses a bad one. */
export const readContext = (contextZone?: string): string | undefined =>
  contextZone === undefined ? undefined : parseKnownZone(contextZone)

/** The zone a point is placed in: its own, else the context's; nothing defaults to UTC. */
export const zoneFor = (read: ReadPoint, context: string | undefined): string =>
  read.zone ?? context ?? refuse('missing_zone')

/** A period placed on the timeline; one that lies inside a skipped stretch lasts one unit from its start. */
export function placePeriod(period: Period, precision: Precision, zone: string): Bounded {
  const start = placeWall(period.start, zone)
  const end = placeWall(period.next, zone)
  if (end > start) return { start, end }
  return { start, end: start + (unitNs(precision) ?? utcNs(period.next) - utcNs(period.start)) }
}

/** The period a point covers as said, before `approx` widens it. */
export const rawNs = (p: TimePoint, context: string | undefined): Bounded => {
  const read = readPoint(p)
  return placePeriod(read.period, p.precision, zoneFor(read, context))
}

const MYRIAD = 10_000n

const THREE_DAYS: DurationParts = {
  sign: 1,
  years: 0n,
  months: 0n,
  weeks: 0n,
  days: 3n,
  timeNs: 0n,
}

/** Where a point is anchored when it moves to another precision: its period's start as said, a week's Thursday. */
export const anchorOf = (p: TimePoint, read: ReadPoint): Wall =>
  p.precision === 'week' ? addCalendarParts(read.period.start, THREE_DAYS) : read.period.start

/** The period around a point: the hull of its own and the next coarser one holding its anchor. */
function aroundNs(p: TimePoint, context: string | undefined): Bounded {
  const read = readPoint(p)
  const zone = zoneFor(read, context)
  const raw = placePeriod(read.period, p.precision, zone)
  if (p.sigDigits !== undefined) {
    const year = read.written.year
    const half = (sigStep(year, p.sigDigits) * 10n) / 2n
    return placePeriod({ start: yearWall(year - half), next: yearWall(year + half) }, 'year', zone)
  }
  const anchor = anchorOf(p, read)
  const coarser = nextCoarser(p.precision)
  const around =
    p.precision === 'millennium'
      ? {
          start: yearWall(blockStart(anchor.year, MYRIAD)),
          next: yearWall(blockStart(anchor.year, MYRIAD) + MYRIAD),
        }
      : periodFrom(startOf(anchor, coarser), coarser)
  const wide = placePeriod(around, coarser, zone)
  return { start: min(raw.start, wide.start), end: max(raw.end, wide.end) }
}

const min = (a: bigint, b: bigint): bigint => (a < b ? a : b)
const max = (a: bigint, b: bigint): bigint => (a > b ? a : b)

const pointNs = (p: TimePoint, context: string | undefined): Bounded =>
  p.approx ? aroundNs(p, context) : rawNs(p, context)

/** Where a start plus a duration ends: its calendar parts on the wall clock, then exact time. */
function endAfter(start: TimePoint, parts: DurationParts, context: string | undefined): bigint {
  const read = readPoint(start)
  const zone = zoneFor(read, context)
  return placeWall(addCalendarParts(read.period.start, parts), zone) + exactNsOf(parts)
}

/** A start after its end is `inverted_interval`; a duration must be above zero. */
function checkEnds(t: TimeInterval, context: string | undefined): void {
  if ('duration' in t) {
    parsePositiveDuration(t.duration)
    return
  }
  if (t.start === 'open' || t.end === 'open') return
  if (rawNs(t.start, context).start >= rawNs(t.end, context).end) refuse('inverted_interval')
}

/** An interval's shape, checked where no context zone is known: a floating end takes the other end's zone. */
export function checkInterval(t: TimeInterval): void {
  const ends = 'duration' in t ? [t.start] : [t.start, t.end]
  for (const end of ends) if (end !== 'open') readPoint(end)
  const zoned = ends.find((end): end is TimePoint => end !== 'open' && end.zone !== undefined)
  checkEnds(t, zoned?.zone ?? 'UTC')
}

/** The period a time covers, in nanoseconds: `approx` widened, an interval's ends at their precision. */
export function spanNs(t: LocatedTime, context: string | undefined): NsSpan {
  if (t.kind === 'point') return pointNs(t, context)
  checkEnds(t, context)
  if ('duration' in t) {
    const start = pointNs(t.start, context)
    const end = endAfter(t.start, parsePositiveDuration(t.duration), context)
    return { start: start.start, end: max(end, t.start.approx ? start.end : end) }
  }
  return {
    start: t.start === 'open' ? null : pointNs(t.start, context).start,
    end: t.end === 'open' ? null : pointNs(t.end, context).end,
  }
}

/** The period a point covers as said, at its precision on its zone's (or the context zone's) wall clock. */
export function rawSpan(p: TimePoint, contextZone?: string): { start: Instant; end: Instant } {
  const { start, end } = rawNs(p, readContext(contextZone))
  return { start: fromNs(start), end: fromNs(end) }
}

/** The period a time counts as: its whole period at its precision, widened when approximate. */
export function effectiveSpan(t: LocatedTime, contextZone?: string): Span {
  const { start, end } = spanNs(t, readContext(contextZone))
  return { start: start === null ? null : fromNs(start), end: end === null ? null : fromNs(end) }
}
