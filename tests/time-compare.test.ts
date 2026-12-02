import { describe, expect, test } from 'bun:test'
import {
  addCalendarDuration,
  before,
  coarsen,
  compareOrder,
  covers,
  overlaps,
  sameSpan,
  sameValue,
  type Precision,
  type TimeValue,
} from '@laros/metior/time'
import { codeOf, point, raw, utc } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'
const LISBON = 'Europe/Lisbon'
const TOKYO = 'Asia/Tokyo'
const Z0 = '+00:00'

describe('the same value (time equivalence)', () => {
  test('09:00 Lisbon and 10:00 Madrid in winter are one value', () => {
    expect(
      sameValue(
        point('2026-01-15T09:00', 'minute', LISBON),
        point('2026-01-15T10:00', 'minute', MADRID),
      ),
    ).toBe(true)
  })

  test('for every precision finer than a day: the same period is one value, whatever the zone name', () => {
    const wall: [Precision, string, string][] = [
      ['nanosecond', '2026-01-15T09:30:15.042819100', '2026-01-15T10:30:15.042819100'],
      ['microsecond', '2026-01-15T09:30:15.042819', '2026-01-15T10:30:15.042819'],
      ['millisecond', '2026-01-15T09:30:15.042', '2026-01-15T10:30:15.042'],
      ['second', '2026-01-15T09:30:15', '2026-01-15T10:30:15'],
      ['minute', '2026-01-15T09:30', '2026-01-15T10:30'],
      ['hour', '2026-01-15T09', '2026-01-15T10'],
    ]
    for (const [precision, lisbon, madrid] of wall) {
      expect(sameValue(point(lisbon, precision, LISBON), point(madrid, precision, MADRID))).toBe(
        true,
      )
      expect(sameValue(point(lisbon, precision, LISBON), point(lisbon, precision, MADRID))).toBe(
        false,
      )
      expect(
        sameValue(
          point(madrid, precision, MADRID),
          point(madrid, precision, MADRID, { approx: true }),
        ),
      ).toBe(false)
    }
  })

  test('a Madrid morning and a Tokyo morning are two values', () => {
    const m = (zone: string) => point('2026-03-14', 'daypart', zone, { daypart: 'morning' })
    expect(sameValue(m(MADRID), m(TOKYO))).toBe(false)
    expect(sameValue(m(MADRID), m(MADRID))).toBe(true)
    expect(
      sameValue(m(MADRID), point('2026-03-14', 'daypart', MADRID, { daypart: 'evening' })),
    ).toBe(false)
  })

  test('for every precision of a day or coarser: the same precision, at, approx and sigDigits, whatever the zone', () => {
    const forms: [Precision, string][] = [
      ['day', '2026-03-14'],
      ['week', '2026-W11'],
      ['month', '2026-03'],
      ['quarter', '2026-33'],
      ['season', '2026-21'],
      ['year', '2026'],
      ['decade', '2020'],
      ['century', '2001'],
      ['millennium', '2001'],
    ]
    for (const [precision, at] of forms) {
      expect(sameValue(point(at, precision, MADRID), point(at, precision, TOKYO))).toBe(true)
      expect(sameValue(point(at, precision, MADRID), point(at, precision))).toBe(true)
      expect(
        sameValue(point(at, precision, MADRID), point(at, precision, MADRID, { approx: true })),
      ).toBe(false)
    }
  })

  test('"14 March 2026" said in Madrid and in Tokyo are one value', () => {
    expect(sameValue(point('2026-03-14', 'day', MADRID), point('2026-03-14', 'day', TOKYO))).toBe(
      true,
    )
  })

  test('another day, another precision or other sigDigits is another value', () => {
    expect(sameValue(point('2026-03-14', 'day', MADRID), point('2026-03-15', 'day', MADRID))).toBe(
      false,
    )
    expect(sameValue(point('2026', 'year', Z0), point('2020', 'decade', Z0))).toBe(false)
    expect(
      sameValue(
        point('Y-66000000', 'year', Z0, { sigDigits: 2 }),
        point('Y-66000000', 'year', Z0, { sigDigits: 3 }),
      ),
    ).toBe(false)
    expect(
      sameValue(
        point('Y-66000000', 'year', Z0, { sigDigits: 2 }),
        point('Y-66000000', 'year', Z0, { sigDigits: 2 }),
      ),
    ).toBe(true)
  })

  test('"around May" and "May" are two values', () => {
    expect(
      sameValue(
        point('2026-05', 'month', MADRID, { approx: true }),
        point('2026-05', 'month', MADRID),
      ),
    ).toBe(false)
  })

  test('the skipped hour 2026-03-29T02 in Madrid equals T03', () => {
    expect(
      sameValue(point('2026-03-29T02', 'hour', MADRID), point('2026-03-29T03', 'hour', MADRID)),
    ).toBe(true)
    expect(
      sameSpan(point('2026-03-29T02', 'hour', MADRID), point('2026-03-29T03', 'hour', MADRID)),
    ).toBe(true)
  })

  test('PT90M and PT1H30M are one value; PT0H15M and PT15M; P1D and PT24H are not', () => {
    const start = point('2026-03-14T09:30', 'minute', MADRID)
    const d = (duration: string): TimeValue => ({ kind: 'interval', start, duration })
    expect(sameValue(d('PT90M'), d('PT1H30M'))).toBe(true)
    expect(sameValue(d('PT0H15M'), d('PT15M'))).toBe(true)
    expect(sameValue(d('PT24H'), d('P1D'))).toBe(false)
    expect(sameValue(d('PT15M'), d('PT30M'))).toBe(false)
  })

  test('an interval is the same value for the same form and parts; another form is another value', () => {
    const a = point('2026-03-14', 'day', MADRID)
    const bounded: TimeValue = { kind: 'interval', start: a, end: a }
    const withDuration: TimeValue = { kind: 'interval', start: a, duration: 'P1D' }
    expect(sameValue(bounded, { kind: 'interval', start: a, end: a })).toBe(true)
    expect(sameSpan(bounded, withDuration)).toBe(true)
    expect(sameValue(bounded, withDuration)).toBe(false)
    expect(sameValue(bounded, a)).toBe(false)
    expect(
      sameValue(
        { kind: 'interval', start: 'open', end: a },
        { kind: 'interval', start: 'open', end: a },
      ),
    ).toBe(true)
    expect(
      sameValue(
        { kind: 'interval', start: 'open', end: a },
        { kind: 'interval', start: a, end: 'open' },
      ),
    ).toBe(false)
  })

  test('a partial equals only the same partial', () => {
    const p = (value: string, precision: 'day' | 'month'): TimeValue => ({
      kind: 'partial',
      value,
      precision,
    })
    expect(sameValue(p('--03-14', 'day'), p('--03-14', 'day'))).toBe(true)
    expect(sameValue(p('--03-14', 'day'), p('--03-15', 'day'))).toBe(false)
    expect(sameValue(p('--03', 'month'), p('--03-01', 'day'))).toBe(false)
    expect(sameValue(p('--03-14', 'day'), point('1986-03-14', 'day', MADRID))).toBe(false)
  })
})

describe('order and overlap are on periods of exact instants, never text', () => {
  test('2026-11-03T09:30+02:00 (07:30 UTC) is earlier than 08:00Z', () => {
    const a = point('2026-11-03T09:30', 'minute', '+02:00')
    const b = point('2026-11-03T08:00', 'minute', Z0)
    expect(compareOrder(a, b)).toBe(-1)
    expect(compareOrder(b, a)).toBe(1)
    expect(before(a, b)).toBe(true)
    expect(before(b, a)).toBe(false)
  })

  test('"it failed on 14 March", said from Madrid, overlaps a CI log at 00:40+01:00', () => {
    const day = point('2026-03-14', 'day')
    const log = point('2026-03-14T00:40', 'minute', MADRID)
    expect(overlaps(day, log, MADRID)).toBe(true)
    expect(overlaps(log, day, MADRID)).toBe(true)
  })

  test('the same floating day in another context zone is another period: Tokyo 00:40 on 14 March is 13 March in Madrid', () => {
    const day = point('2026-03-14', 'day')
    const log = point('2026-03-14T00:40', 'minute', TOKYO)
    expect(overlaps(day, log, MADRID)).toBe(false)
    expect(overlaps(day, log, TOKYO)).toBe(true)
  })

  test('a period starts when the previous one ends: adjacent days do not overlap, and the first is before the second', () => {
    const a = point('2026-03-14', 'day', MADRID)
    const b = point('2026-03-15', 'day', MADRID)
    expect(overlaps(a, b)).toBe(false)
    expect(before(a, b)).toBe(true)
    expect(before(b, a)).toBe(false)
    expect(before(a, a)).toBe(false)
    expect(overlaps(a, a)).toBe(true)
  })

  test('covers: a period covers what it holds, itself included, and not the other way', () => {
    const year = point('2026', 'year', MADRID)
    const month = point('2026-03', 'month', MADRID)
    expect(covers(year, month)).toBe(true)
    expect(covers(month, year)).toBe(false)
    expect(covers(month, month)).toBe(true)
    expect(covers(point('2026-W14', 'week', MADRID), point('2026-04', 'month', MADRID))).toBe(false)
    expect(covers(point('2026-33', 'quarter', MADRID), point('2026-02', 'month', MADRID))).toBe(
      true,
    )
  })

  test('around widens the period it overlaps and covers: "around May" holds March, "May" does not', () => {
    const march = point('2026-03', 'month', MADRID)
    expect(overlaps(point('2026-05', 'month', MADRID, { approx: true }), march)).toBe(true)
    expect(overlaps(point('2026-05', 'month', MADRID), march)).toBe(false)
    expect(
      covers(
        point('2026-05', 'month', MADRID, { approx: true }),
        point('2026-05', 'month', MADRID),
      ),
    ).toBe(true)
  })

  test('intervals: "1939 to 1945" holds 1945, never 1946; "until 2020" holds all of 2020 and any year before', () => {
    const war: TimeValue = {
      kind: 'interval',
      start: point('1939', 'year', Z0),
      end: point('1945', 'year', Z0),
    }
    expect(overlaps(war, point('1945-12-31', 'day', Z0))).toBe(true)
    expect(overlaps(war, point('1946-01-01', 'day', Z0))).toBe(false)
    const until: TimeValue = { kind: 'interval', start: 'open', end: point('2020', 'year', Z0) }
    expect(covers(until, point('2020-12-31', 'day', Z0))).toBe(true)
    expect(covers(until, point('0000-02-29', 'day', Z0))).toBe(true)
    expect(overlaps(until, point('2021-01-01', 'day', Z0))).toBe(false)
  })

  test('the skipped hour and the next one cover each other', () => {
    const a = point('2026-03-29T02', 'hour', MADRID)
    const b = point('2026-03-29T03', 'hour', MADRID)
    expect(covers(a, b)).toBe(true)
    expect(covers(b, a)).toBe(true)
  })
})

describe('compareOrder is a total order over stored times', () => {
  const S = (at: string, precision: Precision, zone: string | undefined, more = {}) =>
    point(at, precision, zone, more)
  const day = point('2026-03-14', 'day', MADRID)
  const pool: TimeValue[] = [
    day,
    S('2026-03-14', 'day', TOKYO),
    S('2026-03-14', 'day', LISBON),
    S('2026-03-14', 'day', MADRID, { approx: true }),
    S('2026-01-15T09:00', 'minute', LISBON),
    S('2026-01-15T10:00', 'minute', MADRID),
    S('2026-01-15T10:00', 'minute', '+01:00'),
    S('2026-01-15T10:00', 'minute', MADRID, { approx: true }),
    S('2026-01-15T10', 'hour', MADRID),
    S('2026-10-25T02:30', 'minute', MADRID),
    S('2026-10-25T02:30', 'minute', '+02:00'),
    S('2026-10-25T02:30', 'minute', '+01:00'),
    S('2026-03-29T02', 'hour', MADRID),
    S('2026-03-29T03', 'hour', MADRID),
    S('2026', 'year', MADRID),
    S('2026-33', 'quarter', MADRID),
    S('2026-21', 'season', MADRID),
    S('2026-03', 'month', MADRID),
    S('2026-05', 'month', MADRID, { approx: true }),
    S('2026-W14', 'week', MADRID),
    S('Y-66000000', 'year', Z0, { sigDigits: 2 }),
    S('Y-66000000', 'year', Z0, { sigDigits: 3 }),
    S('Y-66000000', 'year', Z0),
    S('1990', 'decade', Z0),
    S('1801', 'century', Z0),
    S('2001', 'millennium', Z0),
    { kind: 'interval', start: 'open', end: day },
    { kind: 'interval', start: day, end: 'open' },
    { kind: 'interval', start: day, end: day },
    { kind: 'interval', start: day, duration: 'P1D' },
    { kind: 'interval', start: day, duration: 'PT24H' },
    { kind: 'interval', start: S('2026-03-14T09:30', 'minute', MADRID), duration: 'PT90M' },
    { kind: 'interval', start: 'open', end: 'open' },
    { kind: 'partial', value: '--02-29', precision: 'day' },
    { kind: 'partial', value: '--03', precision: 'month' },
    { kind: 'partial', value: '--03-01', precision: 'day' },
    { kind: 'partial', value: '--03-14', precision: 'day' },
  ]

  test('antisymmetric: swapping the arguments flips the sign', () => {
    for (const a of pool)
      for (const b of pool)
        expect(Number(compareOrder(a, b))).toBe(-Number(compareOrder(b, a)) || 0)
  })

  test('no two different stored times tie; a copy of one ties with it', () => {
    for (let i = 0; i < pool.length; i++) {
      for (let j = 0; j < pool.length; j++) {
        const c = compareOrder(pool[i]!, pool[j]!)
        if (i === j) expect(c).toBe(0)
        else expect(c).not.toBe(0)
      }
      expect(compareOrder(pool[i]!, structuredClone(pool[i]!))).toBe(0)
    }
  })

  test('it is transitive: every shuffle sorts to the same sequence, with no inversion', () => {
    const sorted = [...pool].sort((a, b) => compareOrder(a, b) as number)
    for (let n = 0; n < sorted.length; n++) {
      for (let m = n + 1; m < sorted.length; m++)
        expect(compareOrder(sorted[n]!, sorted[m]!)).toBe(-1)
    }
    const reversed = [...pool].reverse().sort((a, b) => compareOrder(a, b) as number)
    expect(reversed).toEqual(sorted)
  })

  test('02:30 Europe/Madrid sorts apart from 02:30 +02:00, though they are one instant', () => {
    const a = S('2026-10-25T02:30', 'minute', MADRID)
    const b = S('2026-10-25T02:30', 'minute', '+02:00')
    expect(compareOrder(a, b)).not.toBe(0)
    expect(Number(compareOrder(a, b))).toBe(-Number(compareOrder(b, a)))
    expect(sameValue(a, b)).toBe(true)
  })

  test('09:00 Lisbon and 10:00 Madrid in winter are one value yet sort apart', () => {
    const a = S('2026-01-15T09:00', 'minute', LISBON)
    const b = S('2026-01-15T10:00', 'minute', MADRID)
    expect(sameValue(a, b)).toBe(true)
    expect(compareOrder(a, b)).not.toBe(0)
  })

  test('the order is by the start of the span first, then its end: an open start first, an open end last', () => {
    const until: TimeValue = { kind: 'interval', start: 'open', end: day }
    for (const t of pool)
      if (t !== until && t.kind !== 'partial' && !(t.kind === 'interval' && t.start === 'open'))
        expect(compareOrder(until, t)).toBe(-1)
    const from: TimeValue = { kind: 'interval', start: day, end: 'open' }
    expect(compareOrder(day, from)).toBe(-1)
    expect(
      compareOrder(from, { kind: 'interval', start: day, end: point('2030', 'year', MADRID) }),
    ).toBe(1)
  })

  test('PT90M and PT1H30M from one start tie; P1D and PT24H are ordered apart', () => {
    const start = S('2026-03-14T09:30', 'minute', MADRID)
    const d = (duration: string): TimeValue => ({ kind: 'interval', start, duration })
    expect(compareOrder(d('PT90M'), d('PT1H30M'))).toBe(0)
    const day = S('2026-03-14', 'day', MADRID)
    const a: TimeValue = { kind: 'interval', start: day, duration: 'P1D' }
    const b: TimeValue = { kind: 'interval', start: day, duration: 'PT24H' }
    expect(compareOrder(a, b)).not.toBe(0)
    expect(Number(compareOrder(a, b))).toBe(-Number(compareOrder(b, a)))
  })

  test('on one span: a point, then a bounded interval, then a start with a duration', () => {
    const bounded: TimeValue = { kind: 'interval', start: day, end: day }
    const withDuration: TimeValue = { kind: 'interval', start: day, duration: 'P1D' }
    expect(compareOrder(day, bounded)).toBe(-1)
    expect(compareOrder(bounded, withDuration)).toBe(-1)
    expect(compareOrder(day, withDuration)).toBe(-1)
  })

  test('"around May" starts earlier than "May" (it widens to spring) and sorts first', () => {
    expect(
      compareOrder(S('2026-05', 'month', MADRID, { approx: true }), S('2026-05', 'month', MADRID)),
    ).toBe(-1)
  })

  test('partials sort after every located time, by month and then day, none first', () => {
    const far = point('Y170000002', 'year', Z0)
    const partial = (value: string, precision: 'day' | 'month'): TimeValue => ({
      kind: 'partial',
      value,
      precision,
    })
    expect(compareOrder(far, partial('--01-01', 'day'))).toBe(-1)
    expect(compareOrder(partial('--01-01', 'day'), far)).toBe(1)
    expect(compareOrder(partial('--02-29', 'day'), partial('--03-14', 'day'))).toBe(-1)
    expect(compareOrder(partial('--03', 'month'), partial('--03-01', 'day'))).toBe(-1)
    expect(compareOrder(partial('--03-01', 'day'), partial('--03-14', 'day'))).toBe(-1)
    expect(compareOrder(partial('--03-14', 'day'), partial('--03-14', 'day'))).toBe(0)
  })

  test('--02-29 is a day of every year', () => {
    expect(() =>
      compareOrder({ kind: 'partial', value: '--02-29', precision: 'day' }, day),
    ).not.toThrow()
  })
})

describe('adding a duration (ISO 8601 calendar and instant arithmetic)', () => {
  test('31 January plus P1M is 28 February; in a leap year 29 February', () => {
    expect(addCalendarDuration(point('2026-01-31', 'day', MADRID), 'P1M')).toMatchObject({
      at: '2026-02-28',
      precision: 'day',
    })
    expect(addCalendarDuration(point('2024-01-31', 'day', MADRID), 'P1M')).toMatchObject({
      at: '2024-02-29',
    })
    expect(addCalendarDuration(point('1900-01-31', 'day', MADRID), 'P1M')).toMatchObject({
      at: '1900-02-28',
    })
  })

  test('2024-02-29 plus P1Y is 2025-02-28; plus P4Y the next leap day', () => {
    expect(addCalendarDuration(point('2024-02-29', 'day', MADRID), 'P1Y')).toMatchObject({
      at: '2025-02-28',
    })
    expect(addCalendarDuration(point('2024-02-29', 'day', MADRID), 'P4Y')).toMatchObject({
      at: '2028-02-29',
    })
  })

  test('years, months and days together, and weeks', () => {
    expect(addCalendarDuration(point('2026-01-31', 'day', MADRID), 'P1Y2M3D')).toMatchObject({
      at: '2027-04-03',
    })
    expect(addCalendarDuration(point('2026-11-24', 'day', MADRID), 'P2W')).toMatchObject({
      at: '2026-12-08',
    })
  })

  test('across year 0 and in BCE', () => {
    expect(addCalendarDuration(point('-000001', 'year', Z0), 'P1Y')).toMatchObject({ at: '0000' })
    expect(addCalendarDuration(point('0000', 'year', Z0), 'P1Y')).toMatchObject({ at: '0001' })
    expect(addCalendarDuration(point('-000004-02-29', 'day', Z0), 'P1Y')).toMatchObject({
      at: '-000003-02-28',
    })
    expect(addCalendarDuration(point('0000-02-29', 'day', Z0), 'P4Y')).toMatchObject({
      at: '0004-02-29',
    })
    expect(addCalendarDuration(point('0001-01-01', 'day', Z0), 'P1M')).toMatchObject({
      at: '0001-02-01',
    })
  })

  test('at each precision a duration of its own unit adds', () => {
    expect(addCalendarDuration(point('2026-12', 'month', MADRID), 'P1M')).toMatchObject({
      at: '2027-01',
      precision: 'month',
    })
    expect(addCalendarDuration(point('2026', 'year', MADRID), 'P1Y')).toMatchObject({
      at: '2027',
      precision: 'year',
    })
    expect(addCalendarDuration(point('2026-W53', 'week', MADRID), 'P1W')).toMatchObject({
      at: '2027-W01',
      precision: 'week',
    })
    expect(addCalendarDuration(point('2026-03-14T09:30', 'minute', MADRID), 'PT45M')).toMatchObject(
      { at: '2026-03-14T10:15' },
    )
  })

  test('P1D keeps the wall clock across the 2026 clock change in Madrid; PT24H adds 86,400 s', () => {
    const t = point('2026-03-28T09:00', 'minute', MADRID)
    const p1d = addCalendarDuration(t, 'P1D')
    expect(p1d).toMatchObject({ at: '2026-03-29T09:00' })
    expect(raw(p1d).start).toEqual(utc(2026, 3, 29, 7))
    const pt24h = addCalendarDuration(t, 'PT24H')
    expect(raw(pt24h).start).toEqual(utc(2026, 3, 29, 8))
    expect(raw(pt24h).start!.sec - raw(t).start!.sec).toBe(86_400n)
  })

  test('P1D keeps the wall clock across the autumn change; PT24H does not', () => {
    const t = point('2026-10-24T09:00', 'minute', MADRID)
    expect(raw(addCalendarDuration(t, 'P1D')).start).toEqual(utc(2026, 10, 25, 8))
    expect(raw(addCalendarDuration(t, 'PT24H')).start).toEqual(utc(2026, 10, 25, 7))
  })

  test('a skipped hour moves on: 02:30 plus P1D onto 29 March is 03:30+02:00', () => {
    const r = addCalendarDuration(point('2026-03-28T02:30', 'minute', MADRID), 'P1D')
    expect(raw(r).start).toEqual(utc(2026, 3, 29, 1, 30))
  })

  test('hours go on exact instants across the autumn change: 01:30 plus PT1H is the first 02:30, plus PT3H is 03:30+01:00', () => {
    const t = point('2026-10-25T01:30', 'minute', MADRID)
    expect(raw(addCalendarDuration(t, 'PT1H')).start).toEqual(utc(2026, 10, 25, 0, 30))
    expect(raw(addCalendarDuration(t, 'PT3H')).start).toEqual(utc(2026, 10, 25, 2, 30))
  })

  test('a day crossing a Santiago midnight change and a Lord_Howe half-hour change', () => {
    const s = addCalendarDuration(point('2026-09-05', 'day', 'America/Santiago'), 'P1D')
    expect(s).toMatchObject({ at: '2026-09-06' })
    const l = addCalendarDuration(
      point('2026-10-04T01:45', 'minute', 'Australia/Lord_Howe'),
      'PT30M',
    )
    expect(raw(l).start).toEqual(utc(2026, 10, 3, 15, 45))
  })

  test('a duration with a part finer than the time is precision_mismatch', () => {
    expect(codeOf(() => addCalendarDuration(point('2026-03-14', 'day', MADRID), 'PT1H'))).toBe(
      'precision_mismatch',
    )
    expect(codeOf(() => addCalendarDuration(point('2026-03', 'month', MADRID), 'P1D'))).toBe(
      'precision_mismatch',
    )
    expect(codeOf(() => addCalendarDuration(point('2026', 'year', MADRID), 'P1M'))).toBe(
      'precision_mismatch',
    )
    expect(codeOf(() => addCalendarDuration(point('2026-03-14T09', 'hour', MADRID), 'PT30M'))).toBe(
      'precision_mismatch',
    )
  })

  test('a duration that does not parse is refused with a code', () => {
    for (const d of ['P', '', 'abc', '1D', 'PT']) {
      expect(codeOf(() => addCalendarDuration(point('2026-03-14', 'day', MADRID), d))).toBeTruthy()
    }
  })

  test('a floating day with no context zone is missing_zone only when a zone is needed to place it', () => {
    expect(addCalendarDuration(point('2026-03-14', 'day'), 'P1D', MADRID)).toMatchObject({
      at: '2026-03-15',
    })
  })
})

describe('coarsening (precision widening)', () => {
  test('a day coarsens to its week, month, quarter, season and year alike', () => {
    const d = point('2026-03-14', 'day', MADRID)
    expect(coarsen(d, 'week')).toMatchObject({ at: '2026-W11', precision: 'week' })
    expect(coarsen(d, 'month')).toMatchObject({ at: '2026-03', precision: 'month' })
    expect(coarsen(d, 'quarter')).toMatchObject({ at: '2026-33', precision: 'quarter' })
    expect(coarsen(d, 'season')).toMatchObject({ at: '2026-21', precision: 'season' })
    expect(coarsen(d, 'year')).toMatchObject({ at: '2026', precision: 'year' })
    expect(coarsen(d, 'decade')).toMatchObject({ at: '2020', precision: 'decade' })
    expect(coarsen(d, 'century')).toMatchObject({ at: '2001', precision: 'century' })
    expect(coarsen(d, 'millennium')).toMatchObject({ at: '2001', precision: 'millennium' })
  })

  test('a January day belongs to the winter that began the December before', () => {
    expect(coarsen(point('2026-01-15', 'day', MADRID), 'season')).toMatchObject({ at: '2025-24' })
    expect(coarsen(point('2026-12-15', 'day', MADRID), 'season')).toMatchObject({ at: '2026-24' })
    expect(coarsen(point('2026-02-28', 'day', MADRID), 'season')).toMatchObject({ at: '2025-24' })
  })

  test('a week is coarsened by its Thursday: 2026-W01 is January 2026, 2026-W14 is April, 2026-W53 is December 2026', () => {
    expect(coarsen(point('2026-W01', 'week', MADRID), 'month')).toMatchObject({ at: '2026-01' })
    expect(coarsen(point('2026-W01', 'week', MADRID), 'year')).toMatchObject({ at: '2026' })
    expect(coarsen(point('2026-W14', 'week', MADRID), 'month')).toMatchObject({ at: '2026-04' })
    expect(coarsen(point('2026-W53', 'week', MADRID), 'month')).toMatchObject({ at: '2026-12' })
    expect(coarsen(point('2020-W53', 'week', MADRID), 'year')).toMatchObject({ at: '2020' })
  })

  test('a day to a week follows the ISO week year: 29 December 2025 is 2026-W01 and 1 January 2027 is 2026-W53', () => {
    expect(coarsen(point('2025-12-29', 'day', MADRID), 'week')).toMatchObject({ at: '2026-W01' })
    expect(coarsen(point('2027-01-01', 'day', MADRID), 'week')).toMatchObject({ at: '2026-W53' })
  })

  test('winter 2026 coarsens to the year 2026', () => {
    expect(coarsen(point('2026-24', 'season', MADRID), 'year')).toMatchObject({
      at: '2026',
      precision: 'year',
    })
  })

  test('finer times coarsen to coarser ones, and to a part of the day', () => {
    const m = point('2026-03-14T09:30', 'minute', MADRID)
    expect(coarsen(m, 'hour')).toMatchObject({ at: '2026-03-14T09', precision: 'hour' })
    expect(coarsen(m, 'day')).toMatchObject({ at: '2026-03-14', precision: 'day' })
    expect(coarsen(m, 'daypart')).toMatchObject({
      at: '2026-03-14',
      precision: 'daypart',
      daypart: 'morning',
    })
    const n = point('2026-03-14T09:30:15.042819100', 'nanosecond', MADRID)
    expect(coarsen(n, 'microsecond')).toMatchObject({ at: '2026-03-14T09:30:15.042819' })
    expect(coarsen(n, 'millisecond')).toMatchObject({ at: '2026-03-14T09:30:15.042' })
    expect(coarsen(n, 'second')).toMatchObject({ at: '2026-03-14T09:30:15' })
  })

  test('decades, centuries and millennia count from year 1, and across year 0', () => {
    expect(coarsen(point('1999', 'year', Z0), 'decade')).toMatchObject({ at: '1990' })
    expect(coarsen(point('1900', 'year', Z0), 'century')).toMatchObject({ at: '1801' })
    expect(coarsen(point('1901', 'year', Z0), 'century')).toMatchObject({ at: '1901' })
    expect(coarsen(point('2000', 'year', Z0), 'millennium')).toMatchObject({ at: '1001' })
    expect(coarsen(point('2001', 'year', Z0), 'millennium')).toMatchObject({ at: '2001' })
    expect(coarsen(point('0100', 'year', Z0), 'century')).toMatchObject({ at: '0001' })
    expect(coarsen(point('0101', 'year', Z0), 'century')).toMatchObject({ at: '0101' })
    expect(coarsen(point('0000', 'year', Z0), 'century')).toMatchObject({ at: '-000099' })
    expect(coarsen(point('-000099', 'year', Z0), 'century')).toMatchObject({ at: '-000099' })
    expect(coarsen(point('-000100', 'year', Z0), 'century')).toMatchObject({ at: '-000199' })
    expect(coarsen(point('0000', 'year', Z0), 'millennium')).toMatchObject({ at: '-000999' })
    expect(coarsen(point('0001', 'year', Z0), 'millennium')).toMatchObject({ at: '0001' })
    expect(coarsen(point('-000045', 'year', Z0), 'decade')).toMatchObject({ at: '-000048' })
  })

  test('coarsening drops approx: around May coarsens to spring or the year, never to a month', () => {
    const around = point('2026-05', 'month', MADRID, { approx: true })
    const spring = coarsen(around, 'season')
    expect(spring).toMatchObject({ at: '2026-21', precision: 'season' })
    expect(spring.approx).toBeUndefined()
    expect(coarsen(around, 'year')).toMatchObject({ at: '2026' })
    expect(codeOf(() => coarsen(around, 'month'))).toBe('precision_mismatch')
    expect(codeOf(() => coarsen(around, 'day'))).toBe('precision_mismatch')
  })

  test('a target finer than the time is precision_mismatch, at every precision', () => {
    const order: Precision[] = [
      'nanosecond',
      'microsecond',
      'millisecond',
      'second',
      'minute',
      'hour',
      'day',
      'week',
      'month',
      'year',
      'decade',
      'century',
      'millennium',
    ]
    const at: Record<string, string> = {
      nanosecond: '2026-03-14T09:30:15.042819100',
      microsecond: '2026-03-14T09:30:15.042819',
      millisecond: '2026-03-14T09:30:15.042',
      second: '2026-03-14T09:30:15',
      minute: '2026-03-14T09:30',
      hour: '2026-03-14T09',
      day: '2026-03-14',
      week: '2026-W11',
      month: '2026-03',
      year: '2026',
      decade: '2020',
      century: '2001',
      millennium: '2001',
    }
    for (let i = 0; i < order.length; i++) {
      for (let j = 0; j < i; j++) {
        if (order[i] === 'week' && order[j] === 'day') continue
        const t = point(at[order[i]!]!, order[i]!, MADRID)
        expect(codeOf(() => coarsen(t, order[j]!))).toBe('precision_mismatch')
      }
    }
  })

  test('Y-66000000 with 2 significant digits covers a million years and coarsens to no precision', () => {
    const t = point('Y-66000000', 'year', Z0, { sigDigits: 2 })
    for (const target of ['year', 'decade', 'century', 'millennium'] as const) {
      expect(codeOf(() => coarsen(t, target))).toBe('precision_mismatch')
    }
  })

  test('a quarter and a season neither coarsens to the other; both coarsen to their year', () => {
    const q = point('2026-34', 'quarter', MADRID)
    const s = point('2026-22', 'season', MADRID)
    expect(codeOf(() => coarsen(q, 'season'))).toBe('precision_mismatch')
    expect(codeOf(() => coarsen(s, 'quarter'))).toBe('precision_mismatch')
    expect(coarsen(q, 'year')).toMatchObject({ at: '2026' })
    expect(coarsen(s, 'year')).toMatchObject({ at: '2026' })
  })

  test('a week coarsens to a month by its Thursday but a week is not shorter than a day', () => {
    expect(codeOf(() => coarsen(point('2026-W11', 'week', MADRID), 'day'))).toBe(
      'precision_mismatch',
    )
  })

  test('a floating day takes the context zone and keeps working for the same anchor', () => {
    expect(coarsen(point('2026-03-14', 'day'), 'month', MADRID)).toMatchObject({ at: '2026-03' })
  })
})
