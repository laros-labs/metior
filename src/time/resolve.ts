import { formatDuration, parseDuration, parsePositiveDuration } from './duration.ts'
import { codeOf, refuse } from './errors.ts'
import {
  isDurationMod,
  TimeExpression,
  TimePolicySchema,
  type Assumption,
  type TimeCandidate,
  type TimeChoices,
  type TimePolicy,
  type TimeResolution,
} from './expression.ts'
import { fromNs, midnight, placeWall, toNs, wallOf, type Instant } from './instant.ts'
import { attachClock, daysOf, readClocks, type Slot } from './occurrence.ts'
import { dayWall, periodFrom, readPoint } from './point.ts'
import { pointOfWall, toPoint } from './points.ts'
import { finerOf, isClockPrecision, type Precision } from './precision.ts'
import {
  assume,
  joinAssumed,
  passAfter,
  orderCandidates,
  pointCandidates,
  type Context,
  type SlotCandidate,
} from './candidates.ts'
import { resolveSet } from './set.ts'
import type { LocatedTime, TimeInterval, TimePoint } from './shapes.ts'
import { checkInterval, rawSpan, spanNs } from './span.ts'
import { parseKnownZone } from './zone.ts'

const pointOf = (s: Slot): TimePoint => pointOfWall(s.start, s.precision, s.zone, s.south)

/** The precision a third of a period is written at: a decade's years, a quarter's months, a day's hours. */
const THIRDS_AT: Partial<Record<Precision, Precision>> = {
  millennium: 'century',
  century: 'decade',
  decade: 'year',
  semester: 'month',
  quadrimester: 'month',
  season: 'month',
  quarter: 'month',
  week: 'day',
  day: 'hour',
  daypart: 'hour',
  hour: 'minute',
  minute: 'second',
  second: 'millisecond',
}

/** START, MID or END: a year's months 1–4, 5–8, 9–12; a month's days 1–10, 11–20, 21–last; else a third of the period. */
function partOf(point: TimePoint, zone: string, third: number): TimeInterval {
  const s: Slot = { start: readPoint(point).period.start, precision: point.precision, zone }
  const ends = (start: Slot, end: Slot): TimeInterval => ({
    kind: 'interval',
    start: pointOf(start),
    end: pointOf(end),
  })
  if (s.precision === 'year') {
    const month = (m: number): Slot => ({
      ...s,
      start: midnight({ year: s.start.year, month: m, day: 1 }),
      precision: 'month',
    })
    return ends(month(third * 4 + 1), month(third * 4 + 4))
  }
  if (s.precision === 'month') {
    const first = daysOf(s.start)
    const last = daysOf(periodFrom(s.start, 'month').next) - 1n
    const day = (d: bigint): Slot => ({ ...s, start: dayWall(d), precision: 'day' })
    return ends(
      day(first + BigInt(third * 10)),
      day(third === 2 ? last : first + BigInt(third * 10 + 9)),
    )
  }
  const finer = THIRDS_AT[s.precision] ?? refuse('invalid_value')
  const span = rawSpan(point)
  const from = toNs(span.start)
  const size = toNs(span.end) - from
  const at = (ns: bigint) => toPoint(fromNs(ns), finer, s.zone)
  // A third's edge moves to the nearest edge of the finer periods, so mid-Q3 is August.
  const edge = (n: number): bigint => {
    const ns = from + (size * BigInt(n)) / 3n
    const { start, end } = rawSpan(at(ns), s.zone)
    return ns - toNs(start) <= toNs(end) - ns ? toNs(start) : toNs(end)
  }
  return { kind: 'interval', start: at(edge(third)), end: at(edge(third + 1) - 1n) }
}

/** The adjacent point contains the instant across the resolved period's boundary. */
function adjacent(
  point: TimePoint,
  zone: string,
  side: 'before' | 'after',
  south?: boolean,
): TimePoint {
  const { start, end } = spanNs(point, zone)
  const instant =
    side === 'before' ? (start ?? refuse('invalid_value')) - 1n : (end ?? refuse('invalid_value'))
  // An instant outside the clock's range is read on the calendar; southern seasons keep their codes.
  if (south && point.precision === 'season')
    return pointOfWall(wallOf(instant, zone), 'season', zone, true)
  return toPoint(fromNs(instant), point.precision, zone)
}

/** Apply the modifier to the point already resolved on its zone's wall clock. */
function applyMod(s: Slot, mod: TimeExpression['mod'], zone: string): LocatedTime {
  const point = pointOf(s)
  switch (mod) {
    case undefined:
      return point
    case 'APPROX':
      return { ...point, approx: true }
    case 'ON_OR_BEFORE':
      return { kind: 'interval', start: 'open', end: point }
    case 'BEFORE':
      return { kind: 'interval', start: 'open', end: adjacent(point, zone, 'before', s.south) }
    case 'ON_OR_AFTER':
      return { kind: 'interval', start: point, end: 'open' }
    case 'AFTER':
      return { kind: 'interval', start: adjacent(point, zone, 'after', s.south), end: 'open' }
    case 'START':
      return partOf(point, zone, 0)
    case 'MID':
      return partOf(point, zone, 1)
    case 'END':
      return partOf(point, zone, 2)
    default:
      return refuse('invalid_value')
  }
}

const startPointOf = (t: LocatedTime): TimePoint =>
  t.kind === 'point' ? t : t.start === 'open' ? refuse('invalid_value') : t.start
const endPointOf = (t: LocatedTime): TimePoint | 'open' =>
  t.kind === 'point' ? t : 'duration' in t ? refuse('invalid_value') : t.end

/** Choices of two ends together; where both made the same kind of choice, the start's stands. */
const joinChoices = (start: TimeChoices, end: TimeChoices): TimeChoices => ({ ...end, ...start })

/**
 * The fields that place an end's date, each with its rank: an end takes from the other end each one
 * ranked above its own finest (a clock alone takes them all), and no date is borrowed when the end locates its own relative period.
 */
const DATE_RANKS = {
  relation: 4,
  offset: 4,
  year: 4,
  century: 4,
  decade: 4,
  season: 3,
  hemisphere: 3,
  quarter: 3,
  quadrimester: 3,
  semester: 3,
  month: 3,
  week: 3,
  day: 2,
  weekday: 2,
} as const satisfies Partial<Record<keyof TimeExpression, number>>
type DateKey = keyof typeof DATE_RANKS
const DATE_KEYS = Object.keys(DATE_RANKS) as DateKey[]
const INHERITED_DATE_FIELDS = ['year', 'month', 'day'] as const
const SHARED = new Set(['type', 'mod', 'beginPoint', 'endPoint', 'duration', 'quant', 'freq'])

const isFloating = (e: TimeExpression): boolean =>
  e.offset !== undefined || e.relation !== undefined
/** The rank of the period, followed by the selectors within it. */
function finestRank(e: TimeExpression): number {
  const ranks = DATE_KEYS.filter(
    (k) => e[k] !== undefined && (k !== 'weekday' || e.ordinal === undefined),
  ).map((k) => DATE_RANKS[k])
  return ranks.length > 0 ? Math.min(...ranks) : e.ordinal === undefined ? 1 : 2
}

/**
 * One end with the zone, era and coarser date fields it omits taken from the other end.
 * @internal Shared by resolution and grounding.
 */
export function inheritRangeEnd(own: TimeExpression, other: TimeExpression): TimeExpression {
  const filled: TimeExpression = { ...own }
  if (own.zone === undefined && other.zone !== undefined) filled.zone = other.zone
  const bareWeekday =
    own.weekday !== undefined &&
    own.ordinal === undefined &&
    own.day === undefined &&
    own.week === undefined
  if (!isFloating(own) && !bareWeekday && own.decade === undefined && own.century === undefined) {
    const finest = finestRank(own)
    for (const k of INHERITED_DATE_FIELDS)
      if (own[k] === undefined && other[k] !== undefined && DATE_RANKS[k] > finest)
        filled[k] = other[k]
  }
  if (filled.year !== undefined && own.era === undefined && other.era !== undefined)
    filled.era = other.era
  return filled
}

/** Whether an end, by its own fields alone, names a date. */
const hasOwnDate = (e: Partial<TimeExpression>): boolean =>
  e.era !== undefined || DATE_KEYS.some((k) => e[k] !== undefined)

/** A clock end's stop: the last unit before it, at the finer precision of the two ends. */
function stopAt(end: TimePoint, start: TimePoint, zone: string): TimePoint {
  if (!isClockPrecision(end.precision) || end.precision === 'daypart') return end
  const precision = finerOf(end.precision, start.precision)
  return toPoint(fromNs(toNs(rawSpan(end, zone).start) - 1n), precision, end.zone ?? zone)
}

/**
 * A clock end on the start's date, on the first pass after the start as instants, else a day on; an
 * open half takes the first after the start.
 */
function clockEnd(end: TimeExpression, start: TimePoint, ctx: Context): SlotCandidate {
  const read = readPoint(start)
  const startNs = toNs(rawSpan(start, ctx.zone).start)
  const zone = end.zone ?? ctx.zone
  const options = readClocks(end, ctx.policy).map((clock) => {
    const on = (days: bigint) =>
      attachClock({ start: dayWall(days), precision: 'day', zone }, clock)
    const slot = passAfter(on(daysOf(read.written)), startNs) ?? on(daysOf(read.written) + 1n)
    return { slot, choices: clock.half ? { hour_half: clock.half } : {} }
  })
  const [first, ...rest] = options
  if (!first) return refuse('invalid_value')
  const at = (s: Slot) => placeWall(s.start, s.zone)
  const best = rest.reduce((b, o) => (at(o.slot) < at(b.slot) ? o : b), first)
  return rest.length > 0 ? { ...best, assumed: [assume('end_half', 'first_after_start')] } : best
}

/** A range: each start with each end that is not before it; only inverted pairs is `inverted_interval`. */
function resolveRange(e: TimeExpression, ctx: Context): TimeCandidate[] {
  if (!e.beginPoint || !e.endPoint) return refuse('invalid_value')
  if (e.mod !== undefined && e.mod !== 'APPROX') return refuse('invalid_value')
  const shared = Object.fromEntries(Object.entries(e).filter(([k]) => !SHARED.has(k)))
  const begin = inheritRangeEnd({ ...shared, ...e.beginPoint }, { ...shared, ...e.endPoint })
  const end = inheritRangeEnd({ ...shared, ...e.endPoint }, { ...shared, ...e.beginPoint })
  // A clock-only end, or a clock-only start beside a dated end, puts the two on one date and rolls the end past midnight.
  // The start counts as dated by its own fields or the top level's, never by those it takes from the end.
  const beginDated = hasOwnDate(e.beginPoint) || hasOwnDate(shared)
  const endDated = hasOwnDate(e.endPoint)
  const onStartDay = end.hour !== undefined && (!endDated || !beginDated)
  const ranged = !beginDated && endDated ? [assume('range_date', 'start')] : []
  const found: TimeCandidate[] = []
  let inverted = false
  for (const b of resolveLocated(begin, ctx)) {
    const startPoint = startPointOf(b.value)
    const clock = onStartDay ? clockEnd(end, startPoint, ctx) : undefined
    const ends: TimeCandidate[] = clock
      ? [{ value: pointOf(clock.slot), choices: clock.choices, assumed: clock.assumed ?? [] }]
      : resolveLocated(end, ctx)
    for (const x of ends) {
      const endPoint = endPointOf(x.value)
      const value: TimeInterval = {
        kind: 'interval',
        start: b.value.kind === 'point' ? b.value : b.value.start,
        end: endPoint === 'open' ? 'open' : stopAt(endPoint, startPoint, ctx.zone),
      }
      const marked = e.mod === 'APPROX' ? approxEnds(value) : value
      if (codeOf(() => checkInterval(marked)) === 'inverted_interval') {
        inverted = true
        continue
      }
      found.push({
        value: marked,
        choices: joinChoices(b.choices, x.choices),
        assumed: joinAssumed(b.assumed, x.assumed, ranged),
      })
    }
  }
  if (found.length === 0 && inverted) return refuse('inverted_interval')
  return found
}

function approxEnds(t: TimeInterval): TimeInterval {
  if ('duration' in t) return { ...t, start: { ...t.start, approx: true } }
  const mark = (p: TimePoint | 'open') => (p === 'open' ? p : { ...p, approx: true as const })
  return { kind: 'interval', start: mark(t.start), end: mark(t.end) }
}

/** The context read in the expression's own zone: its anchor on that zone's wall clock. */
function inZone(ctx: Context, zone: string): Context {
  const known = parseKnownZone(zone)
  return { ...ctx, zone: known, anchor: wallOf(ctx.anchorNs, known) }
}

/** A point, or with `duration` the interval it starts. */
function resolveLocated(e: TimeExpression, ctx: Context): TimeCandidate[] {
  if (e.beginPoint !== undefined || e.endPoint !== undefined) return resolveRange(e, ctx)
  const own = e.zone === undefined ? ctx : inZone(ctx, e.zone)
  const found = pointCandidates(e, own)
  if (e.duration === undefined) {
    const parted = e.mod === 'START' || e.mod === 'MID' || e.mod === 'END'
    const byMod = parted ? [assume('part_bounds', 'thirds')] : []
    return found.map(({ slot, choices, assumed }) => ({
      value: applyMod(slot, e.mod, own.zone),
      choices,
      assumed: joinAssumed(assumed, byMod),
    }))
  }
  if (e.mod !== undefined && e.mod !== 'APPROX') return refuse('invalid_value')
  const duration = formatDuration(parsePositiveDuration(e.duration))
  return found.map(({ slot, choices, assumed }) => ({
    value: {
      kind: 'interval',
      start: e.mod === 'APPROX' ? { ...pointOf(slot), approx: true } : pointOf(slot),
      duration,
    },
    choices,
    assumed: joinAssumed(assumed),
  }))
}

/** The year a two-digit year names: the one with those digits from the anchor's year − 80 to + 19. */
function windowYear(digits: number, anchorYear: number): number {
  const from = anchorYear - 80
  return from + ((((digits - from) % 100) + 100) % 100)
}

/** The expression with each two-digit year read by the century window, and whether one was. */
function readYearDigits(
  e: TimeExpression,
  anchorNs: bigint,
  zone: string,
): { expr: TimeExpression; windowed: boolean } {
  const own = e.zone === undefined ? zone : parseKnownZone(e.zone)
  const { yearDigits, ...rest } = e
  const expr: TimeExpression = rest
  let windowed = false
  if (yearDigits !== undefined && e.year !== undefined) {
    expr.year = windowYear(e.year, Number(wallOf(anchorNs, own).year))
    windowed = true
  }
  for (const k of ['beginPoint', 'endPoint'] as const) {
    const point = e[k]
    if (point === undefined) continue
    const read = readYearDigits(point, anchorNs, own)
    expr[k] = read.expr
    windowed ||= read.windowed
  }
  return { expr, windowed }
}

const CENTURY: Assumption = { key: 'century', value: 'window_80_20' }
const withCentury = <T>(cs: TimeCandidate<T>[]): TimeCandidate<T>[] =>
  cs.map((c) => ({ ...c, assumed: joinAssumed(c.assumed, [CENTURY]) }))

/**
 * Every time the words can name from `anchor` in `zone`, by ISO 24617-1's fields: points and
 * intervals, a duration, a repeating plan, or a repeat with no place; never one picked where the policy leaves a choice.
 */
export function toTimes(
  expr: TimeExpression,
  anchor: Instant,
  zone: string,
  policy?: TimePolicy,
): TimeResolution {
  const e = TimeExpression.safeParse(expr)
  const p = TimePolicySchema.safeParse(policy ?? {})
  if (!e.success || !p.success) return refuse('invalid_value')
  const known = parseKnownZone(zone)
  const anchorNs = toNs(anchor)
  const ctx: Context = { zone: known, anchorNs, anchor: wallOf(anchorNs, known), policy: p.data }
  if (e.data.zone !== undefined) parseKnownZone(e.data.zone)
  const { expr: t, windowed } = readYearDigits(e.data, anchorNs, known)
  if (t.type === 'DURATION') {
    const bare = Object.keys(t).every((k) => k === 'type' || k === 'mod' || k === 'duration')
    if (t.duration === undefined || !bare) return refuse('invalid_value')
    const duration = formatDuration(parseDuration(t.duration))
    return { status: 'duration', duration, ...(isDurationMod(t.mod) && { mod: t.mod }) }
  }
  if (t.type === 'SET') {
    const own = t.zone === undefined ? ctx : inZone(ctx, t.zone)
    const set = resolveSet(t, own, (period) => resolveLocated(period, own))
    return set.status === 'recurrence' && windowed
      ? { ...set, candidates: withCentury(set.candidates) }
      : set
  }
  const located = orderCandidates(resolveLocated(t, ctx), (v) => v, known)
  const candidates = windowed ? withCentury(located) : located
  return candidates.length > 0 ? { status: 'ok', candidates } : refuse('invalid_calendar_date')
}
