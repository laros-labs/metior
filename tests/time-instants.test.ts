import { describe, expect, test } from 'bun:test'
import {
  addDays,
  coarserOf,
  compareDays,
  finerOf,
  formatInstant,
  fromEpochMs,
  isDate,
  isZone,
  parseZone,
  nextCoarser,
  parseInstant,
  PRECISIONS,
  toCivil,
  toEpochMs,
  toPoint,
  weekdayOf,
  type CivilDate,
  type Precision,
} from '@laros/metior/time'
import { codeOf, point, utc } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'

describe('parseInstant: ISO 8601 with Z, z or an offset', () => {
  test.each([
    ['2026-11-24T10:00Z', utc(2026, 11, 24, 10)],
    ['2026-11-24T10:00z', utc(2026, 11, 24, 10)],
    ['2026-11-24T10:00+01:00', utc(2026, 11, 24, 9)],
    ['2026-11-24T10:00:00-05:30', utc(2026, 11, 24, 15, 30)],
    ['2026-11-24T10:00+14:00', utc(2026, 11, 23, 20)],
    ['2026-11-24T10:00-12:00', utc(2026, 11, 24, 22)],
    ['2026-11-24T10:00:30Z', utc(2026, 11, 24, 10, 0, 30)],
    ['2026-11-24T10:00:00.5Z', utc(2026, 11, 24, 10, 0, 0, 500_000_000)],
    ['2026-11-24T10:00:00.123456789Z', utc(2026, 11, 24, 10, 0, 0, 123_456_789)],
    ['2026-11-03T09:30:00+02:00', utc(2026, 11, 3, 7, 30)],
    ['2024-02-29T23:59:59Z', utc(2024, 2, 29, 23, 59, 59)],
  ])('%s reads the instant', (text, expected) => {
    expect(parseInstant(text)).toEqual(expected)
  })

  test('an instant at 09:30+02:00 is earlier than 08:00Z in ISO 8601 instant order', () => {
    const a = parseInstant('2026-11-03T09:30:00+02:00')
    const b = parseInstant('2026-11-03T08:00:00Z')
    expect(a.sec < b.sec).toBe(true)
  })

  test.each([
    '2026-11-24T24:00Z',
    '2026-11-24T24:00:00+01:00',
    '2026-11-24T23:59:60Z',
    '2026-11-24T10:00:00.1234567890Z',
    '2026-11-24T10:00+14:01',
    '2026-11-24T10:00-14:01',
    '2026-11-24T10:00+15:00',
    '2026-13-01T10:00+01:00',
    '2026-00-10T10:00Z',
    '2026-11-24T10:60Z',
    '',
    'abc',
    'tomorrow',
  ])('%j is invalid_instant', (text) => {
    expect(codeOf(() => parseInstant(text, MADRID))).toBe('invalid_instant')
  })

  test.each(['2026-02-31T10:00Z', '2025-02-29T10:00Z', '1900-02-29T10:00Z', '2026-04-31T10:00Z'])(
    '%s, a day that does not exist, is invalid_calendar_date',
    (text) => {
      expect(codeOf(() => parseInstant(text))).toBe('invalid_calendar_date')
    },
  )

  test('a leap day exists only in a leap year, in any era', () => {
    expect(() => parseInstant('2000-02-29T10:00Z')).not.toThrow()
    expect(() => parseInstant('2024-02-29T10:00Z')).not.toThrow()
    expect(codeOf(() => parseInstant('2100-02-29T10:00Z'))).toBe('invalid_calendar_date')
  })

  test('a year past Temporal range is year_out_of_range', () => {
    expect(codeOf(() => parseInstant('+300000-01-01T00:00Z'))).toBe('year_out_of_range')
  })

  test('a date alone reads at the start of that day on the zone wall clock', () => {
    expect(parseInstant('2026-11-20', MADRID)).toEqual(utc(2026, 11, 19, 23))
    expect(parseInstant('2026-07-01', MADRID)).toEqual(utc(2026, 6, 30, 22))
    expect(parseInstant('2026-11', MADRID)).toEqual(utc(2026, 10, 31, 23))
    expect(parseInstant('2026', 'Asia/Tokyo')).toEqual(utc(2025, 12, 31, 15))
  })

  test('a time with no offset reads on the zone wall clock', () => {
    expect(parseInstant('2026-11-24T10:00', MADRID)).toEqual(utc(2026, 11, 24, 9))
    expect(parseInstant('2026-11-24T10:00:30', 'Asia/Kolkata')).toEqual(
      utc(2026, 11, 24, 4, 30, 30),
    )
  })

  test('a date or a time with no offset and no zone is missing_zone', () => {
    expect(codeOf(() => parseInstant('2026-11-20'))).toBe('missing_zone')
    expect(codeOf(() => parseInstant('2026-11-24T10:00'))).toBe('missing_zone')
  })

  test('2026-03-29T02:30 in Madrid, which does not occur, reads 03:30+02:00', () => {
    expect(parseInstant('2026-03-29T02:30', MADRID)).toEqual(utc(2026, 3, 29, 1, 30))
  })

  test('2026-10-25T02:30 in Madrid, which occurs twice, reads the first one, +02:00', () => {
    expect(parseInstant('2026-10-25T02:30', MADRID)).toEqual(utc(2026, 10, 25, 0, 30))
  })

  test('a wall clock in a midnight clock change (America/Santiago) reads with the offset before the gap', () => {
    // 2026-09-06 00:00 does not occur: clocks go from 00:00 -04:00 to 01:00 -03:00
    expect(parseInstant('2026-09-06T00:30', 'America/Santiago')).toEqual(utc(2026, 9, 6, 4, 30))
    expect(parseInstant('2026-09-06', 'America/Santiago')).toEqual(utc(2026, 9, 6, 4))
  })

  test('a wall clock in a half-hour clock change (Australia/Lord_Howe)', () => {
    // 2026-10-04 02:00 to 02:30 does not occur (+10:30 to +11:00 at 02:00)
    expect(parseInstant('2026-10-04T02:10', 'Australia/Lord_Howe')).toEqual(
      utc(2026, 10, 3, 15, 40),
    )
    // 2026-04-05 01:45 occurs twice (+11:00 then +10:30): the first
    expect(parseInstant('2026-04-05T01:45', 'Australia/Lord_Howe')).toEqual(utc(2026, 4, 4, 14, 45))
  })

  test('a zone that is not a zone is invalid_zone, __proto__ included', () => {
    expect(codeOf(() => parseInstant('2026-11-20', 'Mars/Phobos'))).toBe('invalid_zone')
    expect(codeOf(() => parseInstant('2026-11-20', '__proto__'))).toBe('invalid_zone')
    expect(codeOf(() => parseInstant('2026-11-20', '+14:01'))).toBe('invalid_zone')
  })

  test('hostile text is refused with a code, fast', () => {
    for (const text of ['9'.repeat(10_000), '2026-'.repeat(5000), 'Y-', 'T'.repeat(10_000)]) {
      const t0 = performance.now()
      expect(codeOf(() => parseInstant(text, MADRID))).toBeTruthy()
      expect(performance.now() - t0).toBeLessThan(500)
    }
  })

  test('the error message holds none of the input text', () => {
    const text = '2026-hostile-input-marker'
    try {
      parseInstant(text)
    } catch (e) {
      expect((e as Error).message).not.toContain('hostile-input-marker')
    }
  })
})

describe('formatInstant', () => {
  const i = parseInstant('2026-11-24T10:00+01:00')

  test('writes 2026-11-24T10:00+01:00, omitting seconds when zero', () => {
    expect(formatInstant(i, MADRID)).toBe('2026-11-24T10:00+01:00')
  })

  test('a precision coarser than second writes hours and minutes too', () => {
    for (const p of ['minute', 'hour', 'day', 'month', 'year'] as const) {
      expect(formatInstant(i, MADRID, p)).toBe('2026-11-24T10:00+01:00')
    }
  })

  test('seconds appear when not zero, and always at second', () => {
    const s = parseInstant('2026-11-24T10:00:05+01:00')
    expect(formatInstant(s, MADRID)).toBe('2026-11-24T10:00:05+01:00')
    expect(formatInstant(i, MADRID, 'second')).toBe('2026-11-24T10:00:00+01:00')
  })

  test('finer than second writes 3, 6 or 9 fraction digits', () => {
    const f = parseInstant('2026-11-24T10:00:00.042819100+01:00')
    expect(formatInstant(f, MADRID, 'millisecond')).toBe('2026-11-24T10:00:00.042+01:00')
    expect(formatInstant(f, MADRID, 'microsecond')).toBe('2026-11-24T10:00:00.042819+01:00')
    expect(formatInstant(f, MADRID, 'nanosecond')).toBe('2026-11-24T10:00:00.042819100+01:00')
    expect(formatInstant(i, MADRID, 'millisecond')).toBe('2026-11-24T10:00:00.000+01:00')
    expect(formatInstant(i, MADRID, 'nanosecond')).toBe('2026-11-24T10:00:00.000000000+01:00')
  })

  test('writes the zone offset at that instant: summer, half-hour and fixed offsets', () => {
    const summer = parseInstant('2026-07-01T10:00Z')
    expect(formatInstant(summer, MADRID)).toBe('2026-07-01T12:00+02:00')
    expect(formatInstant(summer, 'Asia/Kolkata')).toBe('2026-07-01T15:30+05:30')
    expect(formatInstant(summer, '-03:30')).toBe('2026-07-01T06:30-03:30')
    expect(formatInstant(utc(2026, 1, 1, 0), 'Australia/Lord_Howe')).toBe('2026-01-01T11:00+11:00')
    expect(formatInstant(utc(2026, 7, 1, 0), 'Australia/Lord_Howe')).toBe('2026-07-01T10:30+10:30')
  })

  test('a bad zone is invalid_zone', () => {
    expect(codeOf(() => formatInstant(i, 'Nowhere/Land'))).toBe('invalid_zone')
    expect(codeOf(() => formatInstant(i, '__proto__'))).toBe('invalid_zone')
  })

  test('an instant outside Temporal range is year_out_of_range', () => {
    expect(codeOf(() => formatInstant({ sec: 10n ** 16n, ns: 0 }, MADRID))).toBe(
      'year_out_of_range',
    )
  })

  test('parse then format returns the written text', () => {
    for (const text of [
      '2026-03-29T03:30+02:00',
      '2026-10-25T02:30+02:00',
      '2026-10-25T02:30+01:00',
    ]) {
      expect(formatInstant(parseInstant(text), MADRID)).toBe(text)
    }
  })
})

describe('toEpochMs and fromEpochMs', () => {
  test('whole milliseconds round trip, negative ones included', () => {
    expect(fromEpochMs(0)).toEqual({ sec: 0n, ns: 0 })
    expect(fromEpochMs(1500)).toEqual({ sec: 1n, ns: 500_000_000 })
    expect(fromEpochMs(-1)).toEqual({ sec: -1n, ns: 999_000_000 })
    expect(toEpochMs(fromEpochMs(-1))).toBe(-1)
    expect(toEpochMs(fromEpochMs(1_700_000_000_123))).toBe(1_700_000_000_123)
  })

  test('toEpochMs floors to the millisecond', () => {
    expect(toEpochMs({ sec: 0n, ns: 999_999 })).toBe(0)
    expect(toEpochMs({ sec: 1n, ns: 500_000_000 })).toBe(1500)
    expect(toEpochMs({ sec: -1n, ns: 1 })).toBe(-1000)
  })

  test('a number that is not a whole, finite millisecond is invalid_instant', () => {
    for (const n of [Number.NaN, Infinity, -Infinity, 1.5]) {
      expect(codeOf(() => fromEpochMs(n))).toBe('invalid_instant')
    }
  })

  test('toEpochMs of an instant of year Y-66000000 is year_out_of_range', () => {
    // 66,000,000 years of 365.2425 days
    const sec = -66_000_000n * 31_556_952n
    expect(codeOf(() => toEpochMs({ sec, ns: 0 }))).toBe('year_out_of_range')
  })
})

describe('toCivil', () => {
  test('gives the wall clock and the offset in minutes', () => {
    expect(toCivil(utc(2026, 11, 24, 9), MADRID)).toEqual({
      year: 2026,
      month: 11,
      day: 24,
      hour: 10,
      minute: 0,
      second: 0,
      ns: 0,
      offsetMinutes: 60,
    })
  })

  test('the offset on each side of the Madrid spring change of 2026', () => {
    expect(toCivil(utc(2026, 3, 29, 0, 59, 59), MADRID).offsetMinutes).toBe(60)
    expect(toCivil(utc(2026, 3, 29, 1), MADRID)).toMatchObject({ hour: 3, offsetMinutes: 120 })
  })

  test('the offset on each side of the Madrid autumn change of 2026', () => {
    expect(toCivil(utc(2026, 10, 25, 0, 59, 59), MADRID)).toMatchObject({
      hour: 2,
      offsetMinutes: 120,
    })
    expect(toCivil(utc(2026, 10, 25, 1), MADRID)).toMatchObject({ hour: 2, offsetMinutes: 60 })
  })

  test('the offsets on each side of a midnight change and a half-hour change', () => {
    expect(toCivil(utc(2026, 9, 6, 3, 59), 'America/Santiago').offsetMinutes).toBe(-240)
    expect(toCivil(utc(2026, 9, 6, 4), 'America/Santiago')).toMatchObject({
      hour: 1,
      offsetMinutes: -180,
    })
    expect(toCivil(utc(2026, 10, 3, 15, 29), 'Australia/Lord_Howe').offsetMinutes).toBe(630)
    expect(toCivil(utc(2026, 10, 3, 15, 30), 'Australia/Lord_Howe')).toMatchObject({
      hour: 2,
      minute: 30,
      offsetMinutes: 660,
    })
  })

  test('a zone with no clock change keeps one offset all year', () => {
    expect(toCivil(utc(2026, 1, 1), 'Asia/Tokyo').offsetMinutes).toBe(540)
    expect(toCivil(utc(2026, 7, 1), 'Asia/Tokyo').offsetMinutes).toBe(540)
    expect(toCivil(utc(2026, 7, 1), '+05:30')).toMatchObject({
      hour: 5,
      minute: 30,
      offsetMinutes: 330,
    })
  })

  test('a bad zone is invalid_zone and an instant out of range year_out_of_range', () => {
    expect(codeOf(() => toCivil(utc(2026, 1, 1), 'Nowhere/Land'))).toBe('invalid_zone')
    expect(codeOf(() => toCivil({ sec: 10n ** 16n, ns: 0 }, MADRID))).toBe('year_out_of_range')
  })

  test('the wall clock before year 1 counts year 0 as 1 BCE', () => {
    expect(toCivil(utc(0, 2, 29, 12), '+00:00')).toMatchObject({
      year: 0,
      month: 2,
      day: 29,
      hour: 12,
    })
    expect(toCivil(utc(-1, 12, 31, 23, 59, 59), '+00:00')).toMatchObject({
      year: -1,
      month: 12,
      day: 31,
    })
  })
})

describe('toPoint', () => {
  test('the spec example: an instant at day in Madrid', () => {
    expect(toPoint(parseInstant('2026-11-24T10:00:00+01:00'), 'day', MADRID)).toEqual({
      kind: 'point',
      at: '2026-11-24',
      precision: 'day',
      zone: MADRID,
    })
  })

  test('the spec example: the skipped hour 02 is the hour 2026-03-29T03', () => {
    expect(toPoint({ year: 2026, month: 3, day: 29, hour: 2 }, 'hour', MADRID)).toEqual({
      kind: 'point',
      at: '2026-03-29T03',
      precision: 'hour',
      zone: MADRID,
    })
  })

  test('an instant at every precision, on the zone wall clock (2026-03-14 09:30:15.0428191 Madrid, a Saturday)', () => {
    const i = parseInstant('2026-03-14T09:30:15.042819100+01:00')
    const want: [Precision, string][] = [
      ['nanosecond', '2026-03-14T09:30:15.042819100'],
      ['microsecond', '2026-03-14T09:30:15.042819'],
      ['millisecond', '2026-03-14T09:30:15.042'],
      ['second', '2026-03-14T09:30:15'],
      ['minute', '2026-03-14T09:30'],
      ['hour', '2026-03-14T09'],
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
    for (const [precision, at] of want) {
      expect(toPoint(i, precision, MADRID)).toMatchObject({
        kind: 'point',
        at,
        precision,
        zone: MADRID,
      })
    }
    expect(toPoint(i, 'daypart', MADRID)).toEqual({
      kind: 'point',
      at: '2026-03-14',
      precision: 'daypart',
      daypart: 'morning',
      zone: MADRID,
    })
  })

  test('every instant from 00:00 to 04:00 on 29 March 2026 in Madrid gives the RFC 5545 hour', () => {
    // 00:00 +01:00 is 23:00Z the day before; at 01:00Z the clock jumps from 02:00 to 03:00 (+02:00)
    const start = utc(2026, 3, 28, 23).sec
    for (let t = 0; t < 5 * 60; t++) {
      const wallHour = t < 120 ? Math.floor(t / 60) : 3 + Math.floor((t - 120) / 60)
      const i = { sec: start + BigInt(t) * 60n, ns: 0 }
      expect(toPoint(i, 'hour', MADRID).at).toBe(`2026-03-29T${String(wallHour).padStart(2, '0')}`)
    }
  })

  test('every instant from 00:00 to 04:00 on 25 October 2026 in Madrid gives the RFC 5545 hour', () => {
    // 00:00 +02:00 is 22:00Z the day before; at 01:00Z the clock goes from 03:00 back to 02:00 (+01:00)
    const start = utc(2026, 10, 24, 22).sec
    for (let t = 0; t < 5 * 60; t++) {
      const wallHour = t < 180 ? Math.floor(t / 60) : 2 + Math.floor((t - 180) / 60)
      const i = { sec: start + BigInt(t) * 60n, ns: 0 }
      expect(toPoint(i, 'hour', MADRID).at).toBe(`2026-10-25T${String(wallHour).padStart(2, '0')}`)
    }
  })

  test('a bad zone is invalid_zone; an instant with no zone is missing_zone; a day that does not exist is invalid_calendar_date', () => {
    const i = utc(2026, 1, 1)
    expect(codeOf(() => toPoint(i, 'day', 'Nowhere/Land'))).toBe('invalid_zone')
    expect(codeOf(() => toPoint(i, 'day'))).toBe('missing_zone')
    expect(codeOf(() => toPoint({ year: 2026, month: 1, day: 1, hour: 9 }, 'hour'))).toBe(
      'missing_zone',
    )
    expect(codeOf(() => toPoint({ year: 2026, month: 2, day: 31 }, 'day', MADRID))).toBe(
      'invalid_calendar_date',
    )
    expect(codeOf(() => toPoint({ year: 1900, month: 2, day: 29 }, 'day', MADRID))).toBe(
      'invalid_calendar_date',
    )
  })

  test('a wall clock at a Santiago midnight change and a Lord_Howe half-hour change follows the RFC 5545 rule', () => {
    expect(toPoint({ year: 2026, month: 9, day: 6, hour: 0 }, 'hour', 'America/Santiago').at).toBe(
      '2026-09-06T01',
    )
    expect(
      toPoint(
        { year: 2026, month: 10, day: 4, hour: 2, minute: 10 },
        'minute',
        'Australia/Lord_Howe',
      ).at,
    ).toBe('2026-10-04T02:40')
  })

  test('a year past Temporal range at day is held; finer than day is precision_mismatch; past 290 billion years year_out_of_range', () => {
    expect(
      codeOf(() => toPoint({ year: -66_000_000, month: 1, day: 1, hour: 9 }, 'hour', MADRID)),
    ).toBe('precision_mismatch')
    expect(codeOf(() => toPoint({ year: 300_000_000_000, month: 1, day: 1 }, 'year', MADRID))).toBe(
      'year_out_of_range',
    )
    expect(codeOf(() => toPoint({ year: -300_000_000_000, month: 1, day: 1 }, 'day', MADRID))).toBe(
      'year_out_of_range',
    )
  })

  test('a far BCE year at year precision is written in EDTF Y form', () => {
    expect(toPoint({ year: -66_000_000, month: 1, day: 1 }, 'year', MADRID)).toMatchObject({
      at: 'Y-66000000',
      precision: 'year',
    })
  })
})

describe('civil days', () => {
  test('weekdayOf: 24 November 2026 is 2 and 29 November is 7 (Monday is 1)', () => {
    expect(weekdayOf({ year: 2026, month: 11, day: 24 })).toBe(2)
    expect(weekdayOf({ year: 2026, month: 11, day: 29 })).toBe(7)
    expect(weekdayOf({ year: 2026, month: 11, day: 30 })).toBe(1)
  })

  test('weekdayOf agrees with the host calendar across BCE, year 0 and leap days', () => {
    const years = [
      -401, -400, -101, -100, -5, -4, -3, -1, 0, 1, 4, 99, 100, 1582, 1900, 2000, 2024, 2100,
    ]
    let checked = 0
    for (const year of years) {
      for (const [month, day] of [
        [1, 1],
        [2, 28],
        [3, 1],
        [2, 29],
        [12, 31],
      ] as const) {
        const d = { year, month, day }
        if (!isDate(d)) continue
        const host = new Date(0)
        host.setUTCFullYear(year, month - 1, day)
        const expected = host.getUTCDay() === 0 ? 7 : host.getUTCDay()
        expect(weekdayOf(d)).toBe(expected as 1 | 2 | 3 | 4 | 5 | 6 | 7)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(70)
  })

  test('29 February of a BCE leap year has a weekday and the next day follows it', () => {
    const leap = { year: -4, month: 2, day: 29 }
    const next = { year: -4, month: 3, day: 1 }
    expect(isDate(leap)).toBe(true)
    const w = weekdayOf(leap)
    expect(weekdayOf(next)).toBe(w === 7 ? 1 : ((w + 1) as 2 | 3 | 4 | 5 | 6 | 7))
    const host = new Date(0)
    host.setUTCFullYear(-4, 1, 29)
    expect(Number(w)).toBe(host.getUTCDay() === 0 ? 7 : host.getUTCDay())
  })

  test('isDate: a leap day exists only in a leap year, in any era; year 0 is 1 BCE and a leap year', () => {
    for (const year of [0, 4, 2000, 2024, -4, -400, 400, 1600]) {
      expect(isDate({ year, month: 2, day: 29 })).toBe(true)
    }
    for (const year of [1900, 2100, 2025, -100, -1, -3, 100, 1]) {
      expect(isDate({ year, month: 2, day: 29 })).toBe(false)
    }
    expect(isDate({ year: 2026, month: 2, day: 28 })).toBe(true)
    expect(isDate({ year: 2026, month: 4, day: 31 })).toBe(false)
    expect(isDate({ year: 2026, month: 13, day: 1 })).toBe(false)
    expect(isDate({ year: 2026, month: 0, day: 1 })).toBe(false)
    expect(isDate({ year: 2026, month: 1, day: 0 })).toBe(false)
  })

  test('addDays crosses months, years, year 0 and leap days', () => {
    expect(addDays({ year: 2026, month: 2, day: 28 }, 1)).toEqual({ year: 2026, month: 3, day: 1 })
    expect(addDays({ year: 2024, month: 2, day: 28 }, 1)).toEqual({ year: 2024, month: 2, day: 29 })
    expect(addDays({ year: 1900, month: 2, day: 28 }, 1)).toEqual({ year: 1900, month: 3, day: 1 })
    expect(addDays({ year: 2026, month: 12, day: 31 }, 1)).toEqual({ year: 2027, month: 1, day: 1 })
    expect(addDays({ year: 1, month: 1, day: 1 }, -1)).toEqual({ year: 0, month: 12, day: 31 })
    expect(addDays({ year: 0, month: 2, day: 28 }, 1)).toEqual({ year: 0, month: 2, day: 29 })
    expect(addDays({ year: 0, month: 1, day: 1 }, -1)).toEqual({ year: -1, month: 12, day: 31 })
    expect(addDays({ year: 2026, month: 11, day: 24 }, 0)).toEqual({
      year: 2026,
      month: 11,
      day: 24,
    })
  })

  test('addDays by 146,097 days (400 years) lands on the same day and month, four centuries on', () => {
    expect(addDays({ year: 2000, month: 2, day: 29 }, 146_097)).toEqual({
      year: 2400,
      month: 2,
      day: 29,
    })
    expect(addDays({ year: 2026, month: 11, day: 24 }, -146_097)).toEqual({
      year: 1626,
      month: 11,
      day: 24,
    })
  })

  test('addDays agrees with the host calendar over a long walk', () => {
    const host = new Date(0)
    host.setUTCFullYear(-3, 11, 20)
    let d: CivilDate = { year: -3, month: 12, day: 20 }
    for (let n = 0; n < 1500; n++) {
      expect(d).toEqual({
        year: host.getUTCFullYear(),
        month: host.getUTCMonth() + 1,
        day: host.getUTCDate(),
      })
      d = addDays(d, 1)
      host.setUTCDate(host.getUTCDate() + 1)
    }
  })

  test('compareDays orders by year, month, day, BCE first', () => {
    expect(compareDays({ year: 2026, month: 1, day: 1 }, { year: 2026, month: 1, day: 2 })).toBe(-1)
    expect(compareDays({ year: 2026, month: 2, day: 1 }, { year: 2026, month: 1, day: 31 })).toBe(1)
    expect(compareDays({ year: 0, month: 1, day: 1 }, { year: 0, month: 1, day: 1 })).toBe(0)
    expect(compareDays({ year: -1, month: 12, day: 31 }, { year: 0, month: 1, day: 1 })).toBe(-1)
    expect(compareDays({ year: 1, month: 1, day: 1 }, { year: 0, month: 12, day: 31 })).toBe(1)
  })
})

describe('precisions and zones', () => {
  test('PRECISIONS lists the precisions finest first', () => {
    expect([...PRECISIONS]).toEqual([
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
      'quarter',
      'season',
      'quadrimester',
      'semester',
      'year',
      'decade',
      'century',
      'millennium',
    ])
  })

  test('coarserOf and finerOf: quarter and season give year and month', () => {
    expect(coarserOf('quarter', 'season')).toBe('year')
    expect(coarserOf('season', 'quarter')).toBe('year')
    expect(finerOf('quarter', 'season')).toBe('month')
    expect(finerOf('season', 'quarter')).toBe('month')
    expect(coarserOf('hour', 'day')).toBe('day')
    expect(finerOf('hour', 'day')).toBe('hour')
    expect(coarserOf('nanosecond', 'millennium')).toBe('millennium')
    expect(finerOf('nanosecond', 'millennium')).toBe('nanosecond')
    expect(coarserOf('week', 'week')).toBe('week')
  })

  test('nextCoarser follows the around ladder; millennium stays', () => {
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
    for (let n = 0; n < ladder.length - 1; n++) {
      expect(nextCoarser(ladder[n] as Precision)).toBe(ladder[n + 1] as Precision)
    }
    expect(nextCoarser('millennium')).toBe('millennium')
  })

  test('a quarter and a season both widen to their year', () => {
    expect(nextCoarser('quarter')).toBe('year')
    expect(nextCoarser('season')).toBe('year')
  })

  test('isZone: an IANA name the host knows, an alias, a fixed offset up to +-14:00', () => {
    for (const z of [
      'Europe/Madrid',
      'America/Santiago',
      'Australia/Lord_Howe',
      'Asia/Tokyo',
      'US/Eastern',
      'UTC',
      '+02:00',
      '-05:30',
      '+14:00',
      '-14:00',
      '+00:00',
    ]) {
      expect(isZone(z)).toBe(true)
    }
    for (const z of [
      '',
      'Nowhere/Land',
      '__proto__',
      'constructor',
      '+14:01',
      '+15:00',
      '2:00',
      '+2',
      '+02:60',
      'Europe/Madrid ',
      'europe',
    ]) {
      expect(isZone(z)).toBe(false)
    }
  })
})

describe('parseZone: the zone in Temporal casing, or null', () => {
  test('any case gives the casing Temporal writes; an alias keeps its own name', () => {
    expect(parseZone('europe/madrid')).toBe('Europe/Madrid')
    expect(parseZone('EUROPE/MADRID')).toBe('Europe/Madrid')
    expect(parseZone('us/eastern')).toBe('US/Eastern')
    expect(parseZone('US/Eastern')).toBe('US/Eastern')
    expect(parseZone('America/New_York')).toBe('America/New_York')
    expect(parseZone('australia/lord_howe')).toBe('Australia/Lord_Howe')
    expect(parseZone('america/santiago')).toBe('America/Santiago')
  })

  test('a fixed offset up to +-14:00 is itself', () => {
    for (const z of ['+02:00', '-05:30', '+14:00', '-14:00', '+00:00']) expect(parseZone(z)).toBe(z)
  })

  test('+14:01, __proto__, the empty text and a name that is no zone give null', () => {
    for (const z of [
      '+14:01',
      '-14:01',
      '__proto__',
      'constructor',
      '',
      'Nowhere/Land',
      '+02:60',
    ]) {
      expect(parseZone(z)).toBeNull()
    }
  })

  test('isZone is true exactly when parseZone is not null', () => {
    for (const z of [
      'europe/madrid',
      'US/Eastern',
      'UTC',
      '+14:00',
      '+14:01',
      '__proto__',
      '',
      'Mars/Phobos',
      'asia/tokyo',
    ]) {
      expect(isZone(z)).toBe(parseZone(z) !== null)
    }
  })
})
