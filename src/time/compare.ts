import { durationKeyOf } from './duration.ts'
import { readPartial } from './partial.ts'
import { readPoint } from './point.ts'
import { isZonedPrecision, rankOf } from './precision.ts'
import type { CalendarPartial, LocatedTime, TimeInterval, TimePoint, TimeValue } from './shapes.ts'
import { rawNs, readContext, spanNs, type NsSpan } from './span.ts'

type Order = -1 | 0 | 1

const order = (a: bigint | number | string, b: bigint | number | string): Order =>
  a < b ? -1 : a > b ? 1 : 0
/** Absent first. */
const orderOptional = <T extends bigint | number | string>(
  a: T | undefined,
  b: T | undefined,
): Order => (a === undefined ? (b === undefined ? 0 : -1) : b === undefined ? 1 : order(a, b))
/** Null as the earliest start, or with `last` as the latest end. */
const orderEdge = (a: bigint | null, b: bigint | null, last: boolean): Order => {
  if (a === null || b === null) return a === b ? 0 : (a === null) === last ? 1 : -1
  return order(a, b)
}
const firstOf = (...orders: (() => Order)[]): Order => {
  for (const next of orders) {
    const result = next()
    if (result !== 0) return result
  }
  return 0
}

function samePoint(a: TimePoint, b: TimePoint, context: string | undefined): boolean {
  if (a.precision !== b.precision || !a.approx !== !b.approx) return false
  if (isZonedPrecision(a.precision)) {
    const x = rawNs(a, context)
    const y = rawNs(b, context)
    return x.start === y.start && x.end === y.end
  }
  readPoint(a)
  readPoint(b)
  return a.at === b.at && a.sigDigits === b.sigDigits
}

const sameEnd = (
  a: TimePoint | 'open',
  b: TimePoint | 'open',
  context: string | undefined,
): boolean => (a === 'open' || b === 'open' ? a === b : samePoint(a, b, context))

function sameInterval(a: TimeInterval, b: TimeInterval, context: string | undefined): boolean {
  if ('duration' in a || 'duration' in b) {
    if (!('duration' in a) || !('duration' in b)) return false
    const same = durationKeyOf(a.duration) === durationKeyOf(b.duration)
    return same && samePoint(a.start, b.start, context)
  }
  return sameEnd(a.start, b.start, context) && sameEnd(a.end, b.end, context)
}

function samePartial(a: CalendarPartial, b: CalendarPartial): boolean {
  readPartial(a)
  readPartial(b)
  return a.precision === b.precision && a.value === b.value
}

/**
 * Finer than a day: the same precision, `approx` and period. A day or coarser: the same precision, `at`,
 * `approx` and `sigDigits`, whatever the zone. An interval: the same form and parts.
 */
export function sameValue(a: TimeValue, b: TimeValue, contextZone?: string): boolean {
  const context = readContext(contextZone)
  if (a.kind === 'point' && b.kind === 'point') return samePoint(a, b, context)
  if (a.kind === 'interval' && b.kind === 'interval') return sameInterval(a, b, context)
  if (a.kind === 'partial' && b.kind === 'partial') return samePartial(a, b)
  return false
}

const spansOf = (a: LocatedTime, b: LocatedTime, contextZone?: string): [NsSpan, NsSpan] => {
  const context = readContext(contextZone)
  return [spanNs(a, context), spanNs(b, context)]
}

export function sameSpan(a: LocatedTime, b: LocatedTime, contextZone?: string): boolean {
  const [x, y] = spansOf(a, b, contextZone)
  return x.start === y.start && x.end === y.end
}

/** The two periods share an instant. */
export function overlaps(a: LocatedTime, b: LocatedTime, contextZone?: string): boolean {
  const [x, y] = spansOf(a, b, contextZone)
  const startsBefore = (start: bigint | null, end: bigint | null): boolean =>
    start === null || end === null || start < end
  return startsBefore(x.start, y.end) && startsBefore(y.start, x.end)
}

/** `a` ends at or before `b` starts. */
export function before(a: LocatedTime, b: LocatedTime, contextZone?: string): boolean {
  const [x, y] = spansOf(a, b, contextZone)
  return x.end !== null && y.start !== null && x.end <= y.start
}

/** `a` holds all of `b`. */
export function covers(a: LocatedTime, b: LocatedTime, contextZone?: string): boolean {
  const [x, y] = spansOf(a, b, contextZone)
  return orderEdge(x.start, y.start, false) <= 0 && orderEdge(y.end, x.end, true) <= 0
}

const FORMS = { point: 0, bounded: 1, lasting: 2 } as const
const formOf = (t: LocatedTime): number =>
  t.kind === 'point' ? FORMS.point : 'duration' in t ? FORMS.lasting : FORMS.bounded

const saidStart = (t: TimePoint | 'open', context: string | undefined): bigint | null =>
  t === 'open' ? null : rawNs(t, context).start

/** The stored parts of a point, compared once its period ties. */
const orderPointParts = (a: TimePoint, b: TimePoint): Order =>
  firstOf(
    () => order(a.approx ? 1 : 0, b.approx ? 1 : 0),
    () => order(rankOf(a.precision), rankOf(b.precision)),
    () => orderOptional(a.sigDigits, b.sigDigits),
    () => order(a.at, b.at),
    () => orderOptional(a.daypart, b.daypart),
    () => orderOptional(a.zone, b.zone),
  )

const orderEndParts = (
  a: TimePoint | 'open',
  b: TimePoint | 'open',
  context: string | undefined,
): Order => {
  if (a === 'open' || b === 'open') return a === b ? 0 : a === 'open' ? -1 : 1
  return firstOf(
    () => orderEdge(saidStart(a, context), saidStart(b, context), false),
    () => orderPointParts(a, b),
  )
}

function orderParts(a: LocatedTime, b: LocatedTime, context: string | undefined): Order {
  if (a.kind === 'point' && b.kind === 'point') return orderEndParts(a, b, context)
  if (a.kind === 'point' || b.kind === 'point') return 0
  const durationOf = (t: TimeInterval): string => ('duration' in t ? durationKeyOf(t.duration) : '')
  const endOf = (t: TimeInterval): TimePoint | 'open' => ('duration' in t ? 'open' : t.end)
  return firstOf(
    () => orderEndParts(a.start, b.start, context),
    () => orderEndParts(endOf(a), endOf(b), context),
    () => order(durationOf(a), durationOf(b)),
  )
}

const orderPartials = (a: CalendarPartial, b: CalendarPartial): Order => {
  const x = readPartial(a)
  const y = readPartial(b)
  return firstOf(
    () => order(x.month, y.month),
    () => orderOptional(x.day, y.day),
  )
}

/**
 * A total order: by the start of the period (an open start first), its end (an open end last), form,
 * the start as said, `approx`, precision, `sigDigits`, `at` and zone. Partials sort after located times.
 */
export function compareOrder(a: TimeValue, b: TimeValue, contextZone?: string): Order {
  const context = readContext(contextZone)
  if (a.kind === 'partial' || b.kind === 'partial') {
    if (a.kind === 'partial' && b.kind === 'partial') return orderPartials(a, b)
    return a.kind === 'partial' ? 1 : -1
  }
  const x = spanNs(a, context)
  const y = spanNs(b, context)
  return firstOf(
    () => orderEdge(x.start, y.start, false),
    () => orderEdge(x.end, y.end, true),
    () => order(formOf(a), formOf(b)),
    () => orderParts(a, b, context),
  )
}
