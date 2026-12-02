import { describe, expect, test } from 'bun:test'
import { Temporal } from 'temporal-polyfill'
import { parseInstant, rawSpan, toTimes } from '@laros/metior/time'
import type { Instant, TimeExpression, TimePolicy, TimeResolution } from '@laros/metior/time'
import { codeOf } from './time-helpers.ts'

const UTC = 'UTC'
const MADRID = 'Europe/Madrid'
const ANCHOR = parseInstant('2002-07-12T10:00:00Z')
const TUE = parseInstant('2026-11-24T10:00:00+01:00')
const E = (e: Record<string, unknown>): TimeExpression => e as unknown as TimeExpression

type Candidate = { value: Record<string, unknown>; choices: Record<string, string> }
const candidates = (r: TimeResolution): Candidate[] => {
  if (r.status !== 'ok' && r.status !== 'recurrence')
    throw new Error(`expected candidates, got ${JSON.stringify(r)}`)
  return r.candidates as unknown as Candidate[]
}
const resolve = (
  expr: Record<string, unknown>,
  anchor: Instant = ANCHOR,
  zone = UTC,
  policy?: TimePolicy,
) => toTimes(E(expr), anchor, zone, policy)
const one = (
  expr: Record<string, unknown>,
  anchor: Instant = ANCHOR,
  zone = UTC,
  policy?: TimePolicy,
): Candidate => {
  const c = candidates(resolve(expr, anchor, zone, policy))
  expect(c).toHaveLength(1)
  return c[0]!
}
const ats = (r: TimeResolution) => candidates(r).map((c) => c.value.at)

describe('ISO 24617-1 (TIMEX3) examples, anchor 2002-07-12T10:00:00Z in UTC', () => {
  test('DATE: July 5th, 2002 is 2002-07-05', () => {
    expect(one({ type: 'DATE', year: 2002, month: 7, day: 5 })).toMatchObject({
      value: { kind: 'point', at: '2002-07-05', precision: 'day' },
      choices: {},
    })
  })

  test('TIME: 4 p.m. is 2002-07-12T16 at hour', () => {
    expect(one({ type: 'TIME', hour: 4, meridiem: 'pm' })).toMatchObject({
      value: { kind: 'point', at: '2002-07-12T16', precision: 'hour' },
    })
  })

  test.each([
    ['4 months', { duration: 'P4M' }, { status: 'duration', duration: 'P4M' }],
    [
      'nearly 2 hours',
      { duration: 'PT2H', mod: 'APPROX' },
      { status: 'duration', duration: 'PT2H', mod: 'APPROX' },
    ],
    [
      'more than 3 weeks',
      { duration: 'P3W', mod: 'MORE_THAN' },
      { status: 'duration', duration: 'P3W', mod: 'MORE_THAN' },
    ],
    [
      'less than 3 weeks',
      { duration: 'P3W', mod: 'LESS_THAN' },
      { status: 'duration', duration: 'P3W', mod: 'LESS_THAN' },
    ],
    [
      '3 weeks or less',
      { duration: 'P3W', mod: 'EQUAL_OR_LESS' },
      { status: 'duration', duration: 'P3W', mod: 'EQUAL_OR_LESS' },
    ],
    [
      '3 weeks or more',
      { duration: 'P3W', mod: 'EQUAL_OR_MORE' },
      { status: 'duration', duration: 'P3W', mod: 'EQUAL_OR_MORE' },
    ],
  ] as const)('DURATION: %s', (_name, expr, want) => {
    expect(resolve({ type: 'DURATION', ...expr })).toEqual(want)
  })

  test('SET: every 2 days is a recurrence FREQ=DAILY;INTERVAL=2 starting 2002-07-12', () => {
    const r = resolve({ type: 'SET', quant: 'EVERY', duration: 'P2D' })
    expect(r.status).toBe('recurrence')
    expect(candidates(r)).toHaveLength(1)
    expect(candidates(r)[0]).toMatchObject({
      value: { kind: 'recurrence', rule: 'FREQ=DAILY;INTERVAL=2', start: { at: '2002-07-12' } },
      choices: {},
    })
  })

  test('SET: twice a week has no single RRULE without days: unlocated_set, period P1W, freq 2X', () => {
    expect(resolve({ type: 'SET', duration: 'P1W', freq: '2X' })).toEqual({
      status: 'unlocated_set',
      period: 'P1W',
      freq: '2X',
    })
    expect(resolve({ type: 'SET', duration: 'P1W', freq: '3X', quant: 'EACH' })).toEqual({
      status: 'unlocated_set',
      period: 'P1W',
      freq: '3X',
      quant: 'EACH',
    })
  })

  test('XXXX-12-02: both years under direction both, one under ahead and behind', () => {
    const expr = { type: 'DATE', month: 12, day: 2 }
    const both = candidates(resolve(expr, ANCHOR, UTC, { direction: 'both' }))
    expect(both.map((c) => c.value.at)).toEqual(['2001-12-02', '2002-12-02'])
    expect(both.map((c) => c.choices.day_occurrence)).toEqual(['behind', 'ahead'])
    expect(ats(resolve(expr, ANCHOR, UTC, { direction: 'ahead' }))).toEqual(['2002-12-02'])
    expect(ats(resolve(expr, ANCHOR, UTC, { direction: 'behind' }))).toEqual(['2001-12-02'])
    expect(ats(resolve(expr))).toEqual(['2001-12-02', '2002-12-02'])
  })

  test.each([
    ['BEFORE', { start: 'open', end: { at: '2019', precision: 'year' } }],
    ['ON_OR_BEFORE', { start: 'open', end: { at: '2020', precision: 'year' } }],
    ['AFTER', { start: { at: '2021', precision: 'year' }, end: 'open' }],
    ['ON_OR_AFTER', { start: { at: '2020', precision: 'year' }, end: 'open' }],
  ] as const)('mod %s 2020 is an open-ended interval', (mod, want) => {
    expect(one({ type: 'DATE', year: 2020, mod }).value).toMatchObject({
      kind: 'interval',
      ...want,
    })
  })

  test.each([
    ['START', 2020, undefined, '2020-01', '2020-04', 'month'],
    ['MID', 2020, undefined, '2020-05', '2020-08', 'month'],
    ['END', 2020, undefined, '2020-09', '2020-12', 'month'],
    ['END', 2026, 3, '2026-03-21', '2026-03-31', 'day'],
  ] as const)(
    '%s of %i %s is the plain unmarked range %s to %s, never approx',
    (mod, year, month, from, to, precision) => {
      const v = one({ type: 'DATE', year, ...(month ? { month } : {}), mod }).value as {
        kind: string
        start: { at: string; precision: string; approx?: true }
        end: { at: string; approx?: true }
      }
      expect(v.kind).toBe('interval')
      expect(v.start).toMatchObject({ at: from, precision })
      expect(v.end).toMatchObject({ at: to, precision })
      expect(v.start.approx).toBeUndefined()
      expect(v.end.approx).toBeUndefined()
    },
  )

  test('relative anchored: last Friday from Friday 2002-07-12 is 2002-07-05', () => {
    expect(one({ type: 'DATE', weekday: 5, relation: 'last' }).value).toMatchObject({
      at: '2002-07-05',
      precision: 'day',
    })
  })
})

describe('every resolution rule across ISO 24617-1 and TimeExpression', () => {
  test('bare 12-hour clock: at 2:30 is 02:30 and 14:30, tagged hour_half; at 12:30 is 00:30 and 12:30', () => {
    const r = candidates(resolve({ type: 'TIME', hour: 2, minute: 30 }))
    expect(r.map((c) => c.value.at)).toEqual(['2002-07-12T02:30', '2002-07-12T14:30'])
    expect(r.map((c) => c.choices.hour_half)).toEqual(['am', 'pm'])
    expect(r[0]!.value.precision).toBe('minute')
    const noon = candidates(resolve({ type: 'TIME', hour: 12, minute: 30 }))
    expect(noon.map((c) => c.value.at)).toEqual(['2002-07-12T00:30', '2002-07-12T12:30'])
  })

  test('clock24 is one reading; policy prefer_24h too; an hour with no minute is at hour; hour 24 is the next day at 00:00', () => {
    expect(candidates(resolve({ type: 'TIME', hour: 2, minute: 30, clock24: true }))).toHaveLength(
      1,
    )
    expect(
      candidates(
        resolve({ type: 'TIME', hour: 2, minute: 30 }, ANCHOR, UTC, { hourCycle: 'prefer_24h' }),
      ),
    ).toHaveLength(1)
    expect(one({ type: 'TIME', hour: 14, clock24: true }).value).toMatchObject({
      at: '2002-07-12T14',
      precision: 'hour',
    })
    expect(candidates(resolve({ type: 'TIME', hour: 2 })).map((c) => c.value.precision)).toEqual([
      'hour',
      'hour',
    ])
    expect(one({ type: 'TIME', hour: 24, clock24: true }).value).toMatchObject({
      at: '2002-07-13T00',
      precision: 'hour',
    })
  })

  test('a bare weekday on the anchor’s own weekday with no clock: today, next, or both by policy', () => {
    expect(
      ats(resolve({ type: 'DATE', weekday: 5 }, ANCHOR, UTC, { bareWeekdayOnAnchor: 'both' })),
    ).toEqual(['2002-07-12', '2002-07-19'])
    expect(
      ats(resolve({ type: 'DATE', weekday: 5 }, ANCHOR, UTC, { bareWeekdayOnAnchor: 'today' })),
    ).toEqual(['2002-07-12'])
    expect(
      ats(resolve({ type: 'DATE', weekday: 5 }, ANCHOR, UTC, { bareWeekdayOnAnchor: 'next' })),
    ).toEqual(['2002-07-19'])
    expect(
      candidates(resolve({ type: 'DATE', weekday: 5 })).map((c) => c.choices.day_occurrence),
    ).toEqual(['today', 'next'])
  })

  test('with a clock, under direction ahead: "Friday at 11:00" said Friday 10:00 puts both today; "Friday at 9:00" puts 09:00 a week on and 21:00 today', () => {
    const at11 = candidates(
      resolve({ type: 'TIME', weekday: 5, hour: 11, minute: 0 }, ANCHOR, UTC, {
        direction: 'ahead',
      }),
    )
    expect(at11.map((c) => c.value.at)).toEqual(['2002-07-12T11:00', '2002-07-12T23:00'])
    for (const c of at11)
      expect(Object.keys(c.choices).sort()).toEqual(['day_occurrence', 'hour_half'])
    const at9 = candidates(
      resolve({ type: 'TIME', weekday: 5, hour: 9, minute: 0 }, ANCHOR, UTC, {
        direction: 'ahead',
      }),
    )
    expect(at9.map((c) => c.value.at).sort()).toEqual(['2002-07-12T21:00', '2002-07-19T09:00'])
    const behind = candidates(
      resolve({ type: 'TIME', weekday: 5, hour: 11, minute: 0 }, ANCHOR, UTC, {
        direction: 'behind',
      }),
    )
    expect(behind.map((c) => c.value.at).sort()).toEqual(['2002-07-05T11:00', '2002-07-05T23:00'])
  })

  test('relation next on a weekday still ahead in the ISO week: coming, following_week, or both', () => {
    const expr = { type: 'DATE', weekday: 5, relation: 'next' }
    const both = candidates(resolve(expr, TUE, MADRID))
    expect(both.map((c) => c.value.at)).toEqual(['2026-11-27', '2026-12-04'])
    expect(both.map((c) => c.choices.next_weekday)).toEqual(['coming', 'following_week'])
    expect(ats(resolve(expr, TUE, MADRID, { nextWeekday: 'coming' }))).toEqual(['2026-11-27'])
    expect(ats(resolve(expr, TUE, MADRID, { nextWeekday: 'following_week' }))).toEqual([
      '2026-12-04',
    ])
  })

  test('relation next on a weekday already passed in the ISO week is one reading; this and last on weekdays', () => {
    expect(one({ type: 'DATE', weekday: 1, relation: 'next' }, TUE, MADRID).value).toMatchObject({
      at: '2026-11-30',
    })
    expect(one({ type: 'DATE', weekday: 1, relation: 'this' }, TUE, MADRID).value).toMatchObject({
      at: '2026-11-23',
    })
    expect(one({ type: 'DATE', weekday: 5, relation: 'this' }, TUE, MADRID).value).toMatchObject({
      at: '2026-11-27',
    })
    expect(one({ type: 'DATE', weekday: 5, relation: 'last' }, TUE, MADRID).value).toMatchObject({
      at: '2026-11-20',
    })
  })

  test('relation on months: next December in November is this year or next; last December is 2025; this March is 2026-03', () => {
    const next = candidates(resolve({ type: 'DATE', month: 12, relation: 'next' }, TUE, MADRID))
    expect(next.map((c) => c.value.at)).toEqual(['2026-12', '2027-12'])
    expect(next.map((c) => c.choices.next_period)).toEqual(['this_year', 'next_year'])
    expect(
      ats(
        resolve({ type: 'DATE', month: 12, relation: 'next' }, TUE, MADRID, {
          nextPeriod: 'this_year',
        }),
      ),
    ).toEqual(['2026-12'])
    expect(
      ats(
        resolve({ type: 'DATE', month: 12, relation: 'next' }, TUE, MADRID, {
          nextPeriod: 'next_year',
        }),
      ),
    ).toEqual(['2027-12'])
    expect(one({ type: 'DATE', month: 12, relation: 'last' }, TUE, MADRID).value).toMatchObject({
      at: '2025-12',
    })
    expect(one({ type: 'DATE', month: 3, relation: 'this' }, TUE, MADRID).value).toMatchObject({
      at: '2026-03',
    })
    expect(one({ type: 'DATE', month: 3, relation: 'next' }, TUE, MADRID).value).toMatchObject({
      at: '2027-03',
    })
  })

  test('relation alone, with no target unit or offset, is invalid_value', () => {
    expect(codeOf(() => resolve({ type: 'DATE', relation: 'next' }))).toBe('invalid_value')
  })

  test('a yearless month and day under ahead, behind and both', () => {
    const expr = { type: 'DATE', month: 3, day: 14 }
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'ahead' }))).toEqual(['2027-03-14'])
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'behind' }))).toEqual(['2026-03-14'])
    expect(ats(resolve(expr, TUE, MADRID))).toEqual(['2026-03-14', '2027-03-14'])
  })

  test('29 February searches up to 8 years: 2028 ahead and 2024 behind from November 2026; 2104 ahead from 2097 (2100 is no leap year)', () => {
    const expr = { type: 'DATE', month: 2, day: 29 }
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'ahead' }))).toEqual(['2028-02-29'])
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'behind' }))).toEqual(['2024-02-29'])
    expect(
      ats(resolve(expr, parseInstant('2097-06-01T12:00:00Z'), UTC, { direction: 'ahead' })),
    ).toEqual(['2104-02-29'])
    expect(
      ats(resolve(expr, parseInstant('2103-06-01T12:00:00Z'), UTC, { direction: 'behind' })),
    ).toEqual(['2096-02-29'])
  })

  test('a day without a month: 30 behind from 24 November is 30 October; ahead is 30 November', () => {
    expect(ats(resolve({ type: 'DATE', day: 30 }, TUE, MADRID, { direction: 'behind' }))).toEqual([
      '2026-10-30',
    ])
    expect(ats(resolve({ type: 'DATE', day: 30 }, TUE, MADRID, { direction: 'ahead' }))).toEqual([
      '2026-11-30',
    ])
  })

  test('calendar and elapsed offsets, and next week as an ISO week', () => {
    expect(
      one({ type: 'DATE', offset: { unit: 'day', count: -1 } }, TUE, MADRID).value,
    ).toMatchObject({ at: '2026-11-23', precision: 'day' })
    expect(
      one({ type: 'TIME', offset: { unit: 'hour', count: 2 } }, TUE, MADRID).value,
    ).toMatchObject({ at: '2026-11-24T12:00', precision: 'minute', zone: MADRID })
    expect(
      one({ type: 'TIME', offset: { unit: 'second', count: 30 } }, TUE, MADRID).value,
    ).toMatchObject({ at: '2026-11-24T10:00:30', precision: 'second' })
    expect(
      one({ type: 'DATE', offset: { unit: 'month', count: 1 } }, TUE, MADRID).value,
    ).toMatchObject({ at: '2026-12', precision: 'month' })
    expect(
      one({ type: 'DATE', offset: { unit: 'year', count: -1 } }, TUE, MADRID).value,
    ).toMatchObject({ at: '2025', precision: 'year' })
    expect(
      one({ type: 'DATE', offset: { unit: 'week', count: 2 } }, TUE, MADRID).value,
    ).toMatchObject({ precision: 'day', at: '2026-12-08' })
    expect(
      one({ type: 'DATE', relation: 'next', offset: { unit: 'week', count: 1 } }, TUE, MADRID)
        .value,
    ).toMatchObject({ at: '2026-W49', precision: 'week' })
    expect(
      one({ type: 'DATE', relation: 'last', offset: { unit: 'week', count: -1 } }, TUE, MADRID)
        .value,
    ).toMatchObject({ at: '2026-W47', precision: 'week' })
  })

  test('seasons (northern and southern), quarters, quadrimesters and semesters', () => {
    const expr = { type: 'DATE', season: 'spring' }
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'ahead' }))).toEqual(['2027-21'])
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'behind' }))).toEqual(['2026-21'])
    expect(
      ats(resolve({ ...expr, hemisphere: 'south' }, TUE, MADRID, { direction: 'ahead' })),
    ).toEqual(['2027-29'])
    expect(ats(resolve(expr, TUE, MADRID, { direction: 'ahead', hemisphere: 'south' }))).toEqual([
      '2027-29',
    ])
    expect(one({ type: 'DATE', year: 2026, quarter: 2 }).value).toMatchObject({
      at: '2026-34',
      precision: 'quarter',
    })
    expect(one({ type: 'DATE', year: 2026, quadrimester: 2 }).value).toMatchObject({
      at: '2026-38',
      precision: 'quadrimester',
    })
    expect(one({ type: 'DATE', year: 2026, semester: 2 }).value).toMatchObject({
      at: '2026-41',
      precision: 'semester',
    })
  })

  test('centuries and decades: 15 is 1401 century, 5 BCE is -000499 century, 1990 is 1990 decade', () => {
    expect(one({ type: 'DATE', century: 15 }).value).toMatchObject({
      at: '1401',
      precision: 'century',
    })
    expect(one({ type: 'DATE', century: 5, era: 'bce' }).value).toMatchObject({
      at: '-000499',
      precision: 'century',
    })
    expect(one({ type: 'DATE', decade: 1990 }).value).toMatchObject({
      at: '1990',
      precision: 'decade',
    })
    expect(one({ type: 'DATE', year: 44, era: 'bce' }).value).toMatchObject({
      at: '-000043',
      precision: 'year',
    })
  })

  test('daypart alone is precision daypart; with an hour it settles it: night 10 is 22, night 3 is 03, night 12 is 00; morning 12 is 00; afternoon 12 is 12', () => {
    expect(one({ type: 'TIME', daypart: 'morning' }).value).toMatchObject({
      at: '2002-07-12',
      precision: 'daypart',
      daypart: 'morning',
    })
    expect(one({ type: 'TIME', daypart: 'night' }).value).toMatchObject({
      precision: 'daypart',
      daypart: 'night',
    })
    const hourOf = (hour: number, daypart: string) => one({ type: 'TIME', hour, daypart }).value.at
    expect(hourOf(10, 'night')).toBe('2002-07-12T22')
    expect(hourOf(3, 'night')).toBe('2002-07-12T03')
    expect(hourOf(12, 'night')).toBe('2002-07-12T00')
    expect(hourOf(7, 'morning')).toBe('2002-07-12T07')
    expect(hourOf(12, 'morning')).toBe('2002-07-12T00')
    expect(hourOf(12, 'afternoon')).toBe('2002-07-12T12')
    expect(hourOf(6, 'evening')).toBe('2002-07-12T18')
  })

  test('ranges: 1 to 5 March and March 1 to 5 both resolve 2026-03-01..2026-03-05', () => {
    const want = {
      kind: 'interval',
      start: { at: '2026-03-01', precision: 'day' },
      end: { at: '2026-03-05', precision: 'day' },
    }
    expect(
      one({
        type: 'DATE',
        beginPoint: { type: 'DATE', day: 1 },
        endPoint: { type: 'DATE', year: 2026, month: 3, day: 5 },
      }).value,
    ).toMatchObject(want)
    expect(
      one({
        type: 'DATE',
        beginPoint: { type: 'DATE', year: 2026, month: 3, day: 1 },
        endPoint: { type: 'DATE', day: 5 },
      }).value,
    ).toMatchObject(want)
  })

  test('ranges: 10pm to 2am crosses midnight and ends T01 at hour; 10 to 2pm gives two hour_half candidates', () => {
    const night = one(
      {
        type: 'TIME',
        beginPoint: { type: 'TIME', hour: 10, meridiem: 'pm' },
        endPoint: { type: 'TIME', hour: 2, meridiem: 'am' },
      },
      TUE,
      MADRID,
    ).value
    expect(night).toMatchObject({
      kind: 'interval',
      start: { at: '2026-11-24T22', precision: 'hour' },
      end: { at: '2026-11-25T01', precision: 'hour' },
    })
    const two = candidates(
      resolve(
        {
          type: 'TIME',
          beginPoint: { type: 'TIME', hour: 10 },
          endPoint: { type: 'TIME', hour: 2, meridiem: 'pm' },
        },
        TUE,
        MADRID,
      ),
    )
    expect(two).toHaveLength(2)
    expect(two.map((c) => c.choices.hour_half).sort()).toEqual(['am', 'pm'])
  })

  test('ranges: the 1850s to the 1890s, Q1 to Q3, today to next Friday', () => {
    expect(
      one({
        type: 'DATE',
        beginPoint: { type: 'DATE', decade: 1850 },
        endPoint: { type: 'DATE', decade: 1890 },
      }).value,
    ).toMatchObject({
      kind: 'interval',
      start: { at: '1850', precision: 'decade' },
      end: { at: '1890', precision: 'decade' },
    })
    expect(
      one({
        type: 'DATE',
        beginPoint: { type: 'DATE', year: 2026, quarter: 1 },
        endPoint: { type: 'DATE', quarter: 3 },
      }).value,
    ).toMatchObject({ kind: 'interval', start: { at: '2026-33' }, end: { at: '2026-35' } })
    expect(
      one(
        {
          type: 'DATE',
          beginPoint: { type: 'DATE', offset: { unit: 'day', count: 0 } },
          endPoint: { type: 'DATE', weekday: 5, relation: 'next' },
        },
        TUE,
        MADRID,
        { nextWeekday: 'coming' },
      ).value,
    ).toMatchObject({ kind: 'interval', start: { at: '2026-11-24' }, end: { at: '2026-11-27' } })
  })

  test('mod APPROX sets approx on a point; BEFORE and AFTER give open-ended intervals', () => {
    expect(one({ type: 'DATE', year: 2026, month: 5, mod: 'APPROX' }).value).toMatchObject({
      at: '2026-05',
      precision: 'month',
      approx: true,
    })
    expect(one({ type: 'DATE', year: 2026, month: 5, mod: 'BEFORE' }).value).toMatchObject({
      start: 'open',
      end: { at: '2026-04' },
    })
    expect(one({ type: 'DATE', year: 2026, month: 5, mod: 'AFTER' }).value).toMatchObject({
      start: { at: '2026-06' },
      end: 'open',
    })
  })

  test('SET: every Monday, every 14 March, 1st of every month; every Monday at 9 gives two hour_half recurrences', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1 }, TUE, MADRID).value).toMatchObject({
      kind: 'recurrence',
      rule: 'FREQ=WEEKLY;BYDAY=MO',
    })
    expect(
      one({ type: 'SET', quant: 'EVERY', month: 3, day: 14 }, TUE, MADRID).value,
    ).toMatchObject({ rule: 'FREQ=YEARLY;BYMONTH=3;BYMONTHDAY=14' })
    expect(
      one({ type: 'SET', quant: 'EVERY', day: 1, duration: 'P1M' }, TUE, MADRID).value,
    ).toMatchObject({ rule: 'FREQ=MONTHLY;BYMONTHDAY=1' })
    const nine = candidates(
      resolve({ type: 'SET', quant: 'EVERY', weekday: 1, hour: 9 }, TUE, MADRID),
    )
    expect(nine).toHaveLength(2)
    expect(nine.map((c) => c.choices.hour_half)).toEqual(['am', 'pm'])
    for (const c of nine)
      expect(c.value).toMatchObject({ kind: 'recurrence', rule: 'FREQ=WEEKLY;BYDAY=MO' })
  })

  test('candidates are non-empty and ordered; an explicit zone on the expression wins and an unambiguous expression has empty choices', () => {
    const r = candidates(resolve({ type: 'TIME', hour: 2, minute: 30 }, TUE, MADRID))
    expect(r.length).toBeGreaterThan(1)
    const first = rawSpan(r[0]!.value as never).start!
    const second = rawSpan(r[1]!.value as never).start!
    expect(first.sec < second.sec).toBe(true)
    expect(one({ type: 'DATE', year: 2026, month: 5, day: 3 }).choices).toEqual({})
  })

  test('the spec’s example: next Friday at 5 pm, approximately, said Tuesday 2026-11-24 in Madrid', () => {
    expect(
      resolve(
        { type: 'TIME', weekday: 5, relation: 'next', hour: 5, meridiem: 'pm', mod: 'APPROX' },
        TUE,
        MADRID,
      ),
    ).toEqual({
      status: 'ok',
      candidates: [
        {
          value: {
            kind: 'point',
            at: '2026-11-27T17',
            precision: 'hour',
            zone: MADRID,
            approx: true,
          },
          choices: { next_weekday: 'coming' },
          assumed: [{ key: 'week_start', value: 'monday' }],
        },
        {
          value: {
            kind: 'point',
            at: '2026-12-04T17',
            precision: 'hour',
            zone: MADRID,
            approx: true,
          },
          choices: { next_weekday: 'following_week' },
          assumed: [{ key: 'week_start', value: 'monday' }],
        },
      ],
    })
  })
})

describe('toTimes across clock changes, year ends and leap days', () => {
  const ZONES = ['Europe/Madrid', 'America/New_York', 'America/Santiago', 'Australia/Lord_Howe']

  test('spring-forward: 02:30 Madrid on 29 March 2026 is 03:30+02:00; 02:15 Lord Howe on 4 October 2026 is 02:45+11:00', () => {
    const madrid = one(
      { type: 'TIME', year: 2026, month: 3, day: 29, hour: 2, minute: 30, clock24: true },
      TUE,
      MADRID,
    ).value
    expect(madrid).toMatchObject({ at: '2026-03-29T03:30', precision: 'minute', zone: MADRID })
    expect(rawSpan(madrid as never).start).toEqual(parseInstant('2026-03-29T01:30:00Z'))
    const lh = one(
      { type: 'TIME', year: 2026, month: 10, day: 4, hour: 2, minute: 15, clock24: true },
      parseInstant('2026-10-01T00:00:00Z'),
      'Australia/Lord_Howe',
    ).value
    expect(lh).toMatchObject({ at: '2026-10-04T02:45' })
    expect(rawSpan(lh as never).start).toEqual(parseInstant('2026-10-03T15:45:00Z'))
  })

  test('fall-back: the first pass is kept by wall clock, and an elapsed offset onto the second pass takes the fixed offset', () => {
    const first = one(
      { type: 'TIME', year: 2026, month: 10, day: 25, hour: 2, minute: 30, clock24: true },
      TUE,
      MADRID,
    ).value
    expect(rawSpan(first as never).start).toEqual(parseInstant('2026-10-25T00:30:00Z'))
    const second = one(
      { type: 'TIME', offset: { unit: 'hour', count: 1 } },
      parseInstant('2026-10-25T00:30:00Z'),
      MADRID,
    ).value
    expect(second).toMatchObject({ at: '2026-10-25T02:30', precision: 'minute', zone: '+01:00' })
  })

  test('year end: an endPoint rolls over, a day offset crosses 31 December, a next January is 2027, yearless dates turn the year', () => {
    const anchor = parseInstant('2026-12-31T12:00:00Z')
    expect(
      one(
        {
          type: 'TIME',
          beginPoint: { type: 'TIME', hour: 23, clock24: true },
          endPoint: { type: 'TIME', hour: 1, clock24: true },
        },
        anchor,
        UTC,
      ).value,
    ).toMatchObject({ start: { at: '2026-12-31T23' }, end: { at: '2027-01-01T00' } })
    expect(
      one({ type: 'DATE', offset: { unit: 'day', count: 1 } }, anchor, UTC).value,
    ).toMatchObject({ at: '2027-01-01' })
    expect(one({ type: 'DATE', month: 1, relation: 'next' }, anchor, UTC).value).toMatchObject({
      at: '2027-01',
    })
    expect(
      ats(resolve({ type: 'DATE', month: 1, day: 1 }, anchor, UTC, { direction: 'ahead' })),
    ).toEqual(['2027-01-01'])
    expect(
      ats(resolve({ type: 'DATE', month: 1, day: 1 }, anchor, UTC, { direction: 'behind' })),
    ).toEqual(['2026-01-01'])
    expect(
      one({ type: 'DATE', relation: 'next', offset: { unit: 'week', count: 1 } }, anchor, UTC)
        .value,
    ).toMatchObject({ at: '2027-W01', precision: 'week' })
  })

  test('leap days in 2024, 2028 and 2026: 28 February plus a day, and yearless 29 February', () => {
    const day = (iso: string) => parseInstant(`${iso}T12:00:00Z`)
    expect(
      one({ type: 'DATE', offset: { unit: 'day', count: 1 } }, day('2024-02-28'), UTC).value,
    ).toMatchObject({ at: '2024-02-29' })
    expect(
      one({ type: 'DATE', offset: { unit: 'day', count: 1 } }, day('2028-02-28'), UTC).value,
    ).toMatchObject({ at: '2028-02-29' })
    expect(
      one({ type: 'DATE', offset: { unit: 'day', count: 1 } }, day('2026-02-28'), UTC).value,
    ).toMatchObject({ at: '2026-03-01' })
    expect(
      ats(
        resolve({ type: 'DATE', month: 2, day: 29 }, day('2028-02-28'), UTC, {
          direction: 'ahead',
        }),
      ),
    ).toEqual(['2028-02-29'])
    expect(
      ats(
        resolve({ type: 'DATE', month: 2, day: 29 }, day('2028-03-01'), UTC, {
          direction: 'ahead',
        }),
      ),
    ).toEqual(['2032-02-29'])
    expect(
      ats(
        resolve({ type: 'DATE', month: 2, day: 29 }, day('2028-03-01'), UTC, {
          direction: 'behind',
        }),
      ),
    ).toEqual(['2028-02-29'])
    expect(
      codeOf(() =>
        resolve({ type: 'DATE', year: 2026, month: 2, day: 29 }, day('2026-01-01'), UTC),
      ),
    ).toBe('invalid_calendar_date')
    expect(
      one({ type: 'DATE', year: 2024, month: 2, day: 29 }, day('2026-01-01'), UTC).value,
    ).toMatchObject({ at: '2024-02-29' })
  })

  test('day and hour offsets from anchors around every clock change equal Temporal’s in each zone', () => {
    const anchors = [
      '2026-03-28T22:30:00Z',
      '2026-03-29T00:30:00Z',
      '2026-03-29T01:30:00Z',
      '2026-10-24T22:30:00Z',
      '2026-10-25T00:30:00Z',
      '2026-10-25T01:30:00Z',
      '2026-03-08T06:30:00Z',
      '2026-11-01T05:30:00Z',
      '2026-09-06T03:30:00Z',
      '2026-04-04T02:30:00Z',
      '2026-10-03T14:30:00Z',
      '2026-04-04T14:30:00Z',
      '2024-02-28T23:30:00Z',
      '2026-12-31T23:30:00Z',
    ]
    const bad: string[] = []
    for (const zone of ZONES) {
      for (const a of anchors) {
        const anchor = parseInstant(a)
        const zdt = Temporal.Instant.from(a).toZonedDateTimeISO(zone)
        for (const k of [-30, -2, -1, 1, 2, 30]) {
          const day = candidates(
            resolve({ type: 'DATE', offset: { unit: 'day', count: k } }, anchor, zone),
          )[0]!.value.at
          if (day !== zdt.toPlainDate().add({ days: k }).toString()) bad.push(`${zone} ${a} ${k} d`)
          const hour = candidates(
            resolve({ type: 'TIME', offset: { unit: 'hour', count: k } }, anchor, zone),
          )[0]!.value
          const wantMs = Math.floor((Date.parse(a) + k * 3600_000) / 60_000) * 60_000
          if (Number(rawSpan(hour as never).start!.sec) * 1000 !== wantMs)
            bad.push(`${zone} ${a} ${k} h`)
        }
      }
    }
    expect(bad).toEqual([])
  })

  test('errors: bad zones, non-existent dates, inverted ranges, out-of-range fields, era with year 0, incompatible mod, empty expressions', () => {
    expect(codeOf(() => resolve({ type: 'DATE', day: 1 }, ANCHOR, 'Not/AZone'))).toBe(
      'invalid_zone',
    )
    expect(codeOf(() => resolve({ type: 'TIME', hour: 1, zone: 'Not/AZone' }))).toBe('invalid_zone')
    expect(codeOf(() => resolve({ type: 'DATE', year: 2026, month: 2, day: 30 }))).toBe(
      'invalid_calendar_date',
    )
    expect(
      codeOf(() =>
        resolve({
          type: 'DATE',
          beginPoint: { type: 'DATE', year: 2026, month: 3, day: 5 },
          endPoint: { type: 'DATE', year: 2026, month: 3, day: 1 },
        }),
      ),
    ).toBe('inverted_interval')
    expect(codeOf(() => resolve({ type: 'TIME', hour: 25 }))).toBe('invalid_value')
    expect(codeOf(() => resolve({ type: 'TIME', hour: 1, minute: 60 }))).toBe('invalid_value')
    expect(codeOf(() => resolve({ type: 'DATE', month: 13 }))).toBe('invalid_value')
    expect(codeOf(() => resolve({ type: 'DATE', year: 0, era: 'bce' }))).toBe('invalid_value')
    expect(codeOf(() => resolve({ type: 'DATE', year: 2020, mod: 'LESS_THAN' }))).toBe(
      'invalid_value',
    )
    expect(codeOf(() => resolve({ type: 'DATE' }))).toBe('invalid_value')
    expect(codeOf(() => resolve({ type: 'SET', duration: 'P1W', freq: '0X' }))).toBe(
      'invalid_value',
    )
    expect(codeOf(() => resolve({ type: 'SET', duration: 'P1W', freq: 'twice' }))).toBe(
      'invalid_value',
    )
  })
})
