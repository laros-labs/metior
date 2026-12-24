import { describe, expect, test } from 'bun:test'
import { expandRecurrence, sameRecurrence, type Instant, type Recurrence } from '@laros/metior/time'
import { codeOf, point, utc } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'

const plan = (rule: string, at: string, zone = MADRID, duration?: string): Recurrence => ({
  kind: 'recurrence',
  rule,
  start: point(at, 'minute', zone),
  ...(duration ? { duration } : {}),
})

const occurrences = (rec: Recurrence, from: Instant, to: Instant): Instant[] => {
  const out = expandRecurrence(rec, { start: from, end: to }) as unknown as (
    | Instant
    | { start: Instant }
  )[]
  return out.map((o) => ('sec' in o ? o : o.start))
}

describe('expandRecurrence keeps the wall clock across both 2026 clock changes in Madrid', () => {
  test('"every weekday at 09:00" is 09:00 local the week before and after 29 March 2026 (28 March 2027)', () => {
    const weekdays = plan('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '2026-03-23T09:00')
    const got = occurrences(weekdays, utc(2026, 3, 23), utc(2026, 4, 4))
    const want = [23, 24, 25, 26, 27]
      .map((d) => utc(2026, 3, d, 8))
      .concat(
        [30, 31].map((d) => utc(2026, 3, d, 7)),
        [1, 2, 3].map((d) => utc(2026, 4, d, 7)),
      )
    expect(got).toEqual(want)
  })

  test('the 2027 change: 09:00 local the week before and after 28 March 2027', () => {
    const weekdays = plan('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR', '2026-11-02T09:00')
    const got = occurrences(weekdays, utc(2027, 3, 22), utc(2027, 4, 3))
    expect(got).toEqual(
      [22, 23, 24, 25, 26]
        .map((d) => utc(2027, 3, d, 8))
        .concat(
          [29, 30, 31].map((d) => utc(2027, 3, d, 7)),
          [1, 2].map((d) => utc(2027, 4, d, 7)),
        ),
    )
  })

  test('a daily 09:00 across the spring change: 08:00Z on 28 March, 07:00Z on 29 March', () => {
    const daily = plan('FREQ=DAILY', '2026-03-27T09:00')
    expect(occurrences(daily, utc(2026, 3, 27), utc(2026, 3, 31))).toEqual([
      utc(2026, 3, 27, 8),
      utc(2026, 3, 28, 8),
      utc(2026, 3, 29, 7),
      utc(2026, 3, 30, 7),
    ])
  })

  test('a daily 09:00 across the autumn change: 07:00Z on 24 October, 08:00Z on 25 October', () => {
    const daily = plan('FREQ=DAILY', '2026-10-23T09:00')
    expect(occurrences(daily, utc(2026, 10, 24), utc(2026, 10, 27))).toEqual([
      utc(2026, 10, 24, 7),
      utc(2026, 10, 25, 8),
      utc(2026, 10, 26, 8),
    ])
  })

  test('an occurrence in the skipped hour lands after it; one in the repeated hour is the first', () => {
    const daily = plan('FREQ=DAILY', '2026-03-28T02:30')
    expect(occurrences(daily, utc(2026, 3, 28), utc(2026, 3, 31))).toEqual([
      utc(2026, 3, 28, 1, 30),
      utc(2026, 3, 29, 1, 30),
      utc(2026, 3, 30, 0, 30),
    ])
    const autumn = plan('FREQ=DAILY', '2026-10-24T02:30')
    expect(occurrences(autumn, utc(2026, 10, 24), utc(2026, 10, 27))).toEqual([
      utc(2026, 10, 24, 0, 30),
      utc(2026, 10, 25, 0, 30),
      utc(2026, 10, 26, 1, 30),
    ])
  })

  test('a plan in a midnight-change zone (America/Santiago) keeps its wall clock; one at 00:30 on the skipped day lands at 01:30', () => {
    const daily = plan('FREQ=DAILY', '2026-09-05T00:30', 'America/Santiago')
    expect(occurrences(daily, utc(2026, 9, 5), utc(2026, 9, 8))).toEqual([
      utc(2026, 9, 5, 4, 30),
      utc(2026, 9, 6, 4, 30),
      utc(2026, 9, 7, 3, 30),
    ])
  })

  test('a plan in a half-hour-change zone (Australia/Lord_Howe) keeps its wall clock', () => {
    const daily = plan('FREQ=DAILY', '2026-10-03T09:00', 'Australia/Lord_Howe')
    expect(occurrences(daily, utc(2026, 10, 2), utc(2026, 10, 5))).toEqual([
      utc(2026, 10, 2, 22, 30),
      utc(2026, 10, 3, 22, 0),
      utc(2026, 10, 4, 22, 0),
    ])
  })

  test('a plan in a zone with no clock change never moves in exact time', () => {
    const daily = plan('FREQ=DAILY', '2026-03-27T09:00', 'Asia/Tokyo')
    expect(
      occurrences(daily, utc(2026, 3, 26), utc(2026, 10, 30)).every(
        (o, i, a) => i === 0 || o.sec - a[i - 1]!.sec === 86_400n,
      ),
    ).toBe(true)
  })

  test('hourly steps on the wall clock through the repeated hour', () => {
    const hourly = plan('FREQ=HOURLY;COUNT=4', '2026-10-25T00:00')
    expect(occurrences(hourly, utc(2026, 10, 24), utc(2026, 10, 26))).toEqual([
      utc(2026, 10, 24, 22),
      utc(2026, 10, 24, 23),
      utc(2026, 10, 25, 0),
      utc(2026, 10, 25, 2),
    ])
  })
})

describe('rules RFC 5545 allows', () => {
  test('BYWEEKNO=1 with no BYDAY is the whole week: 4 to 10 January 2027', () => {
    const rec = plan('FREQ=YEARLY;BYWEEKNO=1', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2027, 1, 4), utc(2027, 1, 11))).toEqual(
      [4, 5, 6, 7, 8, 9, 10].map((d) => utc(2027, 1, d, 8)),
    )
    expect(occurrences(rec, utc(2027, 1, 1), utc(2027, 1, 4))).toEqual([])
  })

  test('BYWEEKNO=20 alone is the whole week: 17 to 23 May 2027', () => {
    const rec = plan('FREQ=YEARLY;BYWEEKNO=20', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2027, 5, 1), utc(2027, 6, 1))).toEqual(
      [17, 18, 19, 20, 21, 22, 23].map((d) => utc(2027, 5, d, 7)),
    )
  })

  test('BYWEEKNO=20;BYMONTHDAY=15 gives 15 May only in the years week 20 holds it (2026 and 2028, not 2027)', () => {
    const rec = plan('FREQ=YEARLY;BYWEEKNO=20;BYMONTHDAY=15', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2026, 1, 1), utc(2029, 1, 1))).toEqual([
      utc(2026, 5, 15, 7),
      utc(2028, 5, 15, 7),
    ])
  })

  test('BYWEEKNO=20;BYYEARDAY=140 gives day 140 only in the years week 20 holds it (20 May 2027, not 2026)', () => {
    const rec = plan('FREQ=YEARLY;BYWEEKNO=20;BYYEARDAY=140', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2026, 1, 1), utc(2028, 1, 1))).toEqual([utc(2027, 5, 20, 7)])
  })

  test('a negative BYYEARDAY limits a BYWEEKNO rule: -226 is day 140 of 2027, so 20 May 2027 and not 2026', () => {
    const rec = plan('FREQ=YEARLY;BYWEEKNO=20;BYYEARDAY=-226', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2026, 1, 1), utc(2028, 1, 1))).toEqual([utc(2027, 5, 20, 7)])
  })

  test('the last Sunday of the month: MONTHLY;BYDAY=SU;BYSETPOS=-1 reads 28 March 2027, not 21, and 02:30 lands after the skipped hour', () => {
    const rec = plan('FREQ=MONTHLY;BYDAY=SU;BYSETPOS=-1', '2027-01-01T02:30')
    expect(occurrences(rec, utc(2027, 3, 1), utc(2027, 4, 1))).toEqual([utc(2027, 3, 28, 1, 30)])
  })

  test('every 4 hours from 27 March 00:00 Madrid steps on the wall clock: 00, 04, 08, 12 on 28 March', () => {
    const rec = plan('FREQ=HOURLY;INTERVAL=4', '2027-03-27T00:00')
    expect(occurrences(rec, utc(2027, 3, 27, 22, 30), utc(2027, 3, 28, 10, 30))).toEqual([
      utc(2027, 3, 27, 23),
      utc(2027, 3, 28, 2),
      utc(2027, 3, 28, 6),
      utc(2027, 3, 28, 10),
    ])
  })
})

describe('hourly plans step on the wall clock; a read costs by its window', () => {
  test('across the spring change 2027-03-28 an hourly plan lists 03:00+02:00 once, then 04:00+02:00', () => {
    const hourly = plan('FREQ=HOURLY', '2027-03-27T00:00')
    expect(occurrences(hourly, utc(2027, 3, 28, 0, 30), utc(2027, 3, 28, 2, 30))).toEqual([
      utc(2027, 3, 28, 1),
      utc(2027, 3, 28, 2),
    ])
  })

  test('an instant is listed once however many wall-clock times land on it: half-hourly across the spring change', () => {
    const rec = plan('FREQ=HOURLY;BYMINUTE=0,30', '2027-03-27T00:00')
    expect(occurrences(rec, utc(2027, 3, 28, 0), utc(2027, 3, 28, 2))).toEqual([
      utc(2027, 3, 28, 0),
      utc(2027, 3, 28, 0, 30),
      utc(2027, 3, 28, 1),
      utc(2027, 3, 28, 1, 30),
    ])
  })

  test.each([
    ['03:30+02:00', '2027-03-17T17:00', utc(2027, 3, 28, 1, 30)],
    ['03:00+02:00', '2027-03-17T16:30', utc(2027, 3, 28, 1)],
  ] as const)(
    'a read capped at 500 across the spring change lists the first 500 distinct instants, the last at %s',
    (_name, startAt, last) => {
      const rec = plan('FREQ=HOURLY;BYMINUTE=0,30', startAt)
      const got = occurrences(rec, utc(2027, 3, 17), utc(2027, 4, 10))
      // every half hour in exact time, since the skipped wall times land on the next ones and are listed once
      const first = last.sec - 499n * 1800n
      expect(got).toHaveLength(500)
      expect(got).toEqual(
        Array.from({ length: 500 }, (_, i) => ({ sec: first + BigInt(i) * 1800n, ns: 0 })),
      )
    },
  )

  test('the repeated hour of 31 October 2027 gives one 02:00 occurrence, not two', () => {
    const hourly = plan('FREQ=HOURLY', '2027-10-30T22:00')
    expect(occurrences(hourly, utc(2027, 10, 30, 22, 30), utc(2027, 10, 31, 3, 30))).toEqual([
      utc(2027, 10, 30, 23),
      utc(2027, 10, 31, 0),
      utc(2027, 10, 31, 2),
      utc(2027, 10, 31, 3),
    ])
  })

  test('a daily plan from year 1 reads one window of 2027 as the same plan from 2026, and fast', () => {
    const old = plan('FREQ=DAILY', '0001-01-01T09:00')
    const recent = plan('FREQ=DAILY', '2026-01-01T09:00')
    const t0 = performance.now()
    const got = occurrences(old, utc(2027, 1, 1), utc(2027, 1, 3))
    expect(performance.now() - t0).toBeLessThan(200)
    expect(got).toEqual([utc(2027, 1, 1, 8), utc(2027, 1, 2, 8)])
    expect(got).toEqual(occurrences(recent, utc(2027, 1, 1), utc(2027, 1, 3)))
  })
})

describe('UNTIL counts its whole day', () => {
  test('UNTIL=20270331T215959Z includes 31 March 2027 at 22:30 Madrid, and not 1 April', () => {
    const rec = plan('FREQ=DAILY;UNTIL=20270331T215959Z', '2027-03-30T22:30')
    expect(occurrences(rec, utc(2027, 3, 29), utc(2027, 4, 5))).toEqual([
      utc(2027, 3, 30, 20, 30),
      utc(2027, 3, 31, 20, 30),
    ])
  })

  test('UNTIL as a date, beside a start at day, holds all of that day (RFC 5545 § 3.3.10)', () => {
    const rec: Recurrence = {
      kind: 'recurrence',
      rule: 'FREQ=DAILY;UNTIL=20270331',
      start: point('2027-03-30', 'day', MADRID),
    }
    const got = occurrences(rec, utc(2027, 3, 29), utc(2027, 4, 5))
    expect(got).toEqual([utc(2027, 3, 29, 22), utc(2027, 3, 30, 22)])
  })
})

describe('what a rule yields', () => {
  test('COUNT stops after that many occurrences', () => {
    const rec = plan('FREQ=DAILY;COUNT=3', '2026-11-02T09:00')
    expect(occurrences(rec, utc(2026, 1, 1), utc(2030, 1, 1))).toHaveLength(3)
  })

  test('COUNT=10000 is accepted; a series lists at most 500 occurrences by default', () => {
    const rec = plan('FREQ=DAILY;COUNT=10000', '2026-11-02T09:00')
    const t0 = performance.now()
    const got = occurrences(rec, utc(2026, 1, 1), utc(2200, 1, 1))
    expect(performance.now() - t0).toBeLessThan(5000)
    expect(got.length).toBeGreaterThan(0)
    expect(got.length).toBeLessThanOrEqual(500)
    for (let i = 1; i < got.length; i++) expect(got[i]!.sec > got[i - 1]!.sec).toBe(true)
  })

  test('a COUNT above 10,000 is invalid_rrule: 10001 and 1000000000', () => {
    for (const count of ['10001', '1000000000']) {
      const rec = plan(`FREQ=DAILY;COUNT=${count}`, '2026-11-02T09:00')
      const t0 = performance.now()
      expect(
        codeOf(() => expandRecurrence(rec, { start: utc(2026, 1, 1), end: utc(2200, 1, 1) })),
      ).toBe('invalid_rrule')
      expect(performance.now() - t0).toBeLessThan(500)
    }
  })

  test('an endless rule over a huge window stays inside the cap too', () => {
    const rec = plan('FREQ=DAILY', '2026-11-02T09:00')
    const got = occurrences(rec, utc(2026, 1, 1), utc(270_000, 1, 1))
    expect(got.length).toBeLessThan(50_000_000)
  })

  test('occurrences are in order and only within the window', () => {
    const rec = plan('FREQ=WEEKLY;BYDAY=TU,MO', '2026-11-02T09:00')
    const got = occurrences(rec, utc(2026, 11, 9), utc(2026, 11, 24))
    expect(got).toEqual([
      utc(2026, 11, 9, 8),
      utc(2026, 11, 10, 8),
      utc(2026, 11, 16, 8),
      utc(2026, 11, 17, 8),
      utc(2026, 11, 23, 8),
    ])
  })

  test('a window before the start gives nothing', () => {
    expect(
      occurrences(plan('FREQ=DAILY', '2026-11-02T09:00'), utc(2026, 1, 1), utc(2026, 2, 1)),
    ).toEqual([])
  })

  test('MONTHLY on the 31st skips months without one', () => {
    const rec = plan('FREQ=MONTHLY;BYMONTHDAY=31', '2026-01-31T10:00')
    const got = occurrences(rec, utc(2026, 1, 1), utc(2027, 1, 1))
    const hour = (m: number) => (m === 1 || m === 10 || m === 12 ? 9 : 8)
    expect(got).toEqual([1, 3, 5, 7, 8, 10, 12].map((m) => utc(2026, m, 31, hour(m))))
  })

  test('a leap day on YEARLY keeps to leap years only', () => {
    const rec = plan('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '2024-02-29T12:00', 'Etc/UTC')
    const got = occurrences(rec, utc(2024, 1, 1), utc(2034, 1, 1))
    expect(got).toEqual([utc(2024, 2, 29, 12), utc(2028, 2, 29, 12), utc(2032, 2, 29, 12)])
  })

  test('a leap day in a century year: 2100 has none', () => {
    const rec = plan('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29', '2096-02-29T12:00', 'Etc/UTC')
    expect(occurrences(rec, utc(2096, 1, 1), utc(2110, 1, 1))).toEqual([
      utc(2096, 2, 29, 12),
      utc(2104, 2, 29, 12),
      utc(2108, 2, 29, 12),
    ])
  })

  test('INTERVAL steps the frequency', () => {
    const rec = plan('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', '2026-11-02T09:00')
    expect(occurrences(rec, utc(2026, 11, 1), utc(2026, 12, 15))).toEqual([
      utc(2026, 11, 2, 8),
      utc(2026, 11, 16, 8),
      utc(2026, 11, 30, 8),
      utc(2026, 12, 14, 8),
    ])
  })
})

describe('refusals are TimeError invalid_rrule', () => {
  const win = (rec: Recurrence) => () =>
    expandRecurrence(rec, { start: utc(2026, 11, 1), end: utc(2026, 12, 1) })

  test('INTERVAL=0 is invalid_rrule', () => {
    expect(codeOf(win(plan('FREQ=DAILY;INTERVAL=0', '2026-11-02T09:00')))).toBe('invalid_rrule')
  })

  test('a rule rrule does not parse is invalid_rrule', () => {
    for (const rule of [
      'NOTARULE',
      '',
      'FREQ=SOMETIMES',
      'FREQ=DAILY;BYDAY=XX',
      'FREQ=DAILY;;',
      '__proto__',
    ]) {
      expect(codeOf(win(plan(rule, '2026-11-02T09:00')))).toBe('invalid_rrule')
    }
  })

  test('a rule holding DTSTART, TZID, RDATE or EXDATE is refused', () => {
    for (const rule of [
      'FREQ=DAILY;DTSTART=20261102T090000',
      'FREQ=DAILY;TZID=Europe/Madrid',
      'FREQ=DAILY;RDATE=20261103',
      'FREQ=DAILY;EXDATE=20261103',
    ]) {
      expect(codeOf(win(plan(rule, '2026-11-02T09:00')))).toBeTruthy()
    }
  })

  test('FREQ of SECONDLY is refused; MINUTELY is a plan', () => {
    expect(codeOf(win(plan('FREQ=SECONDLY', '2026-11-02T09:00')))).toBe('invalid_rrule')
    expect(win(plan('FREQ=MINUTELY;INTERVAL=15;COUNT=3', '2026-11-02T09:00'))).not.toThrow()
  })

  test('a start with a fixed offset, no zone or approx is refused; an unknown zone is invalid_zone', () => {
    expect(codeOf(win(plan('FREQ=DAILY', '2026-11-02T09:00', '+01:00')))).toBeTruthy()
    expect(
      codeOf(
        win({
          kind: 'recurrence',
          rule: 'FREQ=DAILY',
          start: { kind: 'point', at: '2026-11-02', precision: 'day' },
        }),
      ),
    ).toBeTruthy()
    expect(
      codeOf(
        win({
          kind: 'recurrence',
          rule: 'FREQ=DAILY',
          start: point('2026-11-02T09:00', 'minute', MADRID, { approx: true }),
        }),
      ),
    ).toBeTruthy()
    expect(codeOf(win(plan('FREQ=DAILY', '2026-11-02T09:00', 'Mars/Phobos')))).toBe('invalid_zone')
  })

  test('a duration that does not parse or is not positive is refused', () => {
    for (const duration of ['P', 'PT0S', '-PT15M', 'abc']) {
      expect(codeOf(win(plan('FREQ=DAILY', '2026-11-02T09:00', MADRID, duration)))).toBeTruthy()
    }
  })

  test('a BYSECOND other than 0 is invalid_rrule, since a plan start stops at the minute', () => {
    expect(codeOf(win(plan('FREQ=DAILY;BYSECOND=30', '2026-11-02T09:00')))).toBe('invalid_rrule')
    expect(() => win(plan('FREQ=DAILY;BYSECOND=0', '2026-11-02T09:00'))()).not.toThrow()
  })

  test('a start outside years 1 to 9999 (rrule range) is invalid_value', () => {
    expect(codeOf(win(plan('FREQ=DAILY', '+010000-01-01T09:00')))).toBe('invalid_value')
    expect(codeOf(win(plan('FREQ=DAILY', '0000-01-01T09:00')))).toBe('invalid_value')
  })

  test('a rule with no occurrence in its first 10,000 periods is invalid_rrule, quickly', () => {
    // from 16:45 every 3 hours is 16, 19, 22, 01, ...: the hour 0 never comes
    const rec = plan('FREQ=HOURLY;INTERVAL=3;BYHOUR=0', '2026-11-02T16:45')
    const t0 = performance.now()
    expect(codeOf(win(rec))).toBe('invalid_rrule')
    expect(performance.now() - t0).toBeLessThan(1000)
  })

  test('a rare but real rule is accepted: a leap day on a Monday reads its next occurrence, 29 February 2044', () => {
    const rec = plan('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO', '2026-01-01T09:00')
    expect(occurrences(rec, utc(2027, 1, 1), utc(2060, 1, 1))).toEqual([utc(2044, 2, 29, 8)])
  })

  test('a COUNT plan that walks more than 10,000 hourly periods in total still reads its last week: the 600th occurrence is the last', () => {
    // 300 weekdays from Monday 4 January 2027 end on Friday 25 February 2028, at 09:00 and 17:00
    const rec = plan('FREQ=HOURLY;BYHOUR=9,17;BYDAY=MO,TU,WE,TH,FR;COUNT=600', '2027-01-04T09:00')
    const week = [21, 22, 23, 24, 25].flatMap((d) => [utc(2028, 2, d, 8), utc(2028, 2, d, 16)])
    expect(occurrences(rec, utc(2028, 2, 21), utc(2028, 2, 28))).toEqual(week)
    expect(occurrences(rec, utc(2028, 2, 26), utc(2028, 4, 1))).toEqual([])
  })

  test.each([
    'FREQ=MONTHLY;BYWEEKNO=1',
    'FREQ=DAILY;BYWEEKNO=1',
    'FREQ=DAILY;BYYEARDAY=100',
    'FREQ=WEEKLY;BYYEARDAY=100',
    'FREQ=MONTHLY;BYYEARDAY=100',
    'FREQ=WEEKLY;BYMONTHDAY=1',
    'FREQ=WEEKLY;BYDAY=1MO',
    'FREQ=DAILY;BYDAY=-1FR',
    'FREQ=YEARLY;BYWEEKNO=1;BYDAY=1MO',
    'FREQ=MONTHLY;BYSETPOS=1',
  ])('a pair RFC 5545 section 3.3.10 forbids is invalid_rrule: %s', (rule) => {
    expect(codeOf(win(plan(rule, '2026-11-02T09:00')))).toBe('invalid_rrule')
  })

  test.each(['FREQ=YEARLY;BYWEEKNO=20;BYMONTHDAY=1', 'FREQ=YEARLY;BYWEEKNO=20;BYYEARDAY=1'])(
    'a BYWEEKNO rule whose parts never meet is invalid_rrule: %s',
    (rule) => {
      expect(codeOf(win(plan(rule, '2026-11-02T09:00')))).toBe('invalid_rrule')
    },
  )

  test('a hostile rule of 100,000 characters is refused or bounded, never a hang', () => {
    const t0 = performance.now()
    try {
      expandRecurrence(
        plan('FREQ=DAILY;BYDAY=' + 'MO,'.repeat(40_000) + 'MO', '2026-11-02T09:00'),
        { start: utc(2026, 11, 1), end: utc(2026, 12, 1) },
      )
    } catch (e) {
      expect((e as { code?: string }).code).toBeTruthy()
    }
    expect(performance.now() - t0).toBeLessThan(3000)
  })
})

describe('sameRecurrence compares by the RFC 5545 rule normal form', () => {
  const at = '2026-11-02T09:00'
  test('BYDAY=MO,TU and BYDAY=TU,MO are one value', () => {
    expect(
      sameRecurrence(plan('FREQ=WEEKLY;BYDAY=MO,TU', at), plan('FREQ=WEEKLY;BYDAY=TU,MO', at)),
    ).toBe(true)
  })

  test('upper-cased, parts in RFC 5545 order, lists sorted and deduplicated, INTERVAL=1 and WKST=MO dropped', () => {
    const base = plan('FREQ=WEEKLY;BYDAY=MO', at)
    expect(sameRecurrence(base, plan('freq=weekly;byday=mo', at))).toBe(true)
    expect(sameRecurrence(base, plan('BYDAY=MO;FREQ=WEEKLY', at))).toBe(true)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;BYDAY=MO,MO', at))).toBe(true)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;INTERVAL=1;WKST=MO;BYDAY=MO', at))).toBe(true)
    expect(
      sameRecurrence(
        plan('FREQ=MONTHLY;BYMONTHDAY=15,1', at),
        plan('FREQ=MONTHLY;BYMONTHDAY=1,15', at),
      ),
    ).toBe(true)
  })

  test('another interval, day, frequency, weekday start or WKST is another value', () => {
    const base = plan('FREQ=WEEKLY;BYDAY=MO', at)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;INTERVAL=2;BYDAY=MO', at))).toBe(false)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;BYDAY=TU', at))).toBe(false)
    expect(sameRecurrence(base, plan('FREQ=DAILY', at))).toBe(false)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;WKST=SU;BYDAY=MO', at))).toBe(false)
  })

  test('the same rule from another start or in another zone is another value', () => {
    const base = plan('FREQ=WEEKLY;BYDAY=MO', at)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;BYDAY=MO', '2026-11-09T09:00'))).toBe(false)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;BYDAY=MO', at, 'Europe/Lisbon'))).toBe(false)
    expect(sameRecurrence(base, plan('FREQ=WEEKLY;BYDAY=MO', '2026-11-02T10:00'))).toBe(false)
  })

  test('its duration in normal form: PT0H15M and PT15M, PT90M and PT1H30M are one; PT24H and P1D are not', () => {
    const r = (d: string) => plan('FREQ=DAILY', at, MADRID, d)
    expect(sameRecurrence(r('PT0H15M'), r('PT15M'))).toBe(true)
    expect(sameRecurrence(r('PT90M'), r('PT1H30M'))).toBe(true)
    expect(sameRecurrence(r('PT24H'), r('P1D'))).toBe(false)
    expect(sameRecurrence(r('PT15M'), plan('FREQ=DAILY', at))).toBe(false)
  })

  test('a plan equals itself and a rule that refuses to parse throws invalid_rrule', () => {
    const base = plan('FREQ=WEEKLY;BYDAY=MO', at)
    expect(sameRecurrence(base, structuredClone(base))).toBe(true)
    expect(codeOf(() => sameRecurrence(base, plan('NOTARULE', at)))).toBe('invalid_rrule')
  })
})
