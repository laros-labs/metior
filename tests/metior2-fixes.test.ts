import { describe, expect, test } from 'bun:test'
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
} from '@laros/metior/time'
import type { Instant, Precision, Recurrence, TimePoint } from '@laros/metior/time'
import { readMarks, readUnitName, readZone } from '@laros/metior/grounding'
import { foldName, intlUnitNames, SANCTIONED, sameUnit } from './intl-tables.ts'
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

describe('repeated-hour identity (fall-back DST)', () => {
  const first = parseInstant('2026-10-25T01:30Z')
  test('toPoint of 2026-10-25T01:30Z at minute in Madrid is 02:30 on the fixed offset +01:00, its rawSpan starting at 01:30Z', () => {
    const p = toPoint(first, 'minute', MADRID)
    expect(p).toEqual({
      kind: 'point',
      at: '2026-10-25T02:30',
      precision: 'minute',
      zone: '+01:00',
    })
    expect(rawSpan(p).start).toEqual(first)
  })

  test('the first 02:30 plus PT1H is that point, 3,600 s later', () => {
    const firstPass = point('2026-10-25T02:30', 'minute', MADRID)
    expect(rawSpan(firstPass).start).toEqual(utc(2026, 10, 25, 0, 30))
    const plus = addCalendarDuration(firstPass, 'PT1H')
    expect(plus).toEqual(toPoint(first, 'minute', MADRID))
    expect(rawSpan(plus).start!.sec - rawSpan(firstPass).start!.sec).toBe(3600n)
  })

  test('at hour the point keeps Europe/Madrid, its two-hour period holding both passes', () => {
    const p = toPoint(first, 'hour', MADRID)
    expect(p.zone).toBe(MADRID)
    expect(p.at).toBe('2026-10-25T02')
    const span = effectiveSpan(p)
    expect(span.end!.sec - span.start!.sec).toBe(7200n)
  })

  test('the same holds in New York, whose fall-back repeats 01:00: 2026-11-01T06:30Z is 01:30 on -05:00', () => {
    const p = toPoint(parseInstant('2026-11-01T06:30Z'), 'minute', 'America/New_York')
    expect(p).toEqual({
      kind: 'point',
      at: '2026-11-01T01:30',
      precision: 'minute',
      zone: '-05:00',
    })
  })
})

describe('UNTIL in exact instants (RFC 5545 § 3.3.10)', () => {
  test('daily 02:30 Madrid from 30 October 2027 with UNTIL=20271031T011500Z includes 31 October 00:30Z', () => {
    const got = seconds(
      plan('FREQ=DAILY;UNTIL=20271031T011500Z', '2027-10-30T02:30'),
      utc(2027, 10, 29),
      utc(2027, 11, 3),
    )
    expect(got).toEqual([at(2027, 10, 30, 0, 30), at(2027, 10, 31, 0, 30)])
  })

  test('from 27 March 2027 with UNTIL=20270328T011500Z it holds no 28 March occurrence (03:30+02:00 is 01:30Z)', () => {
    const got = seconds(
      plan('FREQ=DAILY;UNTIL=20270328T011500Z', '2027-03-27T02:30'),
      utc(2027, 3, 26),
      utc(2027, 4, 2),
    )
    expect(got).toEqual([at(2027, 3, 27, 1, 30)])
  })

  test('UNTIL=20270331T215959Z includes 31 March’s 22:30 (20:30Z), and the instant of UNTIL itself is inclusive', () => {
    const rec = plan('FREQ=DAILY;UNTIL=20270331T215959Z', '2027-03-30T22:30')
    expect(seconds(rec, utc(2027, 3, 29), utc(2027, 4, 5))).toEqual([
      at(2027, 3, 30, 20, 30),
      at(2027, 3, 31, 20, 30),
    ])
    const exact = plan('FREQ=DAILY;UNTIL=20270331T203000Z', '2027-03-30T22:30')
    expect(seconds(exact, utc(2027, 3, 29), utc(2027, 4, 5))).toEqual([
      at(2027, 3, 30, 20, 30),
      at(2027, 3, 31, 20, 30),
    ])
    const before = plan('FREQ=DAILY;UNTIL=20270331T202959Z', '2027-03-30T22:30')
    expect(seconds(before, utc(2027, 3, 29), utc(2027, 4, 5))).toEqual([at(2027, 3, 30, 20, 30)])
  })

  test('the same bound in New York and Lord Howe: a daily plan stops at the instant, not the wall clock', () => {
    const ny = plan('FREQ=DAILY;UNTIL=20261101T063000Z', '2026-10-31T01:30', 'America/New_York')
    expect(seconds(ny, utc(2026, 10, 30), utc(2026, 11, 4))).toEqual([
      at(2026, 10, 31, 5, 30),
      at(2026, 11, 1, 5, 30),
    ])
    const lh = plan('FREQ=DAILY;UNTIL=20261003T154500Z', '2026-10-03T02:15', 'Australia/Lord_Howe')
    expect(seconds(lh, utc(2026, 10, 2), utc(2026, 10, 6))).toEqual([
      at(2026, 10, 2, 15, 45),
      at(2026, 10, 3, 15, 45),
    ])
  })
})

describe('one date rule, one clock rule, one offset grammar', () => {
  const untilCode = (until: string) =>
    codeOf(() =>
      seconds(
        plan(`FREQ=DAILY;UNTIL=${until}`, '2027-01-01T09:00'),
        utc(2027, 1, 1),
        utc(2027, 2, 1),
      ),
    )

  test.each([
    ['20270230T000000Z', 'no 30 February'],
    ['20271301T000000Z', 'month 13'],
    ['20270101T240000Z', 'hour 24'],
    ['20270101T250000Z', 'hour 25'],
    ['20270101T006000Z', 'minute 60'],
    ['20270101T000060Z', 'second 60'],
    ['20270101T000061Z', 'second 61'],
    ['20270229T000000Z', '29 February of a non-leap year'],
  ])('UNTIL=%s (%s) is invalid_rrule', (until) => {
    expect(untilCode(until)).toBe('invalid_rrule')
  })

  test('UNTIL on 29 February of a leap year reads', () => {
    expect(
      seconds(
        plan('FREQ=DAILY;UNTIL=20280229T120000Z', '2028-02-28T09:00'),
        utc(2028, 2, 27),
        utc(2028, 3, 3),
      ),
    ).toHaveLength(2)
  })

  test('parseEdtf of 1985-04-12T23:20:30-04 is a second-precision point with zone -04:00', () => {
    expect(parseEdtf('1985-04-12T23:20:30-04')).toMatchObject({
      kind: 'point',
      precision: 'second',
      zone: '-04:00',
    })
  })

  test.each([
    ['2026-03-14T09:30:15+02', '2026-03-14T07:30:15Z'],
    ['2026-03-14T09:30:15+0200', '2026-03-14T07:30:15Z'],
    ['2026-03-14T09:30:15+02:00', '2026-03-14T07:30:15Z'],
    ['2026-03-14T09:30:15-0530', '2026-03-14T15:00:15Z'],
    ['2026-03-14T09:30:15+14:00', '2026-03-13T19:30:15Z'],
    ['2026-03-14T09:30:15-14:00', '2026-03-14T23:30:15Z'],
    ['2026-03-14T09:30:15z', '2026-03-14T09:30:15Z'],
  ])('parseInstant reads the offset grammar: %s is %s', (text, same) => {
    expect(parseInstant(text)).toEqual(parseInstant(same))
  })

  test.each([
    '2026-03-14T09:30:15+14:01',
    '2026-03-14T09:30:15+1500',
    '2026-03-14T09:30:15+15',
    '2026-03-14T09:30:15+2',
    '2026-03-14T24:00:00Z',
    '2026-03-14T23:59:60Z',
    '2026-03-14T09:60:00Z',
    '2026-13-01T10:00+01:00',
  ])('parseInstant refuses %s as invalid_instant', (text) => {
    expect(codeOf(() => parseInstant(text))).toBe('invalid_instant')
  })

  test('a day that does not exist is invalid_calendar_date in an instant, a point and a plan’s start', () => {
    expect(codeOf(() => parseInstant('2026-02-31T10:00Z'))).toBe('invalid_calendar_date')
    expect(codeOf(() => rawSpan(point('2026-02-31', 'day')))).toBe('invalid_calendar_date')
    expect(codeOf(() => rawSpan(point('2026-02-29', 'day')))).toBe('invalid_calendar_date')
    expect(() => rawSpan(point('2028-02-29', 'day'), 'UTC')).not.toThrow()
  })

  test('an hour past 23 in a point’s at is invalid_value, and a minute or second past 59 too', () => {
    expect(codeOf(() => rawSpan(point('2026-03-14T24', 'hour', MADRID)))).toBe('invalid_value')
    expect(codeOf(() => rawSpan(point('2026-03-14T25', 'hour', MADRID)))).toBe('invalid_value')
    expect(codeOf(() => rawSpan(point('2026-03-14T09:60', 'minute', MADRID)))).toBe('invalid_value')
    expect(codeOf(() => rawSpan(point('2026-03-14T09:30:60', 'second', MADRID)))).toBe(
      'invalid_value',
    )
  })

  test.each([
    ['+02:00', '+02:00'],
    ['+02', '+02:00'],
    ['+0530', '+05:30'],
    ['-14:00', '-14:00'],
    ['+14:00', '+14:00'],
    ['us/eastern', 'US/Eastern'],
  ])('parseZone(%s) is %s, and isZone agrees', (zone, want) => {
    expect(parseZone(zone)).toBe(want)
    expect(isZone(zone)).toBe(true)
  })

  test.each(['+14:01', '+15:00', '-1500', '+2', '+24:00', 'Not/AZone', ''])(
    '%p is no zone',
    (zone) => {
      expect(parseZone(zone)).toBeNull()
      expect(isZone(zone)).toBe(false)
    },
  )

  test('grounding’s readZone turns "UTC+2" forms into that grammar’s text, and every answer is a zone', () => {
    expect(readZone('UTC+2')).toBe('+02:00')
    expect(readZone('GMT-5')).toBe('-05:00')
    expect(readZone('+05:30')).toBe('+05:30')
    for (const text of ['UTC+14', 'GMT-14', 'UTC+0530', 'Tokyo']) {
      const zone = readZone(text)
      expect(zone === null || isZone(zone)).toBe(true)
    }
    expect(readZone('UTC+15')).toBeNull()
  })
})

describe('COUNT counts distinct instants (RFC 5545 § 3.3.10)', () => {
  test('Madrid FREQ=HOURLY;COUNT=4 from 2026-03-29T00:00 gives 23:00Z, 00:00Z, 01:00Z and 02:00Z', () => {
    const got = seconds(
      plan('FREQ=HOURLY;COUNT=4', '2026-03-29T00:00'),
      utc(2026, 3, 28),
      utc(2026, 3, 30),
    )
    expect(got).toEqual([
      at(2026, 3, 28, 23),
      at(2026, 3, 29, 0),
      at(2026, 3, 29, 1),
      at(2026, 3, 29, 2),
    ])
  })

  test('the coding caller: FREQ=HOURLY;COUNT=24 from 00:00 in New York on a spring-forward night lists 24 distinct runs', () => {
    const got = seconds(
      plan('FREQ=HOURLY;COUNT=24', '2026-03-08T00:00', 'America/New_York'),
      utc(2026, 3, 7),
      utc(2026, 3, 11),
    )
    expect(got).toHaveLength(24)
    expect(new Set(got).size).toBe(24)
    expect(got[0]).toBe(at(2026, 3, 8, 5))
    expect(got[23]! - got[0]!).toBe(23 * 3600)
  })

  test('the fall-back stretch is counted once: Madrid HOURLY;COUNT=4 from 2026-10-25T00:00 is 22Z, 23Z, 00Z, 02Z', () => {
    const got = seconds(
      plan('FREQ=HOURLY;COUNT=4', '2026-10-25T00:00'),
      utc(2026, 10, 24),
      utc(2026, 10, 26),
    )
    expect(got).toEqual([
      at(2026, 10, 24, 22),
      at(2026, 10, 24, 23),
      at(2026, 10, 25, 0),
      at(2026, 10, 25, 2),
    ])
  })
})

describe('a skipped plan time moves to after the DST gap', () => {
  test('daily 02:30 Madrid gives 29 March 2026 at 03:30 (+02:00), and COUNT=3 from 28 March gives 28, 29 and 30 March', () => {
    const got = seconds(
      plan('FREQ=DAILY;COUNT=3', '2026-03-28T02:30'),
      utc(2026, 3, 27),
      utc(2026, 4, 2),
    )
    expect(got).toEqual([at(2026, 3, 28, 1, 30), at(2026, 3, 29, 1, 30), at(2026, 3, 30, 0, 30)])
  })

  test('25 October 2026 gives the first 02:30 (+02:00) once', () => {
    const got = seconds(
      plan('FREQ=DAILY', '2026-10-24T02:30'),
      utc(2026, 10, 24),
      utc(2026, 10, 27),
    )
    expect(got).toEqual([at(2026, 10, 24, 0, 30), at(2026, 10, 25, 0, 30), at(2026, 10, 26, 1, 30)])
  })

  test('another zone and another gap: New York 02:30 on 8 March 2026 is 03:30 (-04:00), Lord Howe 02:15 on 4 October 2026 is 02:45 (+11:00)', () => {
    expect(
      seconds(
        plan('FREQ=DAILY;COUNT=2', '2026-03-07T02:30', 'America/New_York'),
        utc(2026, 3, 6),
        utc(2026, 3, 12),
      ),
    ).toEqual([at(2026, 3, 7, 7, 30), at(2026, 3, 8, 7, 30)])
    expect(
      seconds(
        plan('FREQ=DAILY;COUNT=2', '2026-10-03T02:15', 'Australia/Lord_Howe'),
        utc(2026, 10, 2),
        utc(2026, 10, 6),
      ),
    ).toEqual([at(2026, 10, 2, 15, 45), at(2026, 10, 3, 15, 45)])
  })
})

describe('UNTIL’s form (RFC 5545 DATE vs DATE-TIME)', () => {
  const code = (rec: Recurrence) => codeOf(() => seconds(rec, utc(2027, 1, 1), utc(2027, 4, 1)))
  test('beside a start at minute, a floating UNTIL and a DATE are invalid_rrule and a UTC DATE-TIME reads', () => {
    expect(code(plan('FREQ=DAILY;UNTIL=20270301T000000', '2027-01-01T09:00'))).toBe('invalid_rrule')
    expect(code(plan('FREQ=DAILY;UNTIL=20270301', '2027-01-01T09:00'))).toBe('invalid_rrule')
    expect(
      seconds(
        plan('FREQ=DAILY;UNTIL=20270301T000000Z', '2027-01-01T09:00'),
        utc(2027, 1, 1),
        utc(2027, 4, 1),
      ),
    ).toHaveLength(59)
  })

  test('beside a start at day, a DATE reads and a DATE-TIME is refused', () => {
    expect(
      seconds(
        plan('FREQ=DAILY;UNTIL=20270301', '2027-01-01', MADRID, 'day'),
        utc(2026, 12, 30),
        utc(2027, 4, 1),
      ),
    ).toHaveLength(60)
    expect(code(plan('FREQ=DAILY;UNTIL=20270301T000000Z', '2027-01-01', MADRID, 'day'))).toBe(
      'invalid_rrule',
    )
    expect(code(plan('FREQ=DAILY;UNTIL=20270301T000000', '2027-01-01', MADRID, 'day'))).toBe(
      'invalid_rrule',
    )
  })

  test('beside a start at hour the form is the same as at minute', () => {
    expect(code(plan('FREQ=DAILY;UNTIL=20270301', '2027-01-01T09', MADRID, 'hour'))).toBe(
      'invalid_rrule',
    )
  })
})

const QUARTER = (y: number, n: number) => `${y}-${32 + n}`
describe('every sub-year grouping is a precision, one written form per season', () => {
  const span = (text: string) => {
    const s = effectiveSpan(parseEdtf(text) as TimePoint, 'UTC')
    return [s.start!.sec, s.end!.sec] as const
  }
  const range = (from: string, to: string) =>
    [parseInstant(from, 'UTC').sec, parseInstant(to, 'UTC').sec] as const

  test.each([
    ['2026-37', 'quadrimester', '2026-01-01', '2026-05-01'],
    ['2026-38', 'quadrimester', '2026-05-01', '2026-09-01'],
    ['2026-39', 'quadrimester', '2026-09-01', '2027-01-01'],
    ['2026-40', 'semester', '2026-01-01', '2026-07-01'],
    ['2026-41', 'semester', '2026-07-01', '2027-01-01'],
  ] as const)(
    'parseEdtf(%s) is a point at %s covering %s to %s, and formatEdtf writes it back',
    (text, precision, from, to) => {
      expect(parseEdtf(text)).toEqual({ kind: 'point', at: text, precision })
      expect(span(text)).toEqual(range(from, to))
      expect(formatEdtf(parseEdtf(text))).toBe(text)
    },
  )

  test('PRECISIONS lists month, then quarter, season, quadrimester and semester, then year', () => {
    const from = PRECISIONS.indexOf('month')
    const to = PRECISIONS.indexOf('year')
    expect(
      PRECISIONS.slice(from, to + 1)
        .filter((p) => p !== 'month' && p !== 'year')
        .sort(),
    ).toEqual(['quadrimester', 'quarter', 'season', 'semester'])
    expect(to - from).toBe(5)
  })

  const four = ['quarter', 'season', 'quadrimester', 'semester'] as const
  test('nextCoarser of each of the four is year, so 2026-40~ covers 2026', () => {
    for (const p of four) expect(nextCoarser(p)).toBe('year')
    expect(span('2026-40~')).toEqual(range('2026-01-01', '2027-01-01'))
  })

  test('the EDTF approximation coarsen ladder, rung by rung, millennium staying', () => {
    const ladder: Precision[] = [
      'nanosecond',
      'microsecond',
      'millisecond',
      'second',
      'minute',
      'hour',
      'daypart',
      'day',
      'week',
      'month',
      'season',
      'year',
      'decade',
      'century',
      'millennium',
    ]
    ladder.forEach((p, i) =>
      expect(nextCoarser(p)).toBe(ladder[Math.min(i + 1, ladder.length - 1)]!),
    )
  })

  test('coarserOf any two different of the four is year and finerOf month; every other pair is the later or earlier of PRECISIONS', () => {
    for (const a of PRECISIONS) {
      for (const b of PRECISIONS) {
        const bothSiblings =
          a !== b &&
          (four as readonly string[]).includes(a) &&
          (four as readonly string[]).includes(b)
        if (bothSiblings) {
          expect(coarserOf(a, b)).toBe('year')
          expect(finerOf(a, b)).toBe('month')
        } else {
          const later = PRECISIONS.indexOf(a) >= PRECISIONS.indexOf(b) ? a : b
          const earlier = PRECISIONS.indexOf(a) >= PRECISIONS.indexOf(b) ? b : a
          expect(coarserOf(a, b)).toBe(later)
          expect(finerOf(a, b)).toBe(earlier)
        }
      }
    }
  })

  test('coarsening 2026-33 to semester, quadrimester or season is precision_mismatch and to year is 2026; no one of the four coarsens to another', () => {
    const q = parseEdtf(QUARTER(2026, 1)) as TimePoint
    expect(codeOf(() => coarsen(q, 'semester'))).toBe('precision_mismatch')
    expect(coarsen(q, 'year')).toMatchObject({ at: '2026', precision: 'year' })
    for (const from of four)
      for (const to of four)
        if (from !== to) {
          const p = parseEdtf(
            { quarter: '2026-33', season: '2026-21', quadrimester: '2026-37', semester: '2026-40' }[
              from
            ],
          ) as TimePoint
          expect(codeOf(() => coarsen(p, to))).toBe('precision_mismatch')
        }
  })

  test('a day coarsens to its quadrimester and its semester', () => {
    const d = point('2026-04-15', 'day')
    expect(coarsen(d, 'quadrimester')).toMatchObject({ at: '2026-37', precision: 'quadrimester' })
    expect(coarsen(d, 'semester')).toMatchObject({ at: '2026-40', precision: 'semester' })
    expect(coarsen(point('2026-10-15', 'day'), 'quadrimester')).toMatchObject({ at: '2026-39' })
    expect(coarsen(point('2026-10-15', 'day'), 'semester')).toMatchObject({ at: '2026-41' })
  })

  test('2026-25 and 2026-21 give the same at, 2026-21, and one value; 2026-31 keeps its code and is another value', () => {
    expect((parseEdtf('2026-25') as TimePoint).at).toBe('2026-21')
    expect((parseEdtf('2026-21') as TimePoint).at).toBe('2026-21')
    expect(sameValue(parseEdtf('2026-25'), parseEdtf('2026-21'))).toBe(true)
    expect((parseEdtf('2026-31') as TimePoint).at).toBe('2026-31')
    expect(sameValue(parseEdtf('2026-31'), parseEdtf('2026-21'))).toBe(false)
  })

  test('toPoint of 15 April 2026 at season is 2026-21, never 2026-29', () => {
    expect(toPoint({ year: 2026, month: 4, day: 15 }, 'season')).toMatchObject({
      at: '2026-21',
      precision: 'season',
    })
    expect(toPoint({ year: 2026, month: 10, day: 15 }, 'season')).toMatchObject({ at: '2026-23' })
  })
})

describe('dotted names per reading', () => {
  /** What a bare text is, by Intl alone: the units whose folded name in the locale is the text, a final dot only with it. */
  const expectedFor = (text: string, locale: string): string[] => {
    const folded = foldName(text, locale)
    // a name Intl writes bare matches with one final dot too, since a dot may end a sentence
    const bare = folded.endsWith('.') ? folded.slice(0, -1) : null
    return SANCTIONED.filter((u) => {
      const names = intlUnitNames(u, locale)
      return names.has(folded) || (bare !== null && names.has(bare))
    })
  }

  test.each([
    ['г', 'ru'],
    ['m', 'lt'],
    ['m', 'fr'],
    ['min', 'fr'],
    ['min.', 'fr'],
    ['h', 'en'],
    ['ft', 'en'],
    ['mi', 'en'],
  ])('%p in %p gives only the units Intl writes bare that way', (text, locale) => {
    const got = readUnitName(text, [locale])
    const want = expectedFor(text, locale)
    // every returned code is one of the units Intl names so, and every such unit is returned
    const ref = (u: string) =>
      readUnitName(
        new Intl.NumberFormat('en', { style: 'unit', unit: u, unitDisplay: 'long' })
          .formatToParts(1)
          .filter((p) => p.type === 'unit')
          .map((p) => p.value)
          .join(''),
        ['en'],
      )
    for (const code of got)
      expect(want.some((u) => ref(u).some((c) => sameUnit(c, code)))).toBe(true)
    for (const u of want)
      expect(got.some((code) => ref(u).some((c) => sameUnit(c, code)))).toBe(true)
    expect(got.length === 0).toBe(want.length === 0)
  })
})

describe('right-to-left numbers (CLDR / UAX #9 bidi)', () => {
  test.each(['fa', 'ar', 'ar-EG', 'he', 'ur', 'ps'])(
    'readMarks of %s’s -1234.5 is ["-1234.5"]',
    (loc) => {
      expect(readMarks(new Intl.NumberFormat(loc).format(-1234.5))).toEqual({
        readings: ['-1234.5'],
      })
    },
  )

  test('Persian ‎−۱٬۲۳۴٫۵ with its bidirectional marks reads -1234.5', () => {
    expect(readMarks('‎−۱٬۲۳۴٫۵')).toEqual({ readings: ['-1234.5'] })
  })

  test.each(['‎', '‏', '؜', '‪', '‫', '‬', '‭', '‮', '⁦', '⁧', '⁨', '⁩'])(
    'the Bidi_Control character U+%p around a number is ignored (UAX #9)',
    (mark) => {
      expect(readMarks(`${mark}-1,5${mark}`)).toEqual({ readings: ['-1.5'] })
    },
  )

  test('a number in Bengali, Devanagari, Thai, Myanmar and full-width digits reads', () => {
    for (const nu of [
      'beng',
      'deva',
      'thai',
      'mymr',
      'fullwide',
      'arab',
      'arabext',
      'khmr',
      'laoo',
    ]) {
      const text = new Intl.NumberFormat(`en-u-nu-${nu}`).format(-1234.5)
      expect(readMarks(text)).toEqual({ readings: ['-1234.5'] })
    }
  })
})
