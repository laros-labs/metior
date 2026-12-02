import { describe, expect, test } from 'bun:test'
import { Temporal } from 'temporal-polyfill'
import {
  addCalendarDuration,
  coarsen,
  coarserOf,
  effectiveSpan,
  expandRecurrence,
  finerOf,
  formatEdtf,
  isZone,
  nextCoarser,
  parseEdtf,
  parseInstant,
  parseZone,
  PRECISIONS,
  rawSpan,
  sameValue,
  toCivil,
  toPoint,
  toWeekday,
} from '@laros/metior/time'
import type { Instant, Precision, Recurrence, TimePoint } from '@laros/metior/time'
import { readZone } from '@laros/metior/grounding'
import { codeOf, point, utc } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'
const plan = (
  rule: string,
  at: string,
  zone = MADRID,
  precision: Precision = 'minute',
): Recurrence => ({
  kind: 'recurrence',
  rule,
  start: point(at, precision, zone),
})
const seconds = (rec: Recurrence, from: Instant, to: Instant): number[] =>
  expandRecurrence(rec, { start: from, end: to }).map((o) => Number(o.start.sec))
const at = (y: number, mo: number, d: number, h = 0, mi = 0): number =>
  Number(utc(y, mo, d, h, mi).sec)

describe('weekday and duration arithmetic across clock changes, year end and leap day', () => {
  const ZONES = ['Europe/Madrid', 'America/New_York', 'America/Santiago', 'Australia/Lord_Howe']
  const civil = (d: Temporal.PlainDate) => ({ year: d.year, month: d.month, day: d.day })
  /** Temporal's n-th strictly following or preceding occurrence of an ISO weekday from a date. */
  const stepWeekday = (
    from: Temporal.PlainDate,
    weekday: number,
    count: number,
  ): Temporal.PlainDate => {
    const dir = count > 0 ? 1 : -1
    let d = from
    let seen = 0
    while (seen < Math.abs(count)) {
      d = d.add({ days: dir })
      if (d.dayOfWeek === weekday) seen++
    }
    return d
  }

  test('the spec’s example: Tuesday 2026-11-24 10:00+01:00 to the first Friday is 2026-11-27', () => {
    expect(toWeekday(parseInstant('2026-11-24T10:00:00+01:00'), 5, 1, MADRID)).toEqual({
      year: 2026,
      month: 11,
      day: 27,
    })
  })

  test.each([
    [5, 2, { year: 2026, month: 12, day: 4 }],
    [1, 1, { year: 2026, month: 11, day: 30 }],
    [2, 1, { year: 2026, month: 12, day: 1 }],
    [2, -1, { year: 2026, month: 11, day: 17 }],
  ] as const)('from Tuesday 2026-11-24: weekday %i, count %i is %j', (weekday, count, want) => {
    expect(toWeekday(parseInstant('2026-11-24T10:00:00+01:00'), weekday, count, MADRID)).toEqual(
      want,
    )
  })

  test('every weekday and count -2, -1, 1, 2 from days around clock changes, year ends and leap days equals Temporal’s', () => {
    const starts = [
      '2026-03-27',
      '2026-03-28',
      '2026-03-29',
      '2026-10-24',
      '2026-10-25',
      '2026-11-01',
      '2026-03-08',
      '2026-09-05',
      '2026-09-06',
      '2026-04-04',
      '2026-10-03',
      '2026-10-04',
      '2026-04-05',
      '2026-12-30',
      '2026-12-31',
      '2027-01-01',
      '2024-02-28',
      '2024-02-29',
      '2024-03-01',
      '2028-02-28',
      '2028-02-29',
      '2026-02-27',
      '2026-02-28',
      '2026-03-01',
    ]
    const bad: string[] = []
    for (const zone of ZONES) {
      for (const day of starts) {
        const date = Temporal.PlainDate.from(day)
        const instant = parseInstant(`${day}T12:00`, zone)
        for (const weekday of [1, 2, 3, 4, 5, 6, 7] as const) {
          for (const count of [-2, -1, 1, 2]) {
            const want = civil(stepWeekday(date, weekday, count))
            const got = toWeekday(instant, weekday, count, zone)
            const fromCivil = toWeekday(civil(date), weekday, count)
            if (
              JSON.stringify(got) !== JSON.stringify(want) ||
              JSON.stringify(fromCivil) !== JSON.stringify(want)
            )
              bad.push(`${zone} ${day} ${weekday} ${count}`)
          }
        }
      }
    }
    expect(bad).toEqual([])
  })

  test('an Instant is taken to its civil date in the zone first: 23:30 UTC on 24 November is already the 25th in Madrid', () => {
    expect(toWeekday(parseInstant('2026-11-24T23:30:00Z'), 3, 1, MADRID)).toEqual({
      year: 2026,
      month: 12,
      day: 2,
    })
    expect(toWeekday(parseInstant('2026-11-24T23:30:00Z'), 3, 1, 'America/New_York')).toEqual({
      year: 2026,
      month: 11,
      day: 25,
    })
  })

  test('count 0, a non-integer count and a weekday outside 1..7 are invalid_value', () => {
    const from = parseInstant('2026-11-24T10:00:00+01:00')
    expect(codeOf(() => toWeekday(from, 5, 0, MADRID))).toBe('invalid_value')
    expect(codeOf(() => toWeekday(from, 5, 1.5, MADRID))).toBe('invalid_value')
    expect(codeOf(() => toWeekday(from, 5, Number.NaN, MADRID))).toBe('invalid_value')
    expect(codeOf(() => toWeekday(from, 0 as never, 1, MADRID))).toBe('invalid_value')
    expect(codeOf(() => toWeekday(from, 8 as never, 1, MADRID))).toBe('invalid_value')
  })

  test('an Instant with no zone is missing_zone, a bad zone is invalid_zone, a non-existent CivilDate is invalid_calendar_date', () => {
    const from = parseInstant('2026-11-24T10:00:00+01:00')
    expect(codeOf(() => toWeekday(from, 5, 1))).toBe('missing_zone')
    expect(codeOf(() => toWeekday(from, 5, 1, 'Not/AZone'))).toBe('invalid_zone')
    expect(codeOf(() => toWeekday({ year: 2026, month: 2, day: 30 }, 5, 1))).toBe(
      'invalid_calendar_date',
    )
    expect(codeOf(() => toWeekday({ year: 2026, month: 2, day: 29 }, 5, 1))).toBe(
      'invalid_calendar_date',
    )
  })

  const fixed: [string, string, string][] = [
    ['2024-02-28', 'P1D', '2024-02-29'],
    ['2024-02-29', 'P1D', '2024-03-01'],
    ['2026-02-28', 'P1D', '2026-03-01'],
    ['2026-12-31', 'P1D', '2027-01-01'],
    ['2028-02-28', 'P1D', '2028-02-29'],
    ['2024-02-29', 'P1Y', '2025-02-28'],
    ['2024-02-29', '-P1Y', '2023-02-28'],
    ['2026-01-31', 'P1M', '2026-02-28'],
    ['2026-01-01', '-P2D', '2025-12-30'],
    ['2026-12-20', 'P3W', '2027-01-10'],
  ]
  test.each(fixed)('fixed values: %s plus %s is %s', (day, duration, want) => {
    expect(addCalendarDuration(point(day, 'day'), duration)).toMatchObject({
      at: want,
      precision: 'day',
    })
  })

  test('Lord Howe 2026-10-04T02:15 does not exist and reads 02:45+11:00', () => {
    const p = toPoint(
      { year: 2026, month: 10, day: 4, hour: 2, minute: 15 },
      'minute',
      'Australia/Lord_Howe',
    )
    expect(p.at).toBe('2026-10-04T02:45')
    expect(rawSpan(p).start).toEqual(parseInstant('2026-10-03T15:45:00Z'))
  })

  test('P3W, -P2D, PT2H, -P1Y and P1M from before, on and after each clock change equal Temporal’s zoned arithmetic', () => {
    const days = [
      '2026-03-07',
      '2026-03-28',
      '2026-03-29',
      '2026-10-24',
      '2026-10-25',
      '2026-10-31',
      '2026-11-01',
      '2026-03-08',
      '2026-09-05',
      '2026-09-06',
      '2026-04-04',
      '2026-04-05',
      '2026-10-03',
      '2026-10-04',
      '2026-12-31',
      '2024-02-29',
      '2028-02-29',
    ]
    const clocks = ['00:30', '01:30', '02:15', '02:30', '03:30', '12:00', '23:30']
    const bad: string[] = []
    for (const zone of ZONES) {
      for (const day of days) {
        for (const clock of clocks) {
          const text = `${day}T${clock}`
          const zdt = Temporal.PlainDateTime.from(text).toZonedDateTime(zone, {
            disambiguation: 'compatible',
          })
          const base = toPoint(parseInstant(text, zone), 'minute', zone)
          for (const duration of ['P3W', '-P2D', 'PT2H', '-P1Y', 'P1M', 'PT24H', 'P1D']) {
            const want = zdt.add(Temporal.Duration.from(duration))
            const got = rawSpan(addCalendarDuration(base, duration)).start!
            if (got.sec !== BigInt(Math.floor(want.epochMilliseconds / 1000)))
              bad.push(`${zone} ${text} ${duration}`)
          }
        }
      }
    }
    expect(bad).toEqual([])
  })

  test('toCivil gives the wall clock and offset of the instant, across a change (the offset in minutes)', () => {
    expect(toCivil(parseInstant('2026-03-29T01:00:00Z'), MADRID)).toMatchObject({
      hour: 3,
      offsetMinutes: 120,
    })
    expect(toCivil(parseInstant('2026-10-04T15:45:00Z'), 'Australia/Lord_Howe')).toMatchObject({
      offsetMinutes: 660,
    })
  })
})
