import { toTimesStatus } from '../metior.rules.canon.ts'
import { assume, assumedBy, joinAssumed, orderCandidates, type Context } from './candidates.ts'
import { formatDuration, parsePositiveDuration } from './duration.ts'
import { refuse } from './errors.ts'
import type {
  Assumption,
  TimeCandidate,
  TimeChoices,
  TimeExpression,
  TimeResolution,
} from './expression.ts'
import { formatClock, formatDay, placeWall, utcWall, wallOf, type Wall } from './instant.ts'
import { attachClock, daysOf, readClocks, readGrouping, type ClockReading } from './occurrence.ts'
import { dayWall, groupingMonths, startOf, unitNs } from './point.ts'
import { pointAt } from './points.ts'
import { finerOf, isClockPrecision, type Precision } from './precision.ts'
import { checkRecurrence, findOccurrence } from './recurrence.ts'
import { WEEKDAYS } from './rule.ts'
import type { LocatedTime, Recurrence, TimePoint } from './shapes.ts'
import { spanNs } from './span.ts'

/** Locates a period as a point or range is located: one candidate per reading. */
export type Locate = (e: TimeExpression) => TimeCandidate[]

const FREQ_OF_PART = [
  ['years', 'YEARLY'],
  ['months', 'MONTHLY'],
  ['weeks', 'WEEKLY'],
  ['days', 'DAILY'],
] as const
/** The start precision a repeat faster than daily needs. */
const START_OF_FREQ: Partial<Record<string, Precision>> = { HOURLY: 'hour', MINUTELY: 'minute' }

/** A repeat's length as RFC 5545's FREQ and INTERVAL: one date part, or a time part in whole hours or whole minutes. */
function frequencyOf(duration: string): { freq: string; interval: bigint } {
  const parts = parsePositiveDuration(duration)
  const given = FREQ_OF_PART.filter(([part]) => parts[part] !== 0n)
  if (given.length === 1 && parts.timeNs === 0n) {
    const [[part, freq]] = given as [(typeof FREQ_OF_PART)[number]]
    return { freq, interval: parts[part] }
  }
  const hour = unitNs('hour') ?? 1n
  const minute = unitNs('minute') ?? 1n
  if (given.length > 0 || parts.timeNs % minute !== 0n) return refuse('invalid_value')
  return parts.timeNs % hour === 0n
    ? { freq: 'HOURLY', interval: parts.timeNs / hour }
    : { freq: 'MINUTELY', interval: parts.timeNs / minute }
}

/** The fields that place a repeat's occurrences; a repeat with none of them and a `freq` has no single rule. */
const SPECIFIC = [
  'month',
  'day',
  'weekday',
  'weekdays',
  'ordinal',
  'hour',
  'minute',
  'second',
  'daypart',
  'times',
] as const
/** The fields that locate the period a repeat runs in once, by the date rules of a point or range. */
const LOCATING = [
  'year',
  'era',
  'century',
  'decade',
  'week',
  'relation',
  'offset',
  'beginPoint',
  'endPoint',
] as const
const PERIOD = [
  ...LOCATING,
  'month',
  'season',
  'hemisphere',
  'quarter',
  'quadrimester',
  'semester',
] as const
const CLOCK_KEYS = ['hour', 'minute', 'second', 'meridiem', 'clock24', 'daypart'] as const
/** The fields one of `times` may hold: a clock, read by rule (2). */
const TIME_KEYS = new Set<string>(['type', ...CLOCK_KEYS])

/** One reading of a repeat's clocks: none, its one clock, or one per `times`, with the halves it chose. */
type Clocks = { clocks: ClockReading[]; choices: TimeChoices }

/** Each open half doubles the readings; past this many, the caller asks which halves. */
const MAX_OPEN_HALVES = 4

/** A plan's `times`, identical entries once. */
function uniqueTimes(t: TimeExpression): TimeExpression[] | undefined {
  const keyOf = (time: TimeExpression) => JSON.stringify(Object.entries(time).sort())
  return t.times?.filter((time, at, all) => all.findIndex((x) => keyOf(x) === keyOf(time)) === at)
}

function readSetClocks(t: TimeExpression, ctx: Context): Clocks[] {
  const times = uniqueTimes(t)
  if (times === undefined) {
    const one = readClocks(t, ctx.policy)
    if (one.length === 0) return [{ clocks: [], choices: {} }]
    return one.map((c) => ({ clocks: [c], choices: c.half ? { hour_half: c.half } : {} }))
  }
  if (CLOCK_KEYS.some((k) => t[k] !== undefined)) return refuse('invalid_value')
  const each = times.map((time) => {
    if (Object.keys(time).some((k) => !TIME_KEYS.has(k)) || time.hour === 24)
      return refuse('invalid_value')
    const readings = readClocks(time, ctx.policy)
    return readings.length > 0 ? readings : refuse('invalid_value')
  })
  if (each.filter((readings) => readings.length > 1).length > MAX_OPEN_HALVES)
    return refuse('invalid_value')
  const combos = each.reduce<ClockReading[][]>(
    (found, readings) => found.flatMap((clocks) => readings.map((r) => [...clocks, r])),
    [[]],
  )
  const open = each.some((readings) => readings.length > 1)
  const halfOf = (c: ClockReading): string => c.half ?? (c.hour < 12 ? 'am' : 'pm')
  return combos.map((clocks) => ({
    clocks,
    choices: open ? { hour_half: clocks.map(halfOf).join(',') } : {},
  }))
}

/** BYHOUR and BYMINUTE of several clocks, which one rule crosses: every hour with every minute. */
function timesParts(t: TimeExpression, clocks: ClockReading[]): string[] {
  if (t.times === undefined) return []
  const hours = [...new Set(clocks.map((c) => c.hour))].sort((a, b) => a - b)
  const minutes = [...new Set(clocks.map((c) => c.minute))].sort((a, b) => a - b)
  const pairs = new Set(clocks.map((c) => `${c.hour}:${c.minute}`))
  if (pairs.size !== hours.length * minutes.length) return refuse('invalid_value')
  const byMinute = t.times.some((time) => time.minute !== undefined)
  return [`BYHOUR=${hours.join(',')}`, byMinute ? `BYMINUTE=${minutes.join(',')}` : '']
}

/** FREQ from the fields alone: weekdays WEEKLY (an n-th one, or a day, monthly or in a month yearly), a month YEARLY, a clock DAILY. */
function cycleFreq(t: TimeExpression, months: number[], clocked: boolean, bounds?: Bounds): string {
  const weekly = t.weekday !== undefined || t.weekdays !== undefined
  if (weekly && t.ordinal === undefined && t.day === undefined) return 'WEEKLY'
  // An n-th weekday counts in the period named: a month or grouping, else a year, else each month.
  const yearly = months.length > 0 || (t.ordinal !== undefined && bounds?.precision === 'year')
  if (weekly || t.day !== undefined || months.length > 0) return yearly ? 'YEARLY' : 'MONTHLY'
  return clocked ? 'DAILY' : refuse('invalid_value')
}

/** The period a repeat's cycle is, when it is coarser than a day. */
const PERIOD_OF_FREQ: Partial<Record<string, Precision>> = {
  WEEKLY: 'week',
  MONTHLY: 'month',
  YEARLY: 'year',
}
const PLACING_DAYS = ['day', 'weekday', 'weekdays', 'ordinal'] as const

/** The fewest times a weekday occurs in any month, so an n-th one up to it always falls in the month counted from. */
const WEEKDAYS_IN_EVERY_MONTH = 4

/**
 * BYMONTH and BYDAY of a plan's days. An n-th weekday counts in its period: in a month, a numbered BYDAY;
 * in a year or a grouping inside one, BYSETPOS over it; RFC 5545 counts in calendar years, so a grouping
 * that crosses one (northern winter) counts from its first month, or its last for a negative n.
 */
function dayParts(
  t: TimeExpression,
  freq: string,
  months: number[],
  clocks: number,
): { months: number[]; parts: string[] } {
  if (t.weekdays !== undefined) {
    const days = [...new Set(t.weekdays)].sort((a, b) => a - b)
    return { months, parts: [`BYDAY=${days.map((d) => WEEKDAYS[d - 1]).join(',')}`] }
  }
  if (t.weekday === undefined) return { months, parts: [] }
  const code = WEEKDAYS[t.weekday - 1] ?? refuse('invalid_value')
  const n = t.ordinal
  if (n === undefined) return { months, parts: [`BYDAY=${code}`] }
  if (freq === 'MONTHLY' || (freq === 'YEARLY' && months.length === 1))
    return { months, parts: [`BYDAY=${n}${code}`] }
  if (freq !== 'YEARLY') return refuse('invalid_value')
  const [first, last] = [months[0], months.at(-1)]
  if (first === undefined || last === undefined || first <= last)
    return { months, parts: [`BYDAY=${code}`, `BYSETPOS=${positionsOf(n, clocks).join(',')}`] }
  if (Math.abs(n) > WEEKDAYS_IN_EVERY_MONTH) return refuse('invalid_value')
  return { months: [n > 0 ? first : last], parts: [`BYDAY=${n}${code}`] }
}

/** BYSETPOS counts each occurrence, so with k clocks a day the n-th day is positions (n−1)k+1 to nk, mirrored from the end. */
function positionsOf(n: number, clocks: number): number[] {
  const from = (Math.abs(n) - 1) * clocks + 1
  const positions = Array.from({ length: clocks }, (_, i) => from + i)
  return n > 0 ? positions : positions.map((p) => -p).sort((a, b) => a - b)
}

/** The period a repeat runs in: its first wall clock and the midnight after its last day. */
type Bounds = { from: Wall; end: Wall; precision?: Precision }

const MONTH_PERIODS: ReadonlySet<Precision> = new Set([
  'month',
  'season',
  'quarter',
  'quadrimester',
  'semester',
])

/** A located month or grouping carries its months into the RRULE, however it was named. */
function monthsOfBounds(bounds: Bounds | undefined): number[] | undefined {
  if (bounds?.precision === undefined || !MONTH_PERIODS.has(bounds.precision)) return undefined
  const { from, end } = bounds
  const count = Number((end.year - from.year) * 12n) + end.month - from.month
  return Array.from({ length: count }, (_, i) => ((from.month - 1 + i) % 12) + 1)
}

function boundsOf(value: LocatedTime, zone: string): Bounds {
  const ends: (TimePoint | 'open')[] =
    value.kind === 'point'
      ? [value]
      : 'duration' in value
        ? [value.start]
        : [value.start, value.end]
  if (ends.some((p) => p === 'open' || isClockPrecision(p.precision)))
    return refuse('invalid_value')
  const { start, end } = spanNs(value, zone)
  if (start === null || end === null) return refuse('invalid_value')
  return {
    from: wallOf(start, zone),
    end: dayWall(daysOf(wallOf(end - 1n, zone)) + 1n),
    precision: value.kind === 'point' ? value.precision : undefined,
  }
}

/** UNTIL at a period's last day: a DATE beside a start at day, else that day's end in the zone, in UTC. */
function untilOf(end: Wall, precision: Precision, zone: string): string {
  if (precision === 'day') return formatDay(dayWall(daysOf(end) - 1n)).replaceAll('-', '')
  const stop = utcWall(placeWall(end, zone) - (unitNs('second') ?? 1n))
  return `${formatDay(stop).replaceAll('-', '')}T${formatClock(stop, 'second').replaceAll(':', '')}Z`
}

/** Where the rule's walk starts: `from` itself, or its day at the one clock, or at midnight when `times` set the clocks. */
function walkStart(from: Wall, clocks: ClockReading[], zone: string, timed: boolean): Wall {
  const day = dayWall(daysOf(from))
  const [clock] = clocks
  if (timed) return day
  return clock ? attachClock({ start: day, precision: 'day', zone }, clock).start : from
}

const isSpecific = (t: TimeExpression): boolean => SPECIFIC.some((k) => t[k] !== undefined)

/**
 * A SET: an RFC 5545 plan from its first occurrence not ended at the anchor, or inside the period
 * its fields locate up to that period's last day, or a repeat with no place.
 */
export function resolveSet(t: TimeExpression, ctx: Context, locate: Locate): TimeResolution {
  if (t.mod !== undefined) return refuse('invalid_value')
  const located = LOCATING.some((k) => t[k] !== undefined)
  const grouping = readGrouping(t, ctx.policy)
  if (grouping && t.month !== undefined) return refuse('invalid_value')
  if (
    toTimesStatus('set', t.freq !== undefined, isSpecific(t)) === 'unlocated_set' &&
    t.freq !== undefined
  ) {
    if (t.duration === undefined || located || grouping) return refuse('invalid_value')
    const period = formatDuration(parsePositiveDuration(t.duration))
    return { status: 'unlocated_set', period, ...(t.quant && { quant: t.quant }), freq: t.freq }
  }
  if (t.freq !== undefined && t.freq !== `${uniqueTimes(t)?.length ?? 1}X`)
    return refuse('invalid_value')
  const readings = readSetClocks(t, ctx)
  const clocks = readings.flatMap((r) => r.clocks)
  if (clocks.some((c) => c.precision === 'daypart' || c.precision === 'second'))
    return refuse('invalid_value')
  const named =
    t.month !== undefined
      ? [t.month]
      : grouping
        ? groupingMonths(grouping.precision, grouping.index, grouping.south)
        : []
  const cadence = t.duration === undefined ? undefined : frequencyOf(t.duration)
  const clockPrecision: Precision | undefined =
    t.times === undefined
      ? clocks[0]?.precision
      : t.times.some((time) => time.minute !== undefined)
        ? 'minute'
        : 'hour'
  const periods: { bounds?: Bounds; choices: TimeChoices; assumed: Assumption[] }[] = located
    ? locate({
        type: 'DATE',
        ...Object.fromEntries(PERIOD.flatMap((k) => (t[k] === undefined ? [] : [[k, t[k]]]))),
      }).map((c) => ({
        bounds: boundsOf(c.value, ctx.zone),
        choices: c.choices,
        assumed: c.assumed,
      }))
    : [{ choices: {}, assumed: [{ key: 'plan_start', value: 'anchor' }] }]
  const candidates: TimeCandidate<Recurrence>[] = []
  for (const { bounds, choices, assumed } of periods) {
    const boundedMonths = monthsOfBounds(bounds)
    const monthsInPeriod = boundedMonths ?? named
    const { freq, interval } = cadence ?? {
      freq: cycleFreq(t, monthsInPeriod, clocks.length > 0, bounds),
      interval: 1n,
    }
    const firstDay =
      !PLACING_DAYS.some((k) => t[k] !== undefined) &&
      (PERIOD_OF_FREQ[freq] !== undefined || monthsInPeriod.length > 0)
    const dayMonths = firstDay && freq === 'YEARLY' ? monthsInPeriod.slice(0, 1) : monthsInPeriod
    const byFreq = START_OF_FREQ[freq] ?? 'day'
    const precision = clockPrecision === undefined ? byFreq : finerOf(clockPrecision, byFreq)
    const cycle = firstDay ? PERIOD_OF_FREQ[freq] : undefined
    const own = joinAssumed(
      assumedBy(t, ctx),
      firstDay ? [assume('day_in_period', 'first')] : [],
      cycle === 'week' && !located ? [assume('week_start', 'monday')] : [],
    )
    for (const reading of readings) {
      const clockCount = new Set(reading.clocks.map((c) => `${c.hour}:${c.minute}`)).size
      // Halves that resolve two times onto one clock make a plan fewer times a day than `freq` says.
      if (
        t.freq !== undefined &&
        t.times !== undefined &&
        clockCount < (uniqueTimes(t)?.length ?? 0)
      )
        continue
      const days = dayParts(t, freq, dayMonths, Math.max(clockCount, 1))
      const months = [...days.months].sort((a, b) => a - b)
      const rule = [
        `FREQ=${freq}`,
        interval === 1n ? '' : `INTERVAL=${interval}`,
        months.length > 0 ? `BYMONTH=${months.join(',')}` : '',
        t.day === undefined ? '' : `BYMONTHDAY=${t.day}`,
        ...days.parts,
        ...timesParts(t, reading.clocks),
        bounds ? `UNTIL=${untilOf(bounds.end, precision, ctx.zone)}` : '',
      ]
        .filter(Boolean)
        .join(';')
      const from = bounds?.from ?? startOf(ctx.anchor, precision)
      // An unbounded plan on its period's first day is walked from the anchor's period, so the next one's first day follows.
      const day = bounds || cycle === undefined ? from : startOf(ctx.anchor, cycle)
      const start = walkStart(day, reading.clocks, ctx.zone, t.times !== undefined)
      // Unbounded, the first occurrence whose period, by the span rule, has not ended at the anchor (walked from a day early, as placing moves a clock by less).
      const first = bounds
        ? findOccurrence(rule, start, from, bounds.end)
        : findOccurrence(
            rule,
            start,
            dayWall(daysOf(from) - 1n),
            undefined,
            (wall) =>
              (spanNs(pointAt(wall, precision, ctx.zone), ctx.zone).end ?? 0n) > ctx.anchorNs,
          )
      if (!first) continue
      // The start keeps the wall clock the rule walks, so a skipped first clock moves that one day alone.
      const value: Recurrence = {
        kind: 'recurrence',
        rule,
        start: pointAt(first, precision, ctx.zone),
      }
      checkRecurrence(value)
      candidates.push({
        value,
        choices: { ...choices, ...reading.choices },
        assumed: joinAssumed(own, assumed),
      })
    }
  }
  if (candidates.length === 0) return refuse('invalid_calendar_date')
  return { status: 'recurrence', candidates: orderCandidates(candidates, (v) => v.start, ctx.zone) }
}
