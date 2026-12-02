import { addMonths, weekdayOfDays } from './calendar.ts'
import { refuse } from './errors.ts'
import { compareOrder } from './compare.ts'
import type {
  Assumption,
  TimeCandidate,
  TimeChoices,
  TimeExpression,
  TimePolicy,
} from './expression.ts'
import type { TimeValue } from './shapes.ts'
import { fromNs, midnight, placeWall, placeWallLast, toCivil, type Wall } from './instant.ts'
import { isClockPrecision } from './precision.ts'
import { formatOffset } from './zone.ts'
import {
  attachClock,
  cycleOf,
  daysOf,
  fillCycle,
  fillMonth,
  fillWeek,
  fillYear,
  hasDateFields,
  isBefore,
  readClocks,
  readDateFields,
  selectDay,
  SEARCH_LIMIT,
  type ClockReading,
  type Cycle,
  type DateFields,
  type Slot,
} from './occurrence.ts'
import { dayWall, periodFrom, readPoint, shiftDecade, startOf, unitNs, yearWall } from './point.ts'
import { toPoint } from './points.ts'

/** Where and when the words were said, and how the caller settles what they leave open. */
export type Context = { zone: string; anchorNs: bigint; anchor: Wall; policy: TimePolicy }
export type SlotCandidate = { slot: Slot; choices: TimeChoices; assumed?: Assumption[] }

/** Assumptions, one per key, sorted by key. */
export function joinAssumed(...lists: (readonly Assumption[] | undefined)[]): Assumption[] {
  const byKey = new Map<string, Assumption>()
  for (const list of lists) for (const a of list ?? []) if (!byKey.has(a.key)) byKey.set(a.key, a)
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

export const assume = (key: Assumption['key'], value: string): Assumption => ({ key, value })

/** The defaults the expression's own fields take, whatever its candidates: a season's hemisphere and months, a week's first day, an elapsed offset's minute. */
export function assumedBy(e: TimeExpression, ctx: Context): Assumption[] {
  const found: Assumption[] = []
  if (e.season !== undefined || e.offset?.unit === 'season') {
    found.push(assume('season_bounds', 'months'))
    if (e.hemisphere === undefined && ctx.policy.hemisphere === undefined)
      found.push(assume('hemisphere', 'north'))
  }
  const weekRelation = e.relation !== undefined && e.offset?.unit === 'week'
  // A relation counts the weekday by the week only when no coarser period takes the relation.
  const coarser = (
    ['month', 'week', 'season', 'quarter', 'quadrimester', 'semester'] as const
  ).some((k) => e[k] !== undefined)
  const weekdayRelation =
    e.offset === undefined &&
    !coarser &&
    e.weekday !== undefined &&
    (e.relation === 'this' || e.relation === 'next')
  if (weekRelation || weekdayRelation) found.push(assume('week_start', 'monday'))
  if (e.offset?.unit === 'minute' || e.offset?.unit === 'hour')
    found.push(assume('offset_precision', 'minute'))
  return found
}

/** A clock on a period coarser than a day lands on its first day: that is assumed, and on a week, that a week starts on Monday. */
function assumedByClock(datePrecision: string | undefined, clocks: number): Assumption[] {
  if (clocks === 0 || datePrecision === undefined || datePrecision === 'day') return []
  const first = assume('day_in_period', 'first')
  return datePrecision === 'week' ? [first, assume('week_start', 'monday')] : [first]
}

const ELAPSED = new Set(['second', 'minute', 'hour'])
const sameDay = (a: Wall, b: Wall): boolean => daysOf(a) === daysOf(b)
const nextOf = (s: Slot): Wall => periodFrom(s.start, s.precision).next

/** The first k in a walk whose slot passes `test`, with that slot. */
function findSlot(
  ks: Iterable<number>,
  slotAt: (k: number) => Slot | null,
  test: (s: Slot) => boolean,
): { k: number; slot: Slot } | null {
  for (const k of ks) {
    const slot = slotAt(k)
    if (slot && test(slot)) return { k, slot }
  }
  return null
}

function* range(from: number, to: number): Generator<number> {
  const step = from <= to ? 1 : -1
  for (let k = from; step > 0 ? k <= to : k >= to; k += step) yield k
}

/** The elapsed offset: exact time from the anchor, at the second for seconds, else at the minute. */
function elapsedOffset(e: TimeExpression, ctx: Context): SlotCandidate[] {
  const { unit, count } = e.offset ?? refuse('invalid_value')
  const precision = unit === 'second' ? 'second' : 'minute'
  const ns = ctx.anchorNs + BigInt(count) * (unitNs(unit) ?? 0n)
  const point = toPoint(fromNs(ns), precision, ctx.zone)
  const slot: Slot = {
    start: readPoint(point).period.start,
    precision,
    zone: point.zone ?? ctx.zone,
  }
  return [{ slot, choices: {} }]
}

/** The months per grouping come from the period's calendar boundaries. */
function shiftPeriod(start: Wall, precision: Slot['precision'], count: bigint): Wall {
  if (precision === 'decade') return yearWall(shiftDecade(start.year, count))
  const next = periodFrom(start, precision).next
  const months = (next.year - start.year) * 12n + BigInt(next.month - start.month)
  return midnight({ ...addMonths(start.year, start.month, months * count), day: 1 })
}

/** Locate a calendar offset and fill finer date fields. Ordinals and clocks are applied afterward. */
function offsetBase(e: TimeExpression, f: DateFields, ctx: Context): Slot | null {
  const { unit, count } = e.offset ?? refuse('invalid_value')
  const { anchor, zone } = ctx
  const { weekday: _weekday, ordinal: _ordinal, ...date } = f
  const n = BigInt(count)
  const finer = (...allowed: (keyof DateFields)[]) => {
    if (
      (Object.keys(date) as (keyof typeof date)[]).some(
        (k) => date[k] !== undefined && !allowed.includes(k),
      )
    )
      refuse('invalid_value')
  }
  switch (unit) {
    case 'second':
    case 'minute':
    case 'hour':
      return refuse('invalid_value')
    case 'day':
      finer()
      return { start: dayWall(daysOf(anchor) + n), precision: 'day', zone }
    case 'week': {
      const days = daysOf(anchor) + 7n * n
      if (e.relation === undefined) {
        finer()
        return { start: dayWall(days), precision: 'day', zone }
      }
      finer()
      return fillWeek(days - BigInt(weekdayOfDays(days) - 1), zone)
    }
    case 'month': {
      finer('day')
      const { year, month } = addMonths(anchor.year, anchor.month, n)
      return fillMonth(year, month, f, zone)
    }
    case 'year':
      finer('grouping', 'month', 'week', 'day')
      if (f.day !== undefined && f.month === undefined) return refuse('invalid_value')
      return fillYear(anchor.year + n, f, zone)
    default: {
      finer()
      const south = unit === 'season' && (e.hemisphere ?? ctx.policy.hemisphere) === 'south'
      const start = shiftPeriod(startOf(anchor, unit, south), unit, n)
      return { start, precision: unit, zone, south }
    }
  }
}

/** The relation's pick among the cycles: this one, the last one wholly before the anchor's, or the next wholly after it. */
function byRelation(
  e: TimeExpression,
  cycle: Cycle,
  slotAt: (k: number) => Slot | null,
  ctx: Context,
  select: (slot: Slot) => Slot | null,
): { k: number; choices: TimeChoices }[] {
  if (e.relation === 'this') {
    const previous = slotAt(-1)
    const holding =
      previous && !isBefore(ctx.anchor, previous.start) && isBefore(ctx.anchor, nextOf(previous))
    return [{ k: holding ? -1 : 0, choices: {} }]
  }
  const direction = e.relation === 'last' ? -1 : 1
  const first = findSlot(range(0, direction * SEARCH_LIMIT), slotAt, () => true)?.slot
  if (!first) return refuse('invalid_calendar_date')
  const { precision, south } = first
  const own = periodFrom(startOf(ctx.anchor, precision, south), precision)
  const selectable = (k: number): Slot | null => {
    const slot = slotAt(k)
    return slot && select(slot) ? slot : null
  }
  if (e.relation === 'last') {
    const found = findSlot(
      range(0, -SEARCH_LIMIT),
      selectable,
      (s) => !isBefore(own.start, nextOf(s)),
    )
    return found ? [{ k: found.k, choices: {} }] : refuse('invalid_calendar_date')
  }
  const found = findSlot(range(0, SEARCH_LIMIT), selectable, (s) => !isBefore(s.start, own.next))
  if (!found) return refuse('invalid_calendar_date')
  const key = cycle === 'week' ? 'next_weekday' : 'next_period'
  if (found.k !== 0 || (cycle !== 'week' && cycle !== 'year')) return [{ k: found.k, choices: {} }]
  const later = findSlot(range(1, SEARCH_LIMIT), selectable, () => true)
  const [near, far] =
    key === 'next_weekday' ? ['coming', 'following_week'] : ['this_year', 'next_year']
  const wanted = (key === 'next_weekday' ? ctx.policy.nextWeekday : ctx.policy.nextPeriod) ?? 'both'
  const picks = [{ k: 0, choices: { [key]: near } }]
  if (later) picks.push({ k: later.k, choices: { [key]: far } })
  return picks.filter((p) => wanted === 'both' || p.choices[key] === wanted)
}

/** The occurrences ahead of the anchor (the first starting after it) and behind it (the last starting at or before it). */
function byDirection(slotAt: (k: number) => Slot | null, ctx: Context): SlotCandidate[] {
  const direction = ctx.policy.direction ?? 'both'
  const found: SlotCandidate[] = []
  const tag = (slot: Slot, side: 'ahead' | 'behind'): SlotCandidate => ({
    slot,
    choices: { day_occurrence: sameDay(slot.start, ctx.anchor) ? 'today' : side },
  })
  if (direction !== 'ahead') {
    const behind = findSlot(
      range(1, -SEARCH_LIMIT),
      slotAt,
      (s) => placeWall(s.start, s.zone) <= ctx.anchorNs,
    )
    if (behind) found.push(tag(behind.slot, 'behind'))
  }
  if (direction !== 'behind') {
    const ahead = findSlot(
      range(-1, SEARCH_LIMIT),
      slotAt,
      (s) => passAfter(s, ctx.anchorNs) !== null,
    )
    const slot = ahead && passAfter(ahead.slot, ctx.anchorNs)
    if (slot) found.push(tag(slot, 'ahead'))
  }
  return found.length > 0 ? found : refuse('invalid_calendar_date')
}

/**
 * The slot on its first pass after an instant: where its zone places it, or on a repeated stretch the
 * second pass, held by that pass's offset; null when neither is.
 */
export function passAfter(s: Slot, afterNs: bigint): Slot | null {
  if (placeWall(s.start, s.zone) > afterNs) return s
  if (!isClockPrecision(s.precision)) return null
  const later = placeWallLast(s.start, s.zone)
  if (later <= afterNs) return null
  return { ...s, zone: formatOffset(toCivil(fromNs(later), s.zone).offsetMinutes) }
}

/** A weekday alone on the anchor's own weekday, with no clock: today, a week on, or both, by policy. */
function onAnchorWeekday(slotAt: (k: number) => Slot | null, ctx: Context): SlotCandidate[] {
  const wanted = ctx.policy.bareWeekdayOnAnchor ?? 'both'
  const picks: SlotCandidate[] = []
  const today = slotAt(0)
  const next = slotAt(1)
  if (wanted !== 'next' && today) picks.push({ slot: today, choices: { day_occurrence: 'today' } })
  if (wanted !== 'today' && next) picks.push({ slot: next, choices: { day_occurrence: 'next' } })
  return picks
}

/** The candidates of one clock reading (or of none) for words without a calendar offset. */
function forReading(
  e: TimeExpression,
  f: DateFields,
  cycle: Cycle,
  clock: ClockReading | undefined,
  ctx: Context,
): SlotCandidate[] {
  const baseAt = (k: number) => fillCycle(cycle, k, ctx.anchor, f, ctx.zone)
  const select = (slot: Slot | null) => selectDay(slot, f)
  const dateAt = (k: number) => select(baseAt(k))
  const fullAt = (k: number) => {
    const date = dateAt(k)
    return date && attachClock(date, clock)
  }
  if (cycle === 'absolute') {
    const slot = fullAt(0) ?? refuse('invalid_calendar_date')
    return [{ slot, choices: {} }]
  }
  if (e.relation !== undefined) {
    const periodAt = cycle === 'day' ? fullAt : f.ordinal === undefined ? dateAt : baseAt
    const picks = byRelation(
      e,
      cycle,
      periodAt,
      ctx,
      f.ordinal === undefined ? (slot) => slot : select,
    )
    return picks.map(({ k, choices }) => ({
      slot: fullAt(k) ?? refuse('invalid_calendar_date'),
      choices,
    }))
  }
  if (cycle === 'day') return [{ slot: fullAt(0) ?? refuse('invalid_value'), choices: {} }]
  const onAnchor = cycle === 'week' && f.weekday === weekdayOfDays(daysOf(ctx.anchor))
  if (onAnchor && !clock) return onAnchorWeekday(dateAt, ctx)
  return byDirection(fullAt, ctx)
}

const withHalf = (c: SlotCandidate, clock: ClockReading | undefined): SlotCandidate =>
  clock?.half ? { ...c, choices: { ...c.choices, hour_half: clock.half } } : c

/** Every point the words can name from the anchor, before any `mod`, each with the choices that made it. */
export function pointCandidates(e: TimeExpression, ctx: Context): SlotCandidate[] {
  const f = readDateFields(e, ctx.policy)
  const clocks = readClocks(e, ctx.policy)
  const own = assumedBy(e, ctx)
  const withOwn = (c: SlotCandidate, more: Assumption[] = []): SlotCandidate => ({
    ...c,
    assumed: joinAssumed(c.assumed, own, more),
  })
  if (e.offset !== undefined) {
    if (ELAPSED.has(e.offset.unit)) {
      if (hasDateFields(f) || clocks.length > 0) return refuse('invalid_value')
      return elapsedOffset(e, ctx).map((c) => withOwn(c))
    }
    const base = selectDay(offsetBase(e, f, ctx), f) ?? refuse('invalid_calendar_date')
    const byClock = assumedByClock(base.precision, clocks.length)
    const readings = clocks.length > 0 ? clocks : [undefined]
    return readings.map((clock) =>
      withOwn(withHalf({ slot: attachClock(base, clock), choices: {} }, clock), byClock),
    )
  }
  if (
    f.ordinal !== undefined &&
    (f.year ?? f.decade ?? f.century ?? f.month ?? f.grouping) === undefined
  )
    return refuse('invalid_value')
  const cycle = cycleOf(f)
  if (
    e.relation !== undefined &&
    (cycle === 'absolute' || (cycle === 'day' && clocks.length === 0))
  )
    return refuse('invalid_value')
  if (cycle === 'day' && clocks.length === 0) return refuse('invalid_value')
  const readings = clocks.length > 0 ? clocks : [undefined]
  const precision =
    cycle === 'absolute' ||
    f.month !== undefined ||
    f.grouping !== undefined ||
    f.week !== undefined
      ? selectDay(fillCycle(cycle, 0, ctx.anchor, f, ctx.zone), f)?.precision
      : undefined
  const byClock = assumedByClock(precision, clocks.length)
  return readings.flatMap((clock) =>
    forReading(e, f, cycle, clock, ctx).map((c) => withOwn(withHalf(c, clock), byClock)),
  )
}

/** Candidates in `compareOrder` of the time each places, each value once. */
export function orderCandidates<T>(
  found: TimeCandidate<T>[],
  placeOf: (value: T) => TimeValue,
  zone: string,
): TimeCandidate<T>[] {
  const seen = new Set<string>()
  return [...found]
    .sort((a, b) => compareOrder(placeOf(a.value), placeOf(b.value), zone))
    .filter((c) => {
      const key = JSON.stringify(c.value)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
}
