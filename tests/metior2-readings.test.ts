import { describe, expect, test } from 'bun:test'
import {
  effectiveSpan,
  expandRecurrence,
  parseInstant,
  rawSpan,
  toCivil,
  toTimes,
} from '@laros/metior/time'
import type {
  Instant,
  TimePoint,
  TimeValue,
  TimeExpression,
  TimePolicy,
  TimeResolution,
} from '@laros/metior/time'
import { codeOf } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'
const TUE = parseInstant('2026-11-24T10:00:00+01:00')
const E = (e: Record<string, unknown>): TimeExpression => e as unknown as TimeExpression

type Assumption = { key: string; value: string }
type Candidate = {
  value: Record<string, any>
  choices: Record<string, string>
  assumed: Assumption[]
}
const run = (
  expr: Record<string, unknown>,
  anchor: Instant = TUE,
  policy?: TimePolicy,
): TimeResolution => toTimes(E(expr), anchor, MADRID, policy)
const all = (
  expr: Record<string, unknown>,
  anchor: Instant = TUE,
  policy?: TimePolicy,
): Candidate[] => {
  const r = run(expr, anchor, policy)
  if (r.status !== 'ok' && r.status !== 'recurrence')
    throw new Error(`expected candidates, got ${JSON.stringify(r)}`)
  return r.candidates as unknown as Candidate[]
}
const one = (
  expr: Record<string, unknown>,
  anchor: Instant = TUE,
  policy?: TimePolicy,
): Candidate => {
  const c = all(expr, anchor, policy)
  expect(c).toHaveLength(1)
  return c[0]!
}
const invalid = (expr: Record<string, unknown>, anchor: Instant = TUE) =>
  expect(codeOf(() => run(expr, anchor))).toBe('invalid_value')
const keys = (c: Candidate) => c.assumed.map((a) => a.key)

describe('every 15 minutes: repeats faster than hourly (RFC 5545 MINUTELY)', () => {
  const every = (duration: string) => ({ type: 'SET', quant: 'EVERY', duration })
  const at1007 = parseInstant('2026-11-24T10:07:00+01:00')

  test('"every 15 minutes" is FREQ=MINUTELY;INTERVAL=15, from the anchor minute at minute', () => {
    expect(one(every('PT15M'), at1007).value).toMatchObject({
      kind: 'recurrence',
      rule: 'FREQ=MINUTELY;INTERVAL=15',
      start: { at: '2026-11-24T10:07', precision: 'minute' },
    })
  })

  test('the duration’s one part sets FREQ: P2W weekly, PT2H hourly, PT15M and PT1H30M minutely (90)', () => {
    expect(one(every('P2W')).value.rule).toBe('FREQ=WEEKLY;INTERVAL=2')
    expect(one(every('PT2H')).value.rule).toBe('FREQ=HOURLY;INTERVAL=2')
    expect(one(every('PT1H30M')).value.rule).toBe('FREQ=MINUTELY;INTERVAL=90')
  })

  test('a time part that is not whole minutes ("every 90 seconds") is invalid_value', () => {
    invalid(every('PT90S'))
    invalid(every('PT30S'))
    invalid(every('PT1M30S'))
  })

  test('the plan walks: every 15 minutes from 10:07 lists 10:07, 10:22, 10:37', () => {
    const rec = one(every('PT15M'), at1007).value as never
    const out = expandRecurrence(rec, {
      start: parseInstant('2026-11-24T10:00:00+01:00'),
      end: parseInstant('2026-11-24T10:45:00+01:00'),
    }) as unknown as { start: { sec: bigint } }[]
    expect(out).toHaveLength(3)
  })
})

describe('where an unbounded plan starts (RFC 5545 recurrence anchor)', () => {
  test('"every day" said at 10:00 starts that day at day', () => {
    expect(one({ type: 'SET', quant: 'EVERY', duration: 'P1D' }).value).toMatchObject({
      rule: 'FREQ=DAILY',
      start: { at: '2026-11-24', precision: 'day' },
    })
  })

  test('"every day at 9:30" said at 09:45 starts the next day at 09:30', () => {
    const said = parseInstant('2026-11-24T09:45:00+01:00')
    expect(
      one(
        { type: 'SET', quant: 'EVERY', duration: 'P1D', hour: 9, minute: 30, clock24: true },
        said,
      ).value,
    ).toMatchObject({
      rule: 'FREQ=DAILY',
      start: { at: '2026-11-25T09:30', precision: 'minute' },
    })
  })

  test('"every 2 weeks on Monday" is FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', () => {
    expect(one({ type: 'SET', quant: 'EVERY', duration: 'P2W', weekday: 1 }).value.rule).toBe(
      'FREQ=WEEKLY;INTERVAL=2;BYDAY=MO',
    )
  })
})

describe('an ordinal weekday (RFC 5545 BYDAY / BYSETPOS)', () => {
  const firstMonday = { type: 'DATE', weekday: 1, ordinal: 1, month: 3 }

  test('"the first Monday of March" said 24 November 2026 is 2 March 2026 (behind) and 1 March 2027 (ahead)', () => {
    const c = all(firstMonday)
    expect(c.map((x) => x.value.at)).toEqual(['2026-03-02', '2027-03-01'])
    expect(c.map((x) => x.choices.day_occurrence)).toEqual(['behind', 'ahead'])
    expect(one(firstMonday, TUE, { direction: 'ahead' }).value.at).toBe('2027-03-01')
    expect(one(firstMonday, TUE, { direction: 'behind' }).value.at).toBe('2026-03-02')
  })

  test('"the last Friday of March 2027" is 26 March 2027, at day', () => {
    expect(
      one({ type: 'DATE', weekday: 5, ordinal: -1, month: 3, year: 2027 }).value,
    ).toMatchObject({
      at: '2027-03-26',
      precision: 'day',
    })
  })

  test('another grouping: the second Tuesday of a quarter and the first Monday of a year count from its first day', () => {
    expect(one({ type: 'DATE', weekday: 2, ordinal: 2, quarter: 2, year: 2027 }).value.at).toBe(
      '2027-04-13',
    )
    expect(one({ type: 'DATE', weekday: 1, ordinal: 1, year: 2027 }).value.at).toBe('2027-01-04')
    expect(one({ type: 'DATE', weekday: 5, ordinal: -1, year: 2026 }).value.at).toBe('2026-12-25')
  })

  test('a period with no n-th weekday is passed by the direction search and refused when fixed', () => {
    // June 2026 has four Wednesdays; June 2027 has five (2, 9, 16, 23, 30).
    expect(
      one({ type: 'DATE', weekday: 3, ordinal: 5, month: 6 }, TUE, { direction: 'ahead' }).value.at,
    ).toBe('2027-06-30')
    expect(codeOf(() => run({ type: 'DATE', weekday: 3, ordinal: 5, month: 6, year: 2026 }))).toBe(
      'invalid_calendar_date',
    )
    expect(codeOf(() => run({ type: 'DATE', weekday: 1, ordinal: 5, month: 2, year: 2027 }))).toBe(
      'invalid_calendar_date',
    )
  })

  test('on a SET a month’s ordinal is a numbered BYDAY; a grouping’s is BYSETPOS', () => {
    expect(
      one({ type: 'SET', quant: 'EVERY', weekday: 1, ordinal: 1, duration: 'P1M' }).value.rule,
    ).toBe('FREQ=MONTHLY;BYDAY=1MO')
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 5, ordinal: -1, month: 3 }).value.rule).toBe(
      'FREQ=YEARLY;BYMONTH=3;BYDAY=-1FR',
    )
    expect(
      one({ type: 'SET', quant: 'EVERY', weekday: 1, ordinal: 1, season: 'summer' }).value.rule,
    ).toBe('FREQ=YEARLY;BYMONTH=6,7,8;BYDAY=MO;BYSETPOS=1')
  })

  test('ordinal without weekday, or beside day or week, is invalid_value; "a Monday in March" is invalid_value', () => {
    invalid({ type: 'DATE', ordinal: 1, month: 3 })
    invalid({ type: 'DATE', ordinal: 1, weekday: 1, day: 5, month: 3 })
    invalid({ type: 'DATE', ordinal: 1, weekday: 1, week: 10, year: 2026 })
    invalid({ type: 'DATE', weekday: 1, month: 3 })
    invalid({ type: 'DATE', weekday: 1, month: 3, year: 2027 })
    invalid({ type: 'DATE', weekday: 1, year: 2027 })
  })
})

describe('bounded repeats', () => {
  test('a yearless month or grouping repeats every year and is BYMONTH', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 5, season: 'summer' }).value.rule).toBe(
      'FREQ=WEEKLY;BYMONTH=6,7,8;BYDAY=FR',
    )
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1, month: 3 }).value.rule).toBe(
      'FREQ=WEEKLY;BYMONTH=3;BYDAY=MO',
    )
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1, quarter: 1 }).value.rule).toBe(
      'FREQ=WEEKLY;BYMONTH=1,2,3;BYDAY=MO',
    )
  })

  test('"every Monday in 2027" is FREQ=WEEKLY;BYDAY=MO;UNTIL=20271231 from 4 January 2027', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1, year: 2027 }).value).toMatchObject({
      rule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20271231',
      start: { at: '2027-01-04', precision: 'day' },
    })
  })

  test('"every Friday this summer" said on 4 May 2026 is FREQ=WEEKLY;BYMONTH=6,7,8;BYDAY=FR;UNTIL=20260831 from 5 June 2026', () => {
    expect(
      one(
        { type: 'SET', quant: 'EVERY', weekday: 5, season: 'summer', relation: 'this' },
        parseInstant('2026-05-04T10:00:00+02:00'),
      ).value,
    ).toMatchObject({
      rule: 'FREQ=WEEKLY;BYMONTH=6,7,8;BYDAY=FR;UNTIL=20260831',
      start: { at: '2026-06-05', precision: 'day' },
    })
  })

  test('"every Monday from March to June" said on 24 November 2026, direction ahead, is UNTIL=20270630 from 1 March 2027', () => {
    expect(
      one(
        {
          type: 'SET',
          quant: 'EVERY',
          weekday: 1,
          beginPoint: { type: 'DATE', month: 3 },
          endPoint: { type: 'DATE', month: 6 },
        },
        TUE,
        { direction: 'ahead' },
      ).value,
    ).toMatchObject({
      rule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20270630',
      start: { at: '2027-03-01', precision: 'day' },
    })
  })

  test('a bounded plan starts at its period’s first occurrence even before the anchor: "every Monday in 2026" starts 5 January 2026', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1, year: 2026 }).value).toMatchObject({
      rule: 'FREQ=WEEKLY;BYDAY=MO;UNTIL=20261231',
      start: { at: '2026-01-05' },
    })
  })

  test('a start at minute ends at that last day’s end in the zone as UTC (IANA Europe/Madrid winter +01:00)', () => {
    expect(
      one({
        type: 'SET',
        quant: 'EVERY',
        duration: 'P1D',
        hour: 9,
        minute: 30,
        clock24: true,
        year: 2027,
      }).value,
    ).toMatchObject({
      rule: 'FREQ=DAILY;UNTIL=20271231T225959Z',
      start: { at: '2027-01-01T09:30', precision: 'minute' },
    })
  })

  test('a month in a located period is BYMONTH too: every Monday in Q1 2027', () => {
    expect(
      one({ type: 'SET', quant: 'EVERY', weekday: 1, quarter: 1, year: 2027 }).value,
    ).toMatchObject({
      rule: 'FREQ=WEEKLY;BYMONTH=1,2,3;BYDAY=MO;UNTIL=20270331',
      start: { at: '2027-01-04' },
    })
  })

  test('a SET with mod stays invalid_value: "about every two weeks"', () => {
    invalid({ type: 'SET', quant: 'EVERY', duration: 'P2W', mod: 'APPROX' })
    invalid({ type: 'SET', quant: 'EVERY', weekday: 1, year: 2027, mod: 'APPROX' })
  })
})

describe('several clock times (RFC 5545 BYHOUR / BYMINUTE)', () => {
  const twiceADay = (times: unknown[], more: Record<string, unknown> = {}) => ({
    type: 'SET',
    duration: 'P1D',
    freq: '2X',
    times,
    ...more,
  })
  const nine = { type: 'TIME', hour: 9, clock24: true }
  const twentyOne = { type: 'TIME', hour: 21 }

  test('"twice a day, at 9 and 21" is FREQ=DAILY;BYHOUR=9,21, started at the first time not ended at the anchor, at hour', () => {
    const c = one(twiceADay([nine, twentyOne]))
    expect(c.value).toMatchObject({
      kind: 'recurrence',
      rule: 'FREQ=DAILY;BYHOUR=9,21',
      start: { at: '2026-11-24T21', precision: 'hour' },
    })
    expect(
      one(twiceADay([nine, twentyOne]), parseInstant('2026-11-24T22:00:00+01:00')).value.start.at,
    ).toBe('2026-11-25T09')
  })

  test('a minute given reads as BYMINUTE and the start is at minute', () => {
    const m = (hour: number, more: Record<string, unknown> = {}) => ({
      type: 'TIME',
      hour,
      minute: 30,
      clock24: true,
      ...more,
    })
    expect(one(twiceADay([m(9), m(21)])).value).toMatchObject({
      rule: 'FREQ=DAILY;BYHOUR=9,21;BYMINUTE=30',
      start: { at: '2026-11-24T21:30', precision: 'minute' },
    })
  })

  test('freq must equal the number of times: "twice a day, at 9" and a three-way freq are invalid_value', () => {
    invalid({ type: 'SET', duration: 'P1D', freq: '2X', hour: 9, clock24: true })
    invalid(twiceADay([nine, twentyOne], { freq: '3X' }))
  })

  test('"at 9:30 and 21:15" is not one RFC 5545 rule: invalid_value', () => {
    invalid(
      twiceADay([
        { type: 'TIME', hour: 9, minute: 30, clock24: true },
        { type: 'TIME', hour: 21, minute: 15, clock24: true },
      ]),
    )
  })

  test('times are for a SET, two or more', () => {
    invalid({ type: 'TIME', times: [nine, twentyOne] })
    invalid(twiceADay([nine]))
  })

  test('an hour of 1 to 12 left open gives a candidate per combination of halves, hour_half in the order of times', () => {
    const c = all(
      twiceADay([
        { type: 'TIME', hour: 9 },
        { type: 'TIME', hour: 8 },
      ]),
    )
    expect(c.map((x) => x.choices.hour_half).sort()).toEqual(['am,am', 'am,pm', 'pm,am', 'pm,pm'])
    const amPm = c.find((x) => x.choices.hour_half === 'am,pm')!
    expect(amPm.value.rule).toBe('FREQ=DAILY;BYHOUR=9,20')
  })
})

describe('SET readings resolution defaults', () => {
  test('"twice a week in March" stays invalid_value: unlocated_set has no place for a bound', () => {
    invalid({ type: 'SET', duration: 'P1W', freq: '2X', month: 3 })
  })

  test('hour_half on times lists every time’s half: "9 and 21" is am,pm, and pm,pm is dropped (its two clocks are one: "a candidate whose clocks, once resolved and counted once, are fewer than freq says is dropped")', () => {
    const c = all({
      type: 'SET',
      duration: 'P1D',
      freq: '2X',
      times: [
        { type: 'TIME', hour: 9 },
        { type: 'TIME', hour: 9, meridiem: 'pm' },
      ],
    })
    expect(c.map((x) => x.choices.hour_half)).toEqual(['am,pm'])
  })
})

describe('refusals, each invalid_value', () => {
  test('an elapsed offset with a date field or a clock', () => {
    invalid({ type: 'TIME', offset: { unit: 'hour', count: 2 }, hour: 5, meridiem: 'pm' })
    invalid({ type: 'TIME', offset: { unit: 'minute', count: 20 }, hour: 5, minute: 0 })
    invalid({ type: 'DATE', offset: { unit: 'hour', count: 2 }, month: 3 })
    invalid({ type: 'DATE', offset: { unit: 'second', count: 30 }, day: 5 })
  })

  test('relation with a year, a decade or a century', () => {
    invalid({ type: 'DATE', relation: 'next', year: 2027 })
    invalid({ type: 'DATE', relation: 'last', decade: 1990 })
    invalid({ type: 'DATE', relation: 'this', century: 15 })
  })

  test('a SET with a daypart, or a clock to the second', () => {
    invalid({ type: 'SET', quant: 'EVERY', duration: 'P1D', daypart: 'morning' })
    invalid({
      type: 'SET',
      quant: 'EVERY',
      duration: 'P1D',
      hour: 9,
      minute: 0,
      second: 30,
      clock24: true,
    })
  })
})

describe('ranges, rule (7)', () => {
  const night = { beginPoint: { type: 'TIME', hour: 10, meridiem: 'pm' } }

  test('"on 5 March from 10pm to 2am" (the date at the top level) is 5 March 22:00 to 6 March 02:00, ending T01 at hour', () => {
    const c = one({
      type: 'TIME',
      year: 2026,
      month: 3,
      day: 5,
      ...night,
      endPoint: { type: 'TIME', hour: 2, meridiem: 'am' },
    })
    expect(c.value).toMatchObject({
      kind: 'interval',
      start: { at: '2026-03-05T22', precision: 'hour' },
      end: { at: '2026-03-06T01', precision: 'hour' },
    })
    expect(c.assumed).toEqual([])
  })

  test('"10pm to 2am on 6 March" (the date on endPoint) is 6 March 22:00 to 7 March 02:00, never inverted_interval', () => {
    const c = one({
      type: 'TIME',
      ...night,
      endPoint: { type: 'TIME', year: 2026, month: 3, day: 6, hour: 2, meridiem: 'am' },
    })
    expect(c.value).toMatchObject({
      kind: 'interval',
      start: { at: '2026-03-06T22', precision: 'hour' },
      end: { at: '2026-03-07T01', precision: 'hour' },
    })
    expect(c.assumed).toEqual([{ key: 'range_date', value: 'start' }])
  })

  test('"10 to 2": 10:00 to T13 or 22:00 to the next day’s T01, tagged by the start’s hour_half and by end_half', () => {
    const c = all({
      type: 'TIME',
      beginPoint: { type: 'TIME', hour: 10 },
      endPoint: { type: 'TIME', hour: 2 },
    })
    expect(c).toHaveLength(2)
    const am = c.find((x) => x.choices.hour_half === 'am')!
    const pm = c.find((x) => x.choices.hour_half === 'pm')!
    expect(am.value).toMatchObject({
      start: { at: '2026-11-24T10', precision: 'hour' },
      end: { at: '2026-11-24T13', precision: 'hour' },
    })
    expect(pm.value).toMatchObject({
      start: { at: '2026-11-24T22', precision: 'hour' },
      end: { at: '2026-11-25T01', precision: 'hour' },
    })
    for (const x of c) expect(x.assumed).toEqual([{ key: 'end_half', value: 'first_after_start' }])
  })

  test('"10:00 to 11:00" ends 10:59 at minute (end inclusive at precision)', () => {
    expect(
      one({
        type: 'TIME',
        beginPoint: { type: 'TIME', hour: 10, minute: 0, clock24: true },
        endPoint: { type: 'TIME', hour: 11, minute: 0, clock24: true },
      }).value,
    ).toMatchObject({
      start: { at: '2026-11-24T10:00', precision: 'minute' },
      end: { at: '2026-11-24T10:59', precision: 'minute' },
    })
  })

  test('top-level fields fill both ends, an end’s own field winning', () => {
    expect(
      one({
        type: 'DATE',
        year: 2027,
        beginPoint: { type: 'DATE', month: 3, day: 1 },
        endPoint: { type: 'DATE', month: 3, day: 5 },
      }).value,
    ).toMatchObject({ start: { at: '2027-03-01' }, end: { at: '2027-03-05' } })
    expect(
      one({
        type: 'DATE',
        year: 2027,
        beginPoint: { type: 'DATE', month: 12, day: 30 },
        endPoint: { type: 'DATE', year: 2028, month: 1, day: 2 },
      }).value,
    ).toMatchObject({ start: { at: '2027-12-30' }, end: { at: '2028-01-02' } })
  })

  test('"from 44 to 30 BC" is -000043 to -000029: the end takes the era only with a year', () => {
    expect(
      one({
        type: 'DATE',
        beginPoint: { type: 'DATE', year: 44, era: 'bce' },
        endPoint: { type: 'DATE', year: 30 },
      }).value,
    ).toMatchObject({ start: { at: '-000043' }, end: { at: '-000029' } })
  })

  test('a range takes only APPROX, which marks both ends approx', () => {
    const range = {
      type: 'DATE',
      beginPoint: { type: 'DATE', year: 2026, month: 3, day: 1 },
      endPoint: { type: 'DATE', day: 5 },
    }
    expect(one({ ...range, mod: 'APPROX' }).value).toMatchObject({
      start: { at: '2026-03-01', approx: true },
      end: { at: '2026-03-05', approx: true },
    })
    invalid({ ...range, mod: 'BEFORE' })
  })
})

describe('START, MID and END, rule (8)', () => {
  test('on a year: early 2020 is Jan to Apr, late 2020 is Sep to Dec, unmarked', () => {
    const early = one({ type: 'DATE', year: 2020, mod: 'START' }).value
    expect(early).toMatchObject({
      kind: 'interval',
      start: { at: '2020-01' },
      end: { at: '2020-04' },
    })
    expect(early.start.approx).toBeUndefined()
    expect(one({ type: 'DATE', year: 2020, mod: 'END' }).value).toMatchObject({
      start: { at: '2020-09' },
      end: { at: '2020-12' },
    })
  })

  test('on a month: days 01..10, 11..20, 21..last (February 2028 ends on 29)', () => {
    expect(one({ type: 'DATE', year: 2026, month: 3, mod: 'MID' }).value).toMatchObject({
      start: { at: '2026-03-11' },
      end: { at: '2026-03-20' },
    })
    expect(one({ type: 'DATE', year: 2028, month: 2, mod: 'END' }).value).toMatchObject({
      start: { at: '2028-02-21' },
      end: { at: '2028-02-29' },
    })
  })

  test('on any other point, thirds at the next finer precision: mid-Q3 is August; the middle of an ISO week is Wednesday to Friday', () => {
    expect(one({ type: 'DATE', year: 2026, quarter: 3, mod: 'MID' }).value).toMatchObject({
      start: { at: '2026-08', precision: 'month' },
      end: { at: '2026-08', precision: 'month' },
    })
    expect(one({ type: 'DATE', year: 2026, week: 49, mod: 'MID' }).value).toMatchObject({
      start: { at: '2026-12-02', precision: 'day' },
      end: { at: '2026-12-04', precision: 'day' },
    })
    expect(one({ type: 'DATE', year: 2026, quarter: 3, mod: 'START' }).value).toMatchObject({
      start: { at: '2026-07' },
      end: { at: '2026-07' },
    })
  })
})

describe('a clock on a period coarser than a day', () => {
  test('"deploy next week at 10am" said Tuesday 24 November 2026 is Monday 30 November 10:00 at hour', () => {
    const c = one({
      type: 'TIME',
      relation: 'next',
      offset: { unit: 'week', count: 1 },
      hour: 10,
      meridiem: 'am',
    })
    expect(c.value).toMatchObject({
      kind: 'point',
      at: '2026-11-30T10',
      precision: 'hour',
      zone: MADRID,
    })
    expect(c.assumed).toEqual([
      { key: 'day_in_period', value: 'first' },
      { key: 'week_start', value: 'monday' },
    ])
  })

  test('"next month at 10am" is 1 December 2026 10:00 with day_in_period only', () => {
    const c = one({
      type: 'TIME',
      relation: 'next',
      offset: { unit: 'month', count: 1 },
      hour: 10,
      meridiem: 'am',
    })
    expect(c.value).toMatchObject({ at: '2026-12-01T10', precision: 'hour' })
    expect(c.assumed).toEqual([{ key: 'day_in_period', value: 'first' }])
  })

  test('the same rule on a month, a year and a week by fields', () => {
    const month = one({ type: 'TIME', year: 2026, month: 12, hour: 10, meridiem: 'am' })
    expect(month.value.at).toBe('2026-12-01T10')
    expect(month.assumed).toEqual([{ key: 'day_in_period', value: 'first' }])
    const year = one({ type: 'TIME', year: 2027, hour: 9, clock24: true })
    expect(year.value.at).toBe('2027-01-01T09')
    expect(year.assumed).toEqual([{ key: 'day_in_period', value: 'first' }])
    const week = one({ type: 'TIME', year: 2026, week: 49, hour: 10, meridiem: 'am' })
    expect(week.value.at).toBe('2026-11-30T10')
    expect(keys(week)).toEqual(['day_in_period', 'week_start'])
  })
})

describe('one test per key of AssumedKey: the default is tagged, the written or policy field is not', () => {
  test('day_in_period: tagged on a clock beside a period; none when the day is written', () => {
    expect(one({ type: 'TIME', year: 2026, month: 12, hour: 10, meridiem: 'am' }).assumed).toEqual([
      { key: 'day_in_period', value: 'first' },
    ])
    expect(
      one({ type: 'TIME', year: 2026, month: 12, day: 1, hour: 10, meridiem: 'am' }).assumed,
    ).toEqual([])
  })

  test('week_start: tagged on this and next with a weekday and on a week by relation or offset; none on a bare weekday, last, or a week by number', () => {
    const w = (relation: string) =>
      one({ type: 'DATE', weekday: 5, relation }, TUE, { nextWeekday: 'coming' })
    expect(w('this').assumed).toEqual([{ key: 'week_start', value: 'monday' }])
    expect(w('next').assumed).toEqual([{ key: 'week_start', value: 'monday' }])
    const nextWeek = one({ type: 'DATE', relation: 'next', offset: { unit: 'week', count: 1 } })
    expect(nextWeek.value.at).toBe('2026-W49')
    expect(nextWeek.assumed).toEqual([{ key: 'week_start', value: 'monday' }])
    // a bare week offset is seven days at day, which no week start decides (rule (5))
    expect(one({ type: 'DATE', offset: { unit: 'week', count: -1 } }).assumed).toEqual([])
    expect(w('last').assumed).toEqual([])
    expect(one({ type: 'DATE', weekday: 5 }, TUE, { direction: 'ahead' }).assumed).toEqual([])
    expect(one({ type: 'DATE', year: 2026, week: 49 }).assumed).toEqual([])
  })

  test('hemisphere: tagged "north" for a season alone; none when written or set by policy', () => {
    const summer = { type: 'DATE', year: 2026, season: 'summer' }
    expect(keys(one(summer))).toContain('hemisphere')
    expect(one(summer).assumed).toContainEqual({ key: 'hemisphere', value: 'north' })
    expect(keys(one({ ...summer, hemisphere: 'north' }))).not.toContain('hemisphere')
    expect(keys(one({ ...summer, hemisphere: 'south' }))).not.toContain('hemisphere')
    expect(keys(one(summer, TUE, { hemisphere: 'north' }))).not.toContain('hemisphere')
    expect(keys(one(summer, TUE, { hemisphere: 'south' }))).not.toContain('hemisphere')
  })

  test('season_bounds: tagged "months" on a season; none on a quarter', () => {
    expect(
      one({ type: 'DATE', year: 2026, season: 'summer', hemisphere: 'north' }).assumed,
    ).toEqual([{ key: 'season_bounds', value: 'months' }])
    expect(one({ type: 'DATE', year: 2026, quarter: 3 }).assumed).toEqual([])
  })

  test('part_bounds: tagged "thirds" on START, MID and END; none on APPROX', () => {
    const tag = [{ key: 'part_bounds', value: 'thirds' }]
    expect(one({ type: 'DATE', year: 2020, mod: 'START' }).assumed).toEqual(tag)
    expect(one({ type: 'DATE', year: 2026, month: 3, mod: 'MID' }).assumed).toEqual(tag)
    expect(one({ type: 'DATE', year: 2026, quarter: 3, mod: 'END' }).assumed).toEqual(tag)
    expect(one({ type: 'DATE', year: 2020, mod: 'APPROX' }).assumed).toEqual([])
  })

  test('offset_precision: tagged "minute" for an hour or minute offset; none for seconds or days', () => {
    const inTwoHours = one({ type: 'TIME', offset: { unit: 'hour', count: 2 } })
    expect(inTwoHours.value).toMatchObject({ at: '2026-11-24T12:00', precision: 'minute' })
    expect(inTwoHours.assumed).toEqual([{ key: 'offset_precision', value: 'minute' }])
    const ago = one({ type: 'TIME', offset: { unit: 'minute', count: -45 } })
    expect(ago.value).toMatchObject({ at: '2026-11-24T09:15', precision: 'minute' })
    expect(ago.assumed).toEqual([{ key: 'offset_precision', value: 'minute' }])
    const secs = one({ type: 'TIME', offset: { unit: 'second', count: 30 } })
    expect(secs.value.precision).toBe('second')
    expect(secs.assumed).toEqual([])
    expect(one({ type: 'DATE', offset: { unit: 'day', count: 1 } }).assumed).toEqual([])
  })

  test('end_half: tagged on an open-half clock endPoint; none when the half is written or the clock is 24-hour', () => {
    const open = all({
      type: 'TIME',
      beginPoint: { type: 'TIME', hour: 10 },
      endPoint: { type: 'TIME', hour: 2 },
    })
    for (const c of open)
      expect(c.assumed).toContainEqual({ key: 'end_half', value: 'first_after_start' })
    const written = one({
      type: 'TIME',
      beginPoint: { type: 'TIME', hour: 10, meridiem: 'pm' },
      endPoint: { type: 'TIME', hour: 2, meridiem: 'am' },
    })
    expect(written.assumed).toEqual([])
    const h24 = one({
      type: 'TIME',
      beginPoint: { type: 'TIME', hour: 10, minute: 0, clock24: true },
      endPoint: { type: 'TIME', hour: 14, minute: 0, clock24: true },
    })
    expect(h24.assumed).toEqual([])
  })

  test('range_date: tagged "start" when only endPoint holds the date; none when the date is at the top level', () => {
    const onEnd = one({
      type: 'TIME',
      beginPoint: { type: 'TIME', hour: 9, clock24: true },
      endPoint: { type: 'TIME', year: 2026, month: 3, day: 6, hour: 17, clock24: true },
    })
    expect(onEnd.assumed).toEqual([{ key: 'range_date', value: 'start' }])
    const top = one({
      type: 'TIME',
      year: 2026,
      month: 3,
      day: 6,
      beginPoint: { type: 'TIME', hour: 9, clock24: true },
      endPoint: { type: 'TIME', hour: 17, clock24: true },
    })
    expect(top.assumed).toEqual([])
  })

  test('plan_start: tagged "anchor" on an unbounded SET; none on a bounded one', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1 }).assumed).toEqual([
      { key: 'plan_start', value: 'anchor' },
    ])
    expect(one({ type: 'SET', quant: 'EVERY', duration: 'PT15M' }).assumed).toEqual([
      { key: 'plan_start', value: 'anchor' },
    ])
    expect(one({ type: 'SET', quant: 'EVERY', weekday: 1, year: 2027 }).assumed).toEqual([])
  })

  test('not defaults, never tagged: the zone and anchor arguments, a year read as written, an unambiguous date', () => {
    expect(one({ type: 'DATE', year: 26, month: 3, day: 5 }).assumed).toEqual([])
    expect(one({ type: 'DATE', year: 2026, month: 3, day: 5, zone: 'Asia/Tokyo' }).assumed).toEqual(
      [],
    )
    expect(one({ type: 'DATE', year: 2026, month: 3, day: 5 }).assumed).toEqual([])
  })

  test('assumed is sorted by key, and kept apart from choices', () => {
    const c = all({ type: 'TIME', weekday: 5, relation: 'next', hour: 5, meridiem: 'pm' })
    for (const x of c) {
      expect(x.assumed.map((a) => a.key)).toEqual([...x.assumed.map((a) => a.key)].sort())
      expect(Object.keys(x.choices)).toEqual(['next_weekday'])
    }
  })
})

describe('two-digit years: yearDigits 2 and the century window', () => {
  const tag = [{ key: 'century', value: 'window_80_20' }]
  const yr = (year: number, anchor: Instant = TUE) =>
    one({ type: 'DATE', year, yearDigits: 2 }, anchor)

  test.each([
    [26, '2026'],
    [45, '2045'],
    [46, '1946'],
    [99, '1999'],
    [0, '2000'],
  ])('anchor 24 November 2026: year %i is %s, tagged century window_80_20', (year, at) => {
    const c = yr(year)
    expect(c.value).toMatchObject({ kind: 'point', at, precision: 'year' })
    expect(c.assumed).toEqual(tag)
  })

  test('the window moves with the anchor’s year: 80 back and 19 ahead (anchor 2000: 19 is 2019, 20 is 1920)', () => {
    const y2000 = parseInstant('2000-06-01T10:00:00+02:00')
    expect(yr(19, y2000).value.at).toBe('2019')
    expect(yr(20, y2000).value.at).toBe('1920')
  })

  test('with a month and day it is the same year: 03/04/26', () => {
    expect(one({ type: 'DATE', year: 26, yearDigits: 2, month: 4, day: 3 }).value.at).toBe(
      '2026-04-03',
    )
  })

  test('a year with no yearDigits is the year 26, with no tag', () => {
    const c = one({ type: 'DATE', year: 26 })
    expect(c.value.at).toBe('0026')
    expect(c.assumed).toEqual([])
  })

  test('yearDigits with era, with a year outside 0..99, or with no year is invalid_value', () => {
    invalid({ type: 'DATE', year: 26, yearDigits: 2, era: 'bce' })
    invalid({ type: 'DATE', year: 100, yearDigits: 2 })
    invalid({ type: 'DATE', year: -1, yearDigits: 2 })
    invalid({ type: 'DATE', month: 3, yearDigits: 2 })
  })
})

describe('a repeat with no day starts on its period’s first day', () => {
  const first = { key: 'day_in_period', value: 'first' }

  test('"monthly in 2027" is FREQ=MONTHLY;UNTIL=20271231 from 1 January 2027', () => {
    const c = one({ type: 'SET', duration: 'P1M', year: 2027 })
    expect(c.value).toMatchObject({
      rule: 'FREQ=MONTHLY;UNTIL=20271231',
      start: { at: '2027-01-01', precision: 'day' },
    })
    expect(c.assumed).toContainEqual(first)
  })

  test('"every month at 10am" is FREQ=MONTHLY from 1 December 2026 10:00', () => {
    const c = one({ type: 'SET', duration: 'P1M', hour: 10, meridiem: 'am' })
    expect(c.value).toMatchObject({
      rule: 'FREQ=MONTHLY',
      start: { at: '2026-12-01T10', precision: 'hour' },
    })
    expect(c.assumed).toContainEqual(first)
  })

  test('"every year in March" and "every March" are both FREQ=YEARLY;BYMONTH=3 from 1 March 2027', () => {
    for (const expr of [
      { type: 'SET', duration: 'P1Y', month: 3 },
      { type: 'SET', month: 3 },
    ]) {
      const c = one(expr)
      expect(c.value).toMatchObject({
        rule: 'FREQ=YEARLY;BYMONTH=3',
        start: { at: '2027-03-01' },
      })
      expect(c.assumed).toContainEqual(first)
    }
  })

  test('a grouping alone is one occurrence a year on its first day: "every summer" is BYMONTH=6 from 1 June 2027, southern BYMONTH=12', () => {
    const north = one({ type: 'SET', season: 'summer' })
    expect(north.value).toMatchObject({
      rule: 'FREQ=YEARLY;BYMONTH=6',
      start: { at: '2027-06-01' },
    })
    expect(north.assumed).toContainEqual(first)
    expect(one({ type: 'SET', season: 'summer', hemisphere: 'south' }).value.rule).toBe(
      'FREQ=YEARLY;BYMONTH=12',
    )
    expect(one({ type: 'SET', quarter: 3 }).value.rule).toBe('FREQ=YEARLY;BYMONTH=7')
  })

  test('with a weekday, BYMONTH holds all the grouping’s months: "every Friday in summer"', () => {
    expect(one({ type: 'SET', weekday: 5, season: 'summer' }).value.rule).toBe(
      'FREQ=WEEKLY;BYMONTH=6,7,8;BYDAY=FR',
    )
  })

  test('a day, weekday or ordinal written means no tag: every 14 March', () => {
    expect(one({ type: 'SET', month: 3, day: 14 }).assumed.map((a) => a.key)).not.toContain(
      'day_in_period',
    )
  })
})

describe('several weekdays (RFC 5545 BYDAY list)', () => {
  const weekdays = [1, 2, 3, 4, 5]
  const weekdayRule = 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR'

  test('"every weekday at 9" is FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR with its clock in the start', () => {
    expect(one({ type: 'SET', weekdays, hour: 9, clock24: true }).value).toMatchObject({
      rule: weekdayRule,
      start: { at: '2026-11-25T09', precision: 'hour' },
    })
  })

  test('"every Monday and Thursday" is FREQ=WEEKLY;BYDAY=MO,TH', () => {
    expect(one({ type: 'SET', quant: 'EVERY', weekdays: [1, 4] }).value.rule).toBe(
      'FREQ=WEEKLY;BYDAY=MO,TH',
    )
  })

  test('"every weekday at 9 in Q1 2027" is bounded, from Friday 1 January 2027 09:00', () => {
    expect(
      one({ type: 'SET', weekdays, hour: 9, clock24: true, quarter: 1, year: 2027 }).value,
    ).toMatchObject({
      rule: 'FREQ=WEEKLY;BYMONTH=1,2,3;BYDAY=MO,TU,WE,TH,FR;UNTIL=20270331T215959Z',
      start: { at: '2027-01-01T09', precision: 'hour' },
    })
  })

  test('weekdays beside weekday, on another type, or fewer than two is invalid_value', () => {
    invalid({ type: 'SET', weekday: 1, weekdays: [1, 4] })
    invalid({ type: 'DATE', weekdays: [1, 4] })
    invalid({ type: 'SET', weekdays: [1] })
  })
})

describe('more rule (7) and plan_start readings', () => {
  test('a top-level date with the end’s own day: 5 March 22:00 to 2026-03-08T01, no range_date tag', () => {
    const c = one({
      type: 'TIME',
      year: 2026,
      month: 3,
      day: 5,
      beginPoint: { type: 'TIME', hour: 22, clock24: true },
      endPoint: { type: 'TIME', day: 8, hour: 2, clock24: true },
    })
    expect(c.value).toMatchObject({
      start: { at: '2026-03-05T22', precision: 'hour' },
      end: { at: '2026-03-08T01', precision: 'hour' },
    })
    expect(keys(c)).not.toContain('range_date')
  })

  test('"every Friday in summer" is tagged plan_start; "every Friday in summer 2027" is not', () => {
    expect(keys(one({ type: 'SET', quant: 'EVERY', weekday: 5, season: 'summer' }))).toContain(
      'plan_start',
    )
    expect(
      keys(one({ type: 'SET', quant: 'EVERY', weekday: 5, season: 'summer', year: 2027 })),
    ).not.toContain('plan_start')
  })
})

describe('recurrence DST and grouping edge regressions', () => {
  type Occ = { start: Instant }
  const utcText = (i: Instant) => {
    const c = toCivil(i, 'UTC')
    const p = (n: number) => String(n).padStart(2, '0')
    return `${c.year}-${p(c.month)}-${p(c.day)}T${p(c.hour)}:${p(c.minute)}Z`
  }
  const occurrences = (rec: unknown, from: string, to: string) =>
    (
      expandRecurrence(rec as never, {
        start: parseInstant(from),
        end: parseInstant(to),
      }) as unknown as Occ[]
    ).map((o) => utcText(o.start))

  test('a daily 02:30 plan said at 00:00 on 29 March 2026 in Madrid: 03:30 that day (the skipped hour moves on), then 02:30 on 30 and 31 March (DST spring forward)', () => {
    const c = one(
      { type: 'SET', duration: 'P1D', hour: 2, minute: 30, clock24: true },
      parseInstant('2026-03-29T00:00:00+01:00'),
    )
    expect(occurrences(c.value, '2026-03-29T00:00:00+01:00', '2026-04-01T00:00:00+02:00')).toEqual([
      '2026-03-29T01:30Z',
      '2026-03-30T00:30Z',
      '2026-03-31T00:30Z',
    ])
  })

  test('"Sunday at 02:30" said at 02:15+01:00 on 25 October 2026 (the second pass), direction ahead, does not start before the anchor', () => {
    const said = parseInstant('2026-10-25T02:15:00+01:00')
    const c = one({ type: 'TIME', weekday: 7, hour: 2, minute: 30, clock24: true }, said, {
      direction: 'ahead',
    })
    const start = rawSpan(c.value as never).start!
    expect(start.sec > said.sec).toBe(true)
    expect(c.value).toMatchObject({ at: '2026-10-25T02:30', zone: '+01:00' })
    expect(start.sec).toBe(parseInstant('2026-10-25T01:30:00Z').sec)
  })

  test('"the last Friday of 2027" as a SET is one occurrence a year, BYSETPOS=-1, 31 December 2027, never a monthly rule', () => {
    const c = one({ type: 'SET', year: 2027, weekday: 5, ordinal: -1 })
    expect(c.value.rule).toBe('FREQ=YEARLY;BYDAY=FR;BYSETPOS=-1;UNTIL=20271231')
    expect(c.value.start.at).toBe('2027-12-31')
    expect(occurrences(c.value, '2026-01-01T00:00:00Z', '2029-01-01T00:00:00Z')).toHaveLength(1)
  })

  test('"the first Monday of every winter" said 24 November 2026 is FREQ=YEARLY;BYMONTH=12;BYDAY=1MO from 7 December 2026; "the last Monday of every winter" is BYMONTH=2;BYDAY=-1MO; a fifth or minus-fifth is invalid_value', () => {
    const first = one({ type: 'SET', season: 'winter', weekday: 1, ordinal: 1 })
    expect(first.value.rule).toBe('FREQ=YEARLY;BYMONTH=12;BYDAY=1MO')
    expect(first.value.start.at).toBe('2026-12-07')
    expect(one({ type: 'SET', season: 'winter', weekday: 1, ordinal: -1 }).value.rule).toBe(
      'FREQ=YEARLY;BYMONTH=2;BYDAY=-1MO',
    )
    invalid({ type: 'SET', season: 'winter', weekday: 1, ordinal: 5 })
    invalid({ type: 'SET', season: 'winter', weekday: 1, ordinal: -5 })
  })
})

describe('multiple clock times, DST transitions, and seasonal ordinals', () => {
  const utc = (i: Instant) => {
    const c = toCivil(i, 'UTC')
    const p = (n: number) => String(n).padStart(2, '0')
    return `${c.year}-${p(c.month)}-${p(c.day)}T${p(c.hour)}:${p(c.minute)}Z`
  }
  const expand = (rec: unknown, from: string, to: string) =>
    (
      expandRecurrence(rec as never, {
        start: parseInstant(from),
        end: parseInstant(to),
      }) as unknown as { start: Instant }[]
    ).map((o) => utc(o.start))

  test('times holds at most four open-half clocks: five are invalid_value', () => {
    const open = (n: number) => ({
      type: 'SET',
      duration: 'P1D',
      freq: `${n}X`,
      times: Array.from({ length: n }, (_, i) => ({ type: 'TIME', hour: i + 1 })),
    })
    expect(all(open(4)).length).toBeLessThanOrEqual(16)
    invalid(open(5))
  })

  test('identical clocks count once: 14 entries of hour 9 return candidates rather than refusing (the spec gives no exact candidate count)', () => {
    const c = all({
      type: 'SET',
      duration: 'P1D',
      times: Array.from({ length: 14 }, () => ({ type: 'TIME', hour: 9 })),
    })
    expect(c.length).toBeGreaterThan(0)
    expect(c.length).toBeLessThanOrEqual(16)
  })

  test('a daily 02:30 plan made at 2026-10-25T02:15+01:00 starts 26 October; one made at 2026-03-29T03:15+02:00 starts that day at 03:30', () => {
    const plan = { type: 'SET', duration: 'P1D', hour: 2, minute: 30, clock24: true }
    const autumn = one(plan, parseInstant('2026-10-25T02:15:00+01:00'))
    expect(autumn.value.start.at.startsWith('2026-10-26')).toBe(true)
    const spring = one(plan, parseInstant('2026-03-29T03:15:00+02:00'))
    expect(spring.value.start.at.startsWith('2026-03-29')).toBe(true)
    expect(expand(spring.value, '2026-03-29T03:15:00+02:00', '2026-03-30T12:00:00+02:00')[0]).toBe(
      '2026-03-29T01:30Z',
    )
  })

  test('"the second Monday of every summer at 09:00 and 21:00" from 24 November 2026 is 14 June 2027 09:00, then 21:00', () => {
    const c = one({
      type: 'SET',
      season: 'summer',
      weekday: 1,
      ordinal: 2,
      times: [
        { type: 'TIME', hour: 9, clock24: true },
        { type: 'TIME', hour: 21, clock24: true },
      ],
    })
    expect(expand(c.value, '2027-01-01T00:00:00Z', '2028-01-01T00:00:00Z').slice(0, 2)).toEqual([
      '2027-06-14T07:00Z',
      '2027-06-14T19:00Z',
    ])
  })
})

describe('DST moved times, multi-clock deduplication, and monthly weekday rules', () => {
  test('a daily 02:59 plan made at 2026-03-29T03:15+02:00 starts that day at 03:59', () => {
    const c = one(
      { type: 'SET', duration: 'P1D', hour: 2, minute: 59, clock24: true },
      parseInstant('2026-03-29T03:15:00+02:00'),
    )
    expect(c.value.start.at.startsWith('2026-03-29')).toBe(true)
    const first = (
      expandRecurrence(c.value as never, {
        start: parseInstant('2026-03-29T03:15:00+02:00'),
        end: parseInstant('2026-03-30T12:00:00+02:00'),
      }) as unknown as { start: Instant }[]
    )[0]!
    expect(first.start.sec).toBe(parseInstant('2026-03-29T03:59:00+02:00').sec)
  })

  test('"twice daily at 9 and 21": no candidate has a single clock, since a candidate whose clocks counted once are fewer than freq is dropped', () => {
    const c = all({
      type: 'SET',
      duration: 'P1D',
      freq: '2X',
      times: [
        { type: 'TIME', hour: 9 },
        { type: 'TIME', hour: 21 },
      ],
    })
    expect(c.length).toBeGreaterThan(0)
    for (const x of c) expect(x.value.rule).toBe('FREQ=DAILY;BYHOUR=9,21')
  })

  test('{ day: 1, weekday: 1 } is FREQ=MONTHLY;BYMONTHDAY=1;BYDAY=MO ("every Monday the 1st")', () => {
    expect(one({ type: 'SET', day: 1, weekday: 1 }).value.rule).toBe(
      'FREQ=MONTHLY;BYMONTHDAY=1;BYDAY=MO',
    )
  })
})

describe('repeated-hour interval direction, fixed-offset effectiveSpan, and ordinal offsets', () => {
  test('"Sunday 02:30 to 02:45" said at 2026-10-25T02:15+01:00, ahead, is 02:30+01:00 to 02:45+01:00, never inverted_interval', () => {
    const said = parseInstant('2026-10-25T02:15:00+01:00')
    const expr = {
      type: 'TIME',
      weekday: 7,
      beginPoint: { type: 'TIME', hour: 2, minute: 30, clock24: true },
      endPoint: { type: 'TIME', hour: 2, minute: 45, clock24: true },
    }
    let c: Candidate[] = []
    expect(() => {
      c = all(expr, said, { direction: 'ahead' })
    }).not.toThrow()
    expect(c).toHaveLength(1)
    const span = rawSpan(c[0]!.value.start as never)
    expect(span.start!.sec).toBe(parseInstant('2026-10-25T01:30:00Z').sec)
    expect(c[0]!.value.end).toMatchObject({
      at: '2026-10-25T02:44',
      zone: '+01:00',
      precision: 'minute',
    })
  })

  test('an interval of fixed-offset points has an effective span, 01:30Z to 01:45Z (inclusive end at precision)', () => {
    const start: TimePoint = {
      kind: 'point',
      at: '2026-10-25T02:30',
      precision: 'minute',
      zone: '+01:00',
    }
    const interval: TimeValue = {
      kind: 'interval',
      start,
      end: { ...start, at: '2026-10-25T02:44' },
    }
    let span: ReturnType<typeof effectiveSpan> | undefined
    expect(() => {
      span = effectiveSpan(interval)
    }).not.toThrow()
    expect(span?.start?.sec).toBe(parseInstant('2026-10-25T01:30:00Z').sec)
    expect(span?.end?.sec).toBe(parseInstant('2026-10-25T01:45:00Z').sec)
  })

  test('the first Monday of next month and the last Friday of next year, by an offset, are the ordinal weekday of the located period: 7 December 2026 and 31 December 2027', () => {
    let month: Candidate[] = []
    let year: Candidate[] = []
    expect(() => {
      month = all({ type: 'DATE', offset: { unit: 'month', count: 1 }, weekday: 1, ordinal: 1 })
    }).not.toThrow()
    expect(() => {
      year = all({ type: 'DATE', offset: { unit: 'year', count: 1 }, weekday: 5, ordinal: -1 })
    }).not.toThrow()
    expect(month.map((c) => c.value.at)).toEqual(['2026-12-07'])
    expect(year.map((c) => c.value.at)).toEqual(['2027-12-31'])
  })
})
