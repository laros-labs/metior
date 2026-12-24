import { RRuleTemporal } from 'rrule-temporal'
import { Temporal } from 'temporal-polyfill'
import { ruleUnitFromFreq } from '../metior.rules.canon.ts'
import type { RruleFreq } from '../metior.types.canon.ts'
import {
  addCalendarParts,
  durationKeyOf,
  exactNsOf,
  parsePositiveDuration,
  type DurationParts,
} from './duration.ts'
import { refuse, TimeError } from './errors.ts'
import { daysFromCivil, type Day } from './calendar.ts'
import {
  CLOCK_YEARS,
  fromNs,
  hasClock,
  midnight,
  NS_PER_DAY,
  placeWall,
  toNs,
  utcNs,
  utcWall,
  wallOf,
  type Instant,
  type Wall,
} from './instant.ts'
import { readPoint } from './point.ts'
import { finerOf, type Precision } from './precision.ts'
import { normalRule, readUntil } from './rule.ts'
import type { Recurrence } from './shapes.ts'
import { isOffset } from './zone.ts'

/** Years a plan starts in: RFC 5545's four-digit years, from year 1. */
const FIRST_YEAR = 1n
const LAST_YEAR = 9999n
/** The most occurrences one expansion lists, earliest first; the next page starts after the last. */
const OCCURRENCE_LIMIT = 500
const START_PRECISIONS = new Set(['day', 'hour', 'minute'])
/** Steps in a row with no occurrence after which a walk stops, so no stored plan can hang a read. */
const MAX_EMPTY_STEPS = 10_000
/** Temporal's clock-running bounds as UTC wall-clock instants; outside them no zone's clock runs. */
const MIN_CLOCK_NS = utcNs(midnight({ year: -CLOCK_YEARS, month: 1, day: 1 }))
const MAX_CLOCK_NS = utcNs(midnight({ year: CLOCK_YEARS + 1n, month: 1, day: 1 }))

/** A plan's UNTIL, inclusive: a UTC DATE-TIME bounds each occurrence's instant, a DATE its wall-clock date. */
type Until = { instant: bigint } | { day: bigint }

type Plan = {
  rule: string
  wall: Wall
  zone: string
  duration?: DurationParts
  count?: number
  until?: Until
}

/**
 * The plan's UNTIL in the form RFC 5545 § 3.3.10 requires beside a start with a zone: a UTC DATE-TIME
 * for a start at hour or minute, a DATE for a start at day; any other is `invalid_rrule`.
 */
function readPlanUntil(rule: string, timed: boolean): Until | undefined {
  const value = partOf(rule, 'UNTIL')
  if (value === undefined) return undefined
  const until = readUntil(value) ?? refuse('invalid_rrule')
  const day: Day = { year: BigInt(until.year), month: until.month, day: until.day }
  if (!timed)
    return until.time === undefined ? { day: daysFromCivil(day) } : refuse('invalid_rrule')
  if (until.time?.utc !== true) return refuse('invalid_rrule')
  const { hour, minute, second } = until.time
  return { instant: utcNs({ ...day, hour, minute, second, ns: 0 }) }
}

/** A start as a point: an unknown zone is `invalid_zone`, and every other start metior cannot read `invalid_value`. */
function readStart(start: Recurrence['start']): ReturnType<typeof readPoint> {
  try {
    return readPoint(start)
  } catch (error) {
    if (error instanceof TimeError && error.code !== 'invalid_zone') return refuse('invalid_value')
    throw error
  }
}

/** A plan read and checked: a start at day, hour or minute in an IANA zone, a rule and a length above zero. */
function readPlan(rec: Recurrence): Plan {
  const { start } = rec
  const read = readStart(start)
  const plain = start.approx === undefined && start.sigDigits === undefined
  if (!START_PRECISIONS.has(start.precision) || !plain) return refuse('invalid_value')
  if (read.zone === undefined || isOffset(read.zone)) return refuse('invalid_value')
  const wall = read.period.start
  if (wall.year < FIRST_YEAR || wall.year > LAST_YEAR) return refuse('invalid_value')
  const rule = normalRule(rec.rule)
  const duration = rec.duration === undefined ? undefined : parsePositiveDuration(rec.duration)
  const count = partOf(rule, 'COUNT')
  const until = readPlanUntil(rule, start.precision !== 'day')
  const plan: Plan = {
    rule,
    wall,
    zone: read.zone,
    ...(duration !== undefined && { duration }),
    ...(count !== undefined && { count: Number(count) }),
    ...(until !== undefined && { until }),
  }
  refuseIfNever(plan)
  return plan
}

/** A plan's rule on its wall clock, with neither COUNT nor UNTIL: the time module applies both to placed occurrences. */
type Walk = { rule: RRuleTemporal }

/** A wall clock, as nanoseconds on UTC's calendar, held in UTC: a zone with no clock change. */
const floating = (ns: bigint): Temporal.ZonedDateTime => new Temporal.ZonedDateTime(ns, 'UTC')

const partOf = (rule: string, part: string): string | undefined =>
  rule
    .split(';')
    .find((written) => written.startsWith(`${part}=`))
    ?.slice(part.length + 1)

/** The wall clock a walk may stop after: a day past UNTIL's own, since placing a wall clock moves it by less. */
function untilBound(plan: Plan): bigint | undefined {
  const { until } = plan
  if (until === undefined) return undefined
  if ('day' in until) return (until.day + 2n) * NS_PER_DAY
  return utcNs(wallOf(until.instant, plan.zone)) + NS_PER_DAY
}

/**
 * The plan's rule on its wall clock, ending at `end` at the latest. rrule-temporal walks it in UTC, so
 * every frequency, HOURLY too, steps on the wall clock, and the time module places each wall clock in
 * the zone by RFC 5545's rule. It walks with neither COUNT nor UNTIL, only a loose bound past UNTIL, so
 * each bound rrule-temporal keeps counts the steps since the last occurrence.
 */
function createWalk(plan: Plan, end?: bigint): Walk {
  const parts = plan.rule.split(';').filter((part) => !/^(?:COUNT|UNTIL)=/.test(part))
  // rrule-temporal reads BYWEEKNO with no BYDAY as DTSTART's weekday; RFC 5545 gives the whole week.
  // Source: https://github.com/ggaabe/rrule-temporal/pull/163
  if (partOf(plan.rule, 'BYWEEKNO') !== undefined && partOf(plan.rule, 'BYDAY') === undefined)
    parts.push('BYDAY=MO,TU,WE,TH,FR,SA,SU')
  const bound = untilBound(plan)
  const last = bound !== undefined && (end === undefined || bound < end) ? bound : end
  let rule: RRuleTemporal
  try {
    rule = new RRuleTemporal({
      rruleString: parts.join(';'),
      dtstart: floating(utcNs(plan.wall)),
      ...(last !== undefined && { until: floating(last) }),
      maxIterations: MAX_EMPTY_STEPS,
      // Refuses the part pairs RFC 5545 § 3.3.10 forbids (BYYEARDAY in a MONTHLY rule…), which the
      // lenient mode reads its own way. Source: https://github.com/ggaabe/rrule-temporal/tree/v2.3.0#manual-options
      strict: true,
    })
  } catch {
    return refuse('invalid_rrule')
  }
  return { rule }
}

// rrule-temporal throws a plain Error once one query walks past maxIterations periods or its budget of
// candidate times; the walk stops with `expansion_limit` so callers do not see a silently short list.
// Source: https://github.com/ggaabe/rrule-temporal/tree/v2.3.0#manual-options
const isWalkBound = (error: unknown): boolean =>
  error instanceof Error && /^Maximum (?:iterations|candidate evaluations) \(/.test(error.message)

function findNext(walk: Walk, after: bigint, inclusive: boolean): bigint | null {
  try {
    return walk.rule.next(floating(after), inclusive)?.epochNanoseconds ?? null
  } catch (error) {
    if (isWalkBound(error)) return refuse('expansion_limit')
    throw error
  }
}

/**
 * Each wall clock of the walk from `from` on, earliest first, to `take` until it answers false. It ends
 * with the rule, its loose bound, or after MAX_EMPTY_STEPS steps in a row with no occurrence.
 */
function walkRule(walk: Walk, from: Wall, take: (wall: Wall) => boolean): void {
  let after = utcNs(from)
  for (let first = true; ; first = false) {
    const next = findNext(walk, after, first)
    if (next === null || !take(utcWall(next))) return
    after = next
  }
}

/** Whether a placed occurrence is inside the plan's UNTIL: its instant, or its wall-clock date. */
function isBeforeUntil(plan: Plan, wall: Wall, at: bigint): boolean {
  const { until } = plan
  if (until === undefined) return true
  return 'day' in until ? daysFromCivil(wall) <= until.day : at <= until.instant
}

/**
 * Each occurrence of the plan from `from` on, placed in its zone, to `take` until it answers false:
 * UNTIL bounds each placed one, and COUNT counts distinct instants from the plan's start, so a wall
 * clock placed on an instant already listed uses up no place (RFC 5545 counts an instance once).
 */
function walkPlan(
  plan: Plan,
  walk: Walk,
  from: Wall,
  take: (wall: Wall, at: bigint) => boolean,
): void {
  const counted = new Set<bigint>()
  walkRule(walk, plan.count === undefined ? from : plan.wall, (wall) => {
    const at = placeWall(wall, plan.zone)
    if (!isBeforeUntil(plan, wall, at)) return true
    if (plan.count !== undefined) {
      if (!counted.has(at) && counted.size === plan.count) return false
      counted.add(at)
    }
    return take(wall, at)
  })
}

/** A rule with no occurrence in the first MAX_EMPTY_STEPS steps from its start, or none before its UNTIL, never occurs: `invalid_rrule`. */
function refuseIfNever(plan: Plan): void {
  let occurs = false
  try {
    walkPlan(plan, createWalk(plan), plan.wall, () => {
      occurs = true
      return false
    })
  } catch (error) {
    if (!(error instanceof TimeError && error.code === 'expansion_limit')) throw error
  }
  if (!occurs) refuse('invalid_rrule')
}

export const checkRecurrence = (rec: Recurrence): void => void readPlan(rec)

/**
 * The first wall clock a rule names at or after `from` that `accepts`, walked on the wall clock from
 * `start`, before `end` when one is given; null when it names none within the walk's bound.
 */
export function findOccurrence(
  rule: string,
  start: Wall,
  from: Wall,
  end?: Wall,
  accepts: (wall: Wall) => boolean = () => true,
): Wall | null {
  if (!hasClock(start.year) || from.year > CLOCK_YEARS) return null
  if (end !== undefined && end.year < -CLOCK_YEARS) return null
  const plan: Plan = { rule: normalRule(rule), wall: start, zone: 'UTC' }
  const walkFrom = hasClock(from.year) ? from : utcWall(MIN_CLOCK_NS)
  const bound = end === undefined ? undefined : end.year > CLOCK_YEARS ? MAX_CLOCK_NS : utcNs(end)
  let found: Wall | null = null
  try {
    walkRule(createWalk(plan, bound), walkFrom, (wall) => {
      if (!hasClock(wall.year) || (bound !== undefined && utcNs(wall) >= bound)) return false
      if (!accepts(wall)) return true
      found = wall
      return false
    })
  } catch (error) {
    if (error instanceof TimeError && error.code === 'expansion_limit') return null
    throw error
  }
  return found
}

/** One occurrence: where it starts, and with a duration where it ends, half-open as a span is. */
export type Occurrence = { start: Instant; end?: Instant }

/**
 * The plan's occurrences that start in a window (`start` inclusive, `end` exclusive, as a span), at most
 * 500, earliest first:
 * worked out on the zone's wall clock, each placed by RFC 5545's clock-change rule.
 */
export function expandRecurrence(
  rec: Recurrence,
  window: { start: Instant; end: Instant },
): Occurrence[] {
  const plan = readPlan(rec)
  const from = toNs(window.start)
  const to = toNs(window.end)
  if (to <= from || to <= MIN_CLOCK_NS || from >= MAX_CLOCK_NS) return []
  const start = from < MIN_CLOCK_NS ? MIN_CLOCK_NS : from
  const end = to > MAX_CLOCK_NS ? MAX_CLOCK_NS : to
  // A day either side of the window holds every wall clock an instant in it can have.
  const walk = createWalk(plan, utcNs(wallOf(end + NS_PER_DAY, plan.zone)))
  const page = createPage(start, end)
  const after = wallOf(start - NS_PER_DAY, plan.zone)
  const validStart = utcNs(after) < utcNs(plan.wall) ? plan.wall : after
  try {
    walkPlan(plan, walk, validStart, (wall, at) => {
      if (wall.year > CLOCK_YEARS) return false
      if (!hasClock(wall.year) || !hasClock(wallOf(at, plan.zone).year)) return true
      return page.take(wall, at)
    })
  } catch (error) {
    if (!(error instanceof TimeError && error.code === 'expansion_limit' && page.isFull()))
      throw error
  }
  return page.list().map(([at, wall]) => occurrenceAt(wall, at, plan))
}

/**
 * The first 500 instants in a window, each once, from wall clocks walked in their own order. Placing a
 * wall clock moves it by at most a day, as a skipped hour moves on to the next, so once an instant is
 * a day past the 500th found, no earlier one can follow.
 */
function createPage(from: bigint, to: bigint) {
  const listed = new Map<bigint, Wall>()
  let latest = from
  let cut: bigint | undefined
  const take = (wall: Wall, at: bigint): boolean => {
    if (cut !== undefined && at > cut + NS_PER_DAY) return false
    if (listed.has(at) || at < from || at >= to || (cut !== undefined && at > cut)) return true
    listed.set(at, wall)
    if (at > latest) latest = at
    if (cut === undefined && listed.size === OCCURRENCE_LIMIT) cut = latest
    return true
  }
  const list = (): [bigint, Wall][] =>
    [...listed].sort(([a], [b]) => (a < b ? -1 : 1)).slice(0, OCCURRENCE_LIMIT)
  const isFull = (): boolean => listed.size === OCCURRENCE_LIMIT
  return { take, list, isFull }
}

function occurrenceAt(wall: Wall, at: bigint, plan: Plan): Occurrence {
  if (plan.duration === undefined) return { start: fromNs(at) }
  const end = placeWall(addCalendarParts(wall, plan.duration), plan.zone) + exactNsOf(plan.duration)
  return { start: fromNs(at), end: fromNs(end) }
}

/** Two plans are one when their rules' normal forms, their starts and their durations' normal forms are. */
export function sameRecurrence(a: Recurrence, b: Recurrence): boolean {
  const x = readPlan(a)
  const y = readPlan(b)
  const durationOf = (rec: Recurrence): string | undefined =>
    rec.duration === undefined ? undefined : durationKeyOf(rec.duration)
  return (
    x.rule === y.rule &&
    x.zone === y.zone &&
    a.start.at === b.start.at &&
    a.start.precision === b.start.precision &&
    durationOf(a) === durationOf(b)
  )
}

/** The unit each `FREQ` steps by (RFC 5545 § 3.3.10). */
const SPEC_FREQ: Readonly<Record<string, RruleFreq>> = {
  YEARLY: 'yearly',
  MONTHLY: 'monthly',
  WEEKLY: 'weekly',
  DAILY: 'daily',
  HOURLY: 'hourly',
  MINUTELY: 'minutely',
  SECONDLY: 'secondly',
}

/**
 * The finest unit a rule names, among its `FREQ` and its `BY` parts, from the rule as rrule-temporal
 * parses it: `FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=30` is 'minute'. A rule that
 * does not parse is `invalid_rrule`.
 */
export function ruleUnitOf(rule: string): Precision {
  let parsed: ReturnType<RRuleTemporal['options']>
  try {
    parsed = new RRuleTemporal({ rruleString: rule, dtstart: floating(0n) }).options()
  } catch {
    return refuse('invalid_rrule')
  }
  const freq = SPEC_FREQ[parsed.freq]
  const named: (Precision | false | undefined)[] = [
    freq && ruleUnitFromFreq(freq),
    parsed.byMonth !== undefined && 'month',
    parsed.byWeekNo !== undefined && 'week',
    (parsed.byYearDay ?? parsed.byMonthDay ?? parsed.byDay) !== undefined && 'day',
    parsed.byHour !== undefined && 'hour',
    parsed.byMinute !== undefined && 'minute',
    parsed.bySecond !== undefined && 'second',
  ]
  const units = named.filter((u): u is Precision => typeof u === 'string')
  const [first] = units
  return first === undefined ? refuse('invalid_rrule') : units.reduce(finerOf, first)
}
