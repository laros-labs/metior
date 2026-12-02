import { describe, expect, test } from 'bun:test'
import {
  effectiveSpan,
  expandRecurrence,
  parseInstant,
  toCivil,
  weekdayOf,
  type Instant,
  type Precision,
  type Recurrence,
} from '@laros/metior/time'
import { codeOf, point } from './time-helpers.ts'

// Years up to ±270,000 use Temporal's calendar; farther years use exact proleptic Gregorian day arithmetic at `day` or coarser (`precision_mismatch` if finer).
// Repeating plans: `rrule-temporal` resolves each occurrence's wall-clock date/time and turns it into an instant in the zone via clock-change rules.

const MADRID = 'Europe/Madrid'
const NY = 'America/New_York'
const TOKYO = 'Asia/Tokyo'

const plan = (
  rule: string,
  at: string,
  precision: Precision = 'minute',
  zone = MADRID,
  duration?: string,
): Recurrence => ({
  kind: 'recurrence',
  rule,
  start: point(at, precision, zone),
  ...(duration ? { duration } : {}),
})

const dayInstant = (at: string): Instant => effectiveSpan(point(at, 'day'), 'UTC').start!
const CLOCK_START = effectiveSpan(point('-270000', 'year'), 'UTC').start!
const CLOCK_END = effectiveSpan(point('+270000', 'year'), 'UTC').end!

describe('[fix-week-review] expandRecurrence across ±CLOCK_YEARS (±270,000)', () => {
  test.each([
    ['Europe/Madrid minute', MADRID, 'minute' as const, '2026-01-01T09:00'],
    ['America/New_York hour', NY, 'hour' as const, '2026-01-01T09'],
    ['Asia/Tokyo day', TOKYO, 'day' as const, '2026-01-01'],
  ])(
    '%s: a window crossing +270,000 does not throw precision_mismatch and stops cleanly past clock years',
    (_label, zone, precision, startAt) => {
      const rec = plan('FREQ=YEARLY', startAt, precision, zone)
      const start = parseInstant('+269998-01-01T00:00Z')
      const end = dayInstant('+270005-01-01')
      const got = expandRecurrence(rec, { start, end })
      expect(got.length).toBeGreaterThan(0)
      for (const o of got) {
        expect(o.start.sec >= start.sec && o.start.sec < end.sec).toBe(true)
        expect(o.start.sec >= CLOCK_START.sec && o.start.sec < CLOCK_END.sec).toBe(true)
        expect(Math.abs(toCivil(o.start, 'UTC').year)).toBeLessThanOrEqual(270_000)
      }
    },
  )

  test('a daily plan crossing +270,000 into +270,001 lists only the +270,000 occurrences and clamps past +270,000', () => {
    const rec = plan('FREQ=DAILY', '2026-01-01T09:00', 'minute', MADRID, 'PT30M')
    const start = parseInstant('+270000-12-28T00:00Z')
    const end = dayInstant('+270001-01-05')
    const got = expandRecurrence(rec, { start, end })
    expect(got.length).toBe(4)
    expect(got.map((o) => toCivil(o.start, MADRID).year)).toEqual([
      270_000, 270_000, 270_000, 270_000,
    ])
    expect(got.map((o) => toCivil(o.start, MADRID).day)).toEqual([28, 29, 30, 31])
    for (const o of got) {
      expect(o.end).toBeDefined()
      expect(o.end!.sec - o.start.sec).toBe(1800n)
    }
  })

  test('a window crossing +270,000 past Temporal range (+269,999 to +300,000) clamps cleanly without throwing', () => {
    const rec = plan('FREQ=MONTHLY;BYMONTHDAY=15', '2026-01-15T12:00', 'minute', NY)
    const start = parseInstant('+269999-10-01T00:00Z')
    const end = dayInstant('+300000-01-01')
    const got = expandRecurrence(rec, { start, end })
    expect(got.length).toBeGreaterThan(0)
    for (const o of got) {
      expect(toCivil(o.start, 'UTC').year).toBeLessThanOrEqual(270_000)
    }
  })

  test.each([
    [
      'past +270,000 (+270,001..+270,005)',
      dayInstant('+270001-01-01'),
      dayInstant('+270005-01-01'),
    ],
    [
      'far past +270,000 (+300,000..+300,005)',
      dayInstant('+300000-01-01'),
      dayInstant('+300005-01-01'),
    ],
    [
      'below -270,000 (-300,000..-270,001)',
      dayInstant('-300000-01-01'),
      dayInstant('-270001-01-01'),
    ],
    [
      'crossing -270,000 past Temporal (-275,000..-269,998)',
      dayInstant('-275000-01-01'),
      parseInstant('-269998-01-01T00:00Z'),
    ],
    [
      'crossing -270,000 (-271,000..-269,998)',
      dayInstant('-271000-01-01'),
      parseInstant('-269998-01-01T00:00Z'),
    ],
  ])(
    'a window outside or crossing clock bounds (%s) returns [] without precision_mismatch',
    (_n, start, end) => {
      for (const [precision, at] of [
        ['minute', '2026-01-01T09:00'],
        ['hour', '2026-01-01T09'],
        ['day', '2026-01-01'],
      ] as const) {
        const rec = plan('FREQ=YEARLY', at, precision, MADRID)
        expect(expandRecurrence(rec, { start, end })).toEqual([])
      }
    },
  )

  test('a window crossing -270,000 into 2026 expands cleanly from plan start without throwing', () => {
    const rec = plan('FREQ=DAILY;COUNT=3', '2026-01-01T09:00', 'minute', NY)
    const got = expandRecurrence(rec, {
      start: dayInstant('-280000-01-01'),
      end: parseInstant('2026-01-05T00:00Z'),
    })
    expect(got).toHaveLength(3)
    expect(toCivil(got[0]!.start, NY)).toMatchObject({ year: 2026, month: 1, day: 1 })
  })

  test('a giant window from -300,000 to +300,000 expands cleanly from plan start and respects bounds and COUNT/UNTIL', () => {
    const start = dayInstant('-300000-01-01')
    const end = dayInstant('+300000-01-01')

    const unbounded = expandRecurrence(plan('FREQ=YEARLY', '2026-01-01T09:00', 'minute', MADRID), {
      start,
      end,
    })
    expect(unbounded.length).toBeGreaterThan(0)
    expect(unbounded.length).toBeLessThanOrEqual(500)
    expect(toCivil(unbounded[0]!.start, MADRID)).toMatchObject({ year: 2026, month: 1, day: 1 })

    const counted = expandRecurrence(plan('FREQ=DAILY;COUNT=5', '2026-01-01T09:00', 'minute', NY), {
      start,
      end,
    })
    expect(counted).toHaveLength(5)

    const until = expandRecurrence(
      plan('FREQ=DAILY;UNTIL=20260103T150000Z', '2026-01-01T09:00', 'minute', NY),
      { start, end },
    )
    expect(until).toHaveLength(3)
  })
})

describe('weekdayOf keeps civil dates stable across eras, leap days, and process TZ', () => {
  test.each([
    [{ year: 2026, month: 11, day: 24 }, 2],
    [{ year: 2026, month: 3, day: 29 }, 7],
    [{ year: 2026, month: 11, day: 1 }, 7],
    [{ year: 50, month: 6, day: 15 }, 3],
    [{ year: 0, month: 2, day: 29 }, 2],
    [{ year: -270000, month: 1, day: 1 }, 6],
    [{ year: 270000, month: 1, day: 1 }, 6],
    [{ year: -271000, month: 1, day: 1 }, 3],
    [{ year: 271000, month: 1, day: 1 }, 3],
    [{ year: -300000, month: 2, day: 29 }, 2],
    [{ year: 300001, month: 1, day: 1 }, 1],
  ] as const)('weekdayOf(%j) is ISO weekday %i regardless of process TZ', (d, want) => {
    const prevTz = process.env.TZ
    try {
      for (const tz of ['America/Los_Angeles', 'Asia/Tokyo', 'Pacific/Auckland', 'UTC']) {
        process.env.TZ = tz
        expect(weekdayOf(d)).toBe(want)
      }
    } finally {
      if (prevTz === undefined) delete process.env.TZ
      else process.env.TZ = prevTz
    }
  })

  test('non-existent calendar dates refuse invalid_calendar_date', () => {
    for (const bad of [
      { year: 2026, month: 2, day: 29 },
      { year: 2026, month: 4, day: 31 },
      { year: 2026, month: 13, day: 1 },
      { year: 2026.5, month: 1, day: 1 },
    ]) {
      expect(codeOf(() => weekdayOf(bad))).toBe('invalid_calendar_date')
    }
  })

  test.each([
    [
      'day with zone stays unshifted across zones (Tue Nov 24 Tokyo -> NY)',
      point('2026-11-24', 'day', TOKYO),
      NY,
      2,
    ],
    [
      'day with zone stays unshifted across zones (Wed Nov 25 Tokyo -> NY)',
      point('2026-11-25', 'day', TOKYO),
      NY,
      3,
    ],
    [
      'boundary -270000 day stays unshifted (Saturday)',
      point('-270000-01-01', 'day', TOKYO),
      NY,
      6,
    ],
    [
      'boundary +270000 day stays unshifted (Saturday)',
      point('+270000-01-01', 'day', TOKYO),
      NY,
      6,
    ],
    ['floating day uses calendar date cleanly', point('2026-11-24', 'day'), NY, 2],
    [
      'hour across zones shifts to target zone instant weekday (Mon NY)',
      point('2026-11-24T01', 'hour', TOKYO),
      NY,
      1,
    ],
    [
      'hour across zones forward shifts to next day (Wed Tokyo)',
      point('2026-11-24T20', 'hour', NY),
      TOKYO,
      3,
    ],
    ['hour same zone preserves day weekday', point('2026-11-24T10', 'hour', TOKYO), TOKYO, 2],
    [
      'daypart across zones shifts to target zone instant weekday (Mon NY)',
      point('2026-11-24', 'daypart', TOKYO, { daypart: 'morning' }),
      NY,
      1,
    ],
    [
      'daypart same zone keeps Tuesday',
      point('2026-11-24', 'daypart', NY, { daypart: 'morning' }),
      NY,
      2,
    ],
    ['far-year floating TimePoint (-300000-02-29)', point('-300000-02-29', 'day'), NY, 2],
    [
      'far-year zoned TimePoint (-300000-02-29 Tokyo -> NY)',
      point('-300000-02-29', 'day', TOKYO),
      NY,
      2,
    ],
    ['far-year TimePoint (+300001-01-01)', point('+300001-01-01', 'day'), TOKYO, 1],
    ['far-year TimePoint (-271000-01-01 Tokyo -> NY)', point('-271000-01-01', 'day', TOKYO), NY, 3],
    ['far-year TimePoint (+271000-01-01 Tokyo -> NY)', point('+271000-01-01', 'day', TOKYO), NY, 3],
  ] as const)('weekdayOf(TimePoint): %s', (_label, tp, contextZone, want) => {
    expect(weekdayOf(tp, contextZone)).toBe(want)
  })
})
