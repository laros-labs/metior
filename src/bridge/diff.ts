import { formatResult, type Amount } from '../amounts/index.ts'
import { cmp, divRatios, ratio, toDec, type Ratio } from '../decimal/index.ts'
import type { AggregateResult, IncompleteReason } from '../protocol/index.ts'
import {
  countCalendarUnits,
  finerOf,
  parseZone,
  rawSpan,
  TimeError,
  type Instant,
  type Precision,
  type TimePoint,
  type TimeValue,
} from '../time/index.ts'
import { readUnit, type UnitInfo } from '../units/index.ts'

/** Each precision's length as a UCUM time unit, so a precision coarser than a unit is found by the two factors. */
const PRECISION_UNITS: Readonly<Record<Precision, string>> = {
  nanosecond: 'ns',
  microsecond: 'us',
  millisecond: 'ms',
  second: 's',
  minute: 'min',
  hour: 'h',
  daypart: '6.h',
  day: 'd',
  week: 'wk',
  month: 'mo',
  quarter: '3.mo',
  season: '3.mo',
  quadrimester: '4.mo',
  semester: '6.mo',
  year: 'a',
  decade: '10.a',
  century: '100.a',
  millennium: '1000.a',
}

/** The units counted on one zone's calendar, as Temporal's `until` counts them, by the field they step. */
const CALENDAR_UNITS: Readonly<Record<string, 'day' | 'week' | 'month' | 'year'>> = {
  d: 'day',
  wk: 'week',
  mo: 'month',
  a: 'year',
}

const lengthOf = (p: Precision): Ratio =>
  readUnit(PRECISION_UNITS[p])?.factor ?? ratio(toDec('1'), toDec('1'))

const incomplete = (reason: IncompleteReason): AggregateResult<Amount> => ({
  status: 'incomplete',
  reason,
  count: 2,
})

/** The point's start, a floating one placed in the context zone (`missing_zone` with none). */
const startOf = (p: TimePoint, contextZone: string | undefined): Instant =>
  rawSpan(p, contextZone).start

/** Seconds from one instant to another, exactly, as a ratio. */
export const secondsBetween = (a: Instant, b: Instant): Ratio =>
  ratio(toDec(String((b.sec - a.sec) * 1_000_000_000n + BigInt(b.ns - a.ns))), toDec('1e9'))

/** The zone a calendar unit is counted in: the two times' own when they share one, else the context, else the first's. */
function countingZone(from: TimePoint, to: TimePoint, contextZone?: string): string | undefined {
  const own = from.zone === undefined ? null : parseZone(from.zone)
  const shared = own !== null && to.zone !== undefined && parseZone(to.zone) === own
  return shared ? own : (contextZone ?? own ?? undefined)
}

const ok = (value: string, unit: string): AggregateResult<Amount> => ({
  status: 'ok',
  value: { magnitude: { kind: 'point', value }, unit },
  count: 2,
  basis: { hasApprox: false, hasRanges: false },
})

function diffCalendar(
  from: TimePoint,
  to: TimePoint,
  unit: string,
  field: 'day' | 'week' | 'month' | 'year',
  contextZone?: string,
): AggregateResult<Amount> {
  const start = startOf(from, contextZone)
  const end = startOf(to, contextZone)
  const zone = countingZone(from, to, contextZone)
  if (zone === undefined) throw new TimeError('missing_zone')
  try {
    return ok(String(countCalendarUnits(start, end, field, zone)), unit)
  } catch (error) {
    // A far year has no calendar of a zone: whole days there are not this count's.
    if (error instanceof TimeError && error.code === 'year_out_of_range')
      return incomplete('inexact_time')
    throw error
  }
}

function diffExact(
  from: TimePoint,
  to: TimePoint,
  unit: string,
  info: UnitInfo,
  contextZone?: string,
): AggregateResult<Amount> {
  const seconds = secondsBetween(startOf(from, contextZone), startOf(to, contextZone))
  const finest = divRatios(lengthOf(finerOf(from.precision, to.precision)), info.factor)
  const value = formatResult(divRatios(seconds, info.factor), finest)
  return value === null ? incomplete('inexact_time') : ok(value, unit)
}

/**
 * `to` minus `from`, signed, as a point in `unit`: d, wk, mo and a on one zone's calendar, whole and
 * truncated toward zero (a 23-hour day is 1 d); any other time unit by exact seconds between the
 * starts of the two periods, rounded once at one unit of the finer precision (20 minutes in h is 0.33).
 * Incomplete for an interval, a partial, an approximate or coarse time, a far year in a calendar unit,
 * or a unit not of dimension s. A floating time with no context zone is `missing_zone`.
 */
export function diffAsAmount(
  from: TimeValue,
  to: TimeValue,
  unit: string,
  contextZone?: string,
): AggregateResult<Amount> {
  const info = readUnit(unit)
  const labelled = info !== null && info.labels.over.length + info.labels.under.length > 0
  if (!info || info.dimension !== 's' || labelled) return incomplete('mixed_dimensions')
  if (from.kind !== 'point' || to.kind !== 'point') return incomplete('inexact_time')
  const inexact = (p: TimePoint): boolean =>
    p.approx === true || p.sigDigits !== undefined || cmp(lengthOf(p.precision), info.factor) > 0
  if (inexact(from) || inexact(to)) return incomplete('inexact_time')
  const field = CALENDAR_UNITS[unit]
  return field === undefined
    ? diffExact(from, to, unit, info, contextZone)
    : diffCalendar(from, to, unit, field, contextZone)
}
