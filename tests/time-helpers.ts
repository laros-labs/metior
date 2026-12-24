import { expect } from 'bun:test'
import {
  effectiveSpan,
  rawSpan,
  TimeError,
  type Instant,
  type Precision,
  type LocatedTime,
  type TimePoint,
} from '@laros/metior/time'

/** An exact instant from UTC parts, worked out with the host's Date directly; years past 271,821 are not for it. */
export const utc = (
  year: number,
  month: number,
  day: number,
  hour = 0,
  minute = 0,
  second = 0,
  ns = 0,
): Instant => {
  const d = new Date(0)
  d.setUTCFullYear(year, month - 1, day)
  d.setUTCHours(hour, minute, second, 0)
  return { sec: BigInt(d.getTime() / 1000), ns }
}

export const point = (
  at: string,
  precision: Precision,
  zone?: string,
  more: Partial<TimePoint> = {},
): TimePoint => ({ kind: 'point', at, precision, ...(zone ? { zone } : {}), ...more })

/** The code of the TimeError a call throws; fails the test when it throws anything else or nothing. */
export const codeOf = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    expect(e).toBeInstanceOf(TimeError)
    return (e as TimeError).code
  }
  throw new Error('expected a TimeError, nothing was thrown')
}

export const secondsBetween = (a: Instant, b: Instant): bigint => b.sec - a.sec

export const effective = (t: LocatedTime, contextZone?: string) => effectiveSpan(t, contextZone)
export const raw = (t: TimePoint, contextZone?: string) => rawSpan(t, contextZone)

/** One place for the span's shape: `{ start, end }` of Instants, null for an open end. */
export const expectSpan = (
  span: { start: Instant | null; end: Instant | null },
  start: Instant | null,
  end: Instant | null,
) => {
  expect(span.start).toEqual(start)
  expect(span.end).toEqual(end)
}

const TIME_ERROR_CODES = [
  'invalid_instant',
  'invalid_calendar_date',
  'invalid_zone',
  'missing_zone',
  'year_out_of_range',
  'invalid_sig_digits',
  'inverted_interval',
  'precision_mismatch',
  'invalid_rrule',
  'expansion_limit',
  'invalid_value',
]

/** A refusal: a TimeError with one of the documented error codes, within half a second. */
export const refusedFast = (fn: () => unknown): string => {
  const t0 = performance.now()
  const code = codeOf(fn)
  expect(TIME_ERROR_CODES).toContain(code)
  expect(performance.now() - t0).toBeLessThan(500)
  return code
}
