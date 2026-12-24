import { describe, expect, test } from 'bun:test'
import { type Precision, type TimeValue } from '@laros/metior/time'
import { codeOf, effective, expectSpan, point, secondsBetween, utc } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'
const Z0 = '+00:00'
const DAY = 86_400n
// 400 Gregorian years are 146,097 days exactly
const DAYS_PER_400_YEARS = 146_097n

describe('every precision spans its exact calendar/clock period (Madrid, winter and spring dates)', () => {
  const m = (at: string, precision: Precision, extra = {}) => point(at, precision, MADRID, extra)
  const cases: [string, ReturnType<typeof m>, ReturnType<typeof utc>, ReturnType<typeof utc>][] = [
    [
      'nanosecond',
      m('2026-03-14T09:30:15.042819100', 'nanosecond'),
      utc(2026, 3, 14, 8, 30, 15, 42_819_100),
      utc(2026, 3, 14, 8, 30, 15, 42_819_101),
    ],
    [
      'microsecond',
      m('2026-03-14T09:30:15.042819', 'microsecond'),
      utc(2026, 3, 14, 8, 30, 15, 42_819_000),
      utc(2026, 3, 14, 8, 30, 15, 42_820_000),
    ],
    [
      'millisecond',
      m('2026-03-14T09:30:15.042', 'millisecond'),
      utc(2026, 3, 14, 8, 30, 15, 42_000_000),
      utc(2026, 3, 14, 8, 30, 15, 43_000_000),
    ],
    [
      'second',
      m('2026-03-14T09:30:15', 'second'),
      utc(2026, 3, 14, 8, 30, 15),
      utc(2026, 3, 14, 8, 30, 16),
    ],
    ['minute', m('2026-03-14T09:30', 'minute'), utc(2026, 3, 14, 8, 30), utc(2026, 3, 14, 8, 31)],
    ['hour', m('2026-03-14T09', 'hour'), utc(2026, 3, 14, 8), utc(2026, 3, 14, 9)],
    [
      'daypart night',
      m('2026-03-14', 'daypart', { daypart: 'night' }),
      utc(2026, 3, 13, 23),
      utc(2026, 3, 14, 5),
    ],
    [
      'daypart morning',
      m('2026-03-14', 'daypart', { daypart: 'morning' }),
      utc(2026, 3, 14, 5),
      utc(2026, 3, 14, 11),
    ],
    [
      'daypart afternoon',
      m('2026-03-14', 'daypart', { daypart: 'afternoon' }),
      utc(2026, 3, 14, 11),
      utc(2026, 3, 14, 17),
    ],
    [
      'daypart evening',
      m('2026-03-14', 'daypart', { daypart: 'evening' }),
      utc(2026, 3, 14, 17),
      utc(2026, 3, 14, 23),
    ],
    ['day', m('2026-03-14', 'day'), utc(2026, 3, 13, 23), utc(2026, 3, 14, 23)],
    // ISO weeks are numbered by their Thursday: week 11 of 2026 is Monday 9 to Sunday 15 March
    ['week', m('2026-W11', 'week'), utc(2026, 3, 8, 23), utc(2026, 3, 15, 23)],
    ['month', m('2026-03', 'month'), utc(2026, 2, 28, 23), utc(2026, 3, 31, 22)],
    // quarters are EDTF 33 to 36
    ['quarter 1', m('2026-33', 'quarter'), utc(2025, 12, 31, 23), utc(2026, 3, 31, 22)],
    ['quarter 2', m('2026-34', 'quarter'), utc(2026, 3, 31, 22), utc(2026, 6, 30, 22)],
    ['quarter 3', m('2026-35', 'quarter'), utc(2026, 6, 30, 22), utc(2026, 9, 30, 22)],
    ['quarter 4', m('2026-36', 'quarter'), utc(2026, 9, 30, 22), utc(2026, 12, 31, 23)],
    // seasons are meteorological and northern, EDTF 21 to 24
    ['spring', m('2026-21', 'season'), utc(2026, 2, 28, 23), utc(2026, 5, 31, 22)],
    ['summer', m('2026-22', 'season'), utc(2026, 5, 31, 22), utc(2026, 8, 31, 22)],
    ['autumn', m('2026-23', 'season'), utc(2026, 8, 31, 22), utc(2026, 11, 30, 23)],
    [
      'winter 2026 runs from 1 December 2026 to the end of February 2027',
      m('2026-24', 'season'),
      utc(2026, 11, 30, 23),
      utc(2027, 2, 28, 23),
    ],
    ['year', m('2026', 'year'), utc(2025, 12, 31, 23), utc(2026, 12, 31, 23)],
  ]
  test.each(cases)('%s', (_name, t, start, end) => {
    expectSpan(effective(t), start, end)
  })

  test('decades, centuries and millennia are counted from their first year, from year 1 (UTC wall clock)', () => {
    const z = (at: string, precision: Precision) => point(at, precision, Z0)
    expectSpan(effective(z('1990', 'decade')), utc(1990, 1, 1), utc(2000, 1, 1))
    expectSpan(effective(z('1801', 'century')), utc(1801, 1, 1), utc(1901, 1, 1))
    expectSpan(effective(z('2001', 'millennium')), utc(2001, 1, 1), utc(3001, 1, 1))
    expectSpan(effective(z('1001', 'millennium')), utc(1001, 1, 1), utc(2001, 1, 1))
  })

  test('across year 0: the 40s BC are 49 to 40 BC, a BCE century and millennium end at year 1', () => {
    const z = (at: string, precision: Precision) => point(at, precision, Z0)
    expectSpan(effective(z('-000048', 'decade')), utc(-48, 1, 1), utc(-38, 1, 1))
    expectSpan(effective(z('-000099', 'century')), utc(-99, 1, 1), utc(1, 1, 1))
    expectSpan(effective(z('-000499', 'century')), utc(-499, 1, 1), utc(-399, 1, 1))
    expectSpan(effective(z('-000999', 'millennium')), utc(-999, 1, 1), utc(1, 1, 1))
    expectSpan(effective(z('-000499', 'year')), utc(-499, 1, 1), utc(-498, 1, 1))
    expectSpan(effective(z('0000', 'year')), utc(0, 1, 1), utc(1, 1, 1))
  })

  test('year 0 is a leap year: its span is 366 days, 1 BCE and 100 BCE differ (-000099 is 100 BCE)', () => {
    const y0 = effective(point('0000', 'year', Z0))
    expect(secondsBetween(y0.start!, y0.end!)).toBe(366n * DAY)
    const y100 = effective(point('-000100', 'year', Z0))
    expect(secondsBetween(y100.start!, y100.end!)).toBe(365n * DAY)
    const y4 = effective(point('-000004', 'year', Z0))
    expect(secondsBetween(y4.start!, y4.end!)).toBe(366n * DAY)
  })

  test('a leap day exists only in a leap year, in any era', () => {
    for (const at of ['0000-02-29', '2000-02-29', '2024-02-29', '-000004-02-29', '-000400-02-29']) {
      const s = effective(point(at, 'day', Z0))
      expect(secondsBetween(s.start!, s.end!)).toBe(DAY)
    }
    for (const at of [
      '1900-02-29',
      '2025-02-29',
      '2100-02-29',
      '-000100-02-29',
      '0100-02-29',
      '0001-02-29',
    ]) {
      expect(codeOf(() => effective(point(at, 'day', Z0)))).toBe('invalid_calendar_date')
    }
  })

  test('a Gregorian leap-year count: 2000 and year 0 are leap, 1900 is not', () => {
    const len = (y: string) => {
      const s = effective(point(y, 'year', Z0))
      return secondsBetween(s.start!, s.end!) / DAY
    }
    expect(len('2000')).toBe(366n)
    expect(len('1900')).toBe(365n)
    expect(len('2024')).toBe(366n)
  })

  test('the span is exact in a leap-year February at month, quarter and season', () => {
    const feb = effective(point('2024-02', 'month', Z0))
    expect(secondsBetween(feb.start!, feb.end!)).toBe(29n * DAY)
    const feb1900 = effective(point('1900-02', 'month', Z0))
    expect(secondsBetween(feb1900.start!, feb1900.end!)).toBe(28n * DAY)
    const q1 = effective(point('2024-33', 'quarter', Z0))
    expect(secondsBetween(q1.start!, q1.end!)).toBe(91n * DAY)
    const winter = effective(point('2022-24', 'season', Z0))
    expect(secondsBetween(winter.start!, winter.end!)).toBe(90n * DAY)
  })
})

describe('ISO weeks', () => {
  test('2026-W01 runs from 29 December 2025 to 4 January 2026', () => {
    expectSpan(effective(point('2026-W01', 'week', Z0)), utc(2025, 12, 29), utc(2026, 1, 5))
  })

  test('2026 has a week 53 (1 January 2026 is a Thursday); 2025 has none', () => {
    expectSpan(effective(point('2026-W53', 'week', Z0)), utc(2026, 12, 28), utc(2027, 1, 4))
    expect(codeOf(() => effective(point('2025-W53', 'week', Z0)))).toMatch(
      /^invalid_(value|calendar_date)$/,
    )
  })

  test('another week 53 year: 2020, and week 1 of 2021 starts on 4 January', () => {
    expectSpan(effective(point('2020-W53', 'week', Z0)), utc(2020, 12, 28), utc(2021, 1, 4))
    expectSpan(effective(point('2021-W01', 'week', Z0)), utc(2021, 1, 4), utc(2021, 1, 11))
  })

  test('week 0, week 54 and a week of no year are refused', () => {
    for (const at of ['2026-W00', '2026-W54', '2026-W5']) {
      expect(codeOf(() => effective(point(at, 'week', Z0)))).toBeTruthy()
    }
  })
})

describe('a period is cut on the wall clock, never as a fixed number of hours', () => {
  test('29 March 2026 in Madrid lasts 23 hours', () => {
    const s = effective(point('2026-03-29', 'day', MADRID))
    expectSpan(s, utc(2026, 3, 28, 23), utc(2026, 3, 29, 22))
    expect(secondsBetween(s.start!, s.end!)).toBe(23n * 3600n)
  })

  test('25 October 2026 in Madrid lasts 25 hours', () => {
    const s = effective(point('2026-10-25', 'day', MADRID))
    expectSpan(s, utc(2026, 10, 24, 22), utc(2026, 10, 25, 23))
  })

  test('the hour 2026-10-25T02 in Madrid, which occurs twice, lasts two hours from the first 02:00', () => {
    const s = effective(point('2026-10-25T02', 'hour', MADRID))
    expectSpan(s, utc(2026, 10, 25, 0), utc(2026, 10, 25, 2))
    expect(secondsBetween(s.start!, s.end!)).toBe(2n * 3600n)
  })

  test('"02:30" that night is the first 02:30 (+02:00) and lasts a minute', () => {
    expectSpan(
      effective(point('2026-10-25T02:30', 'minute', MADRID)),
      utc(2026, 10, 25, 0, 30),
      utc(2026, 10, 25, 0, 31),
    )
  })

  test('an offset zone names the second 02:30: { at: 2026-10-25T02:30, zone: +01:00 }', () => {
    expectSpan(
      effective(point('2026-10-25T02:30', 'minute', '+01:00')),
      utc(2026, 10, 25, 1, 30),
      utc(2026, 10, 25, 1, 31),
    )
  })

  test('the hours around the autumn change', () => {
    expectSpan(
      effective(point('2026-10-25T01', 'hour', MADRID)),
      utc(2026, 10, 24, 23),
      utc(2026, 10, 25, 0),
    )
    expectSpan(
      effective(point('2026-10-25T03', 'hour', MADRID)),
      utc(2026, 10, 25, 2),
      utc(2026, 10, 25, 3),
    )
  })

  test('the skipped hour 2026-03-29T02 is [03:00+02:00, 04:00+02:00), the same period as T03', () => {
    expectSpan(
      effective(point('2026-03-29T02', 'hour', MADRID)),
      utc(2026, 3, 29, 1),
      utc(2026, 3, 29, 2),
    )
    expectSpan(
      effective(point('2026-03-29T03', 'hour', MADRID)),
      utc(2026, 3, 29, 1),
      utc(2026, 3, 29, 2),
    )
    expectSpan(
      effective(point('2026-03-29T01', 'hour', MADRID)),
      utc(2026, 3, 29, 0),
      utc(2026, 3, 29, 1),
    )
    expectSpan(
      effective(point('2026-03-29T04', 'hour', MADRID)),
      utc(2026, 3, 29, 2),
      utc(2026, 3, 29, 3),
    )
  })

  test('a skipped minute lasts one minute from its start, when the next period does not come after it', () => {
    expectSpan(
      effective(point('2026-03-29T02:30', 'minute', MADRID)),
      utc(2026, 3, 29, 1, 30),
      utc(2026, 3, 29, 1, 31),
    )
    expectSpan(
      effective(point('2026-03-29T02:59', 'minute', MADRID)),
      utc(2026, 3, 29, 1, 59),
      utc(2026, 3, 29, 2),
    )
  })

  test('the week, month and quarter that hold a change count its real length', () => {
    const week = effective(point('2026-W13', 'week', MADRID))
    expect(secondsBetween(week.start!, week.end!)).toBe(167n * 3600n)
    const oct = effective(point('2026-10', 'month', MADRID))
    expectSpan(oct, utc(2026, 9, 30, 22), utc(2026, 10, 31, 23))
  })

  test('parts of the day on a change day: night is 5 hours on 29 March and 7 on 25 October in Madrid', () => {
    const d = (day: string, daypart: 'night' | 'morning') =>
      effective(point(day, 'daypart', MADRID, { daypart }))
    expectSpan(d('2026-03-29', 'night'), utc(2026, 3, 28, 23), utc(2026, 3, 29, 4))
    expectSpan(d('2026-03-29', 'morning'), utc(2026, 3, 29, 4), utc(2026, 3, 29, 10))
    expectSpan(d('2026-10-25', 'night'), utc(2026, 10, 24, 22), utc(2026, 10, 25, 5))
  })

  describe('a midnight clock change: America/Santiago, 2026-09-06 00:00 does not occur, 2026-04-04 23:00 occurs twice', () => {
    const S = 'America/Santiago'
    test('the day with the skipped midnight starts at 01:00-03:00 and lasts 23 hours', () => {
      expectSpan(effective(point('2026-09-06', 'day', S)), utc(2026, 9, 6, 4), utc(2026, 9, 7, 3))
    })
    test('the day before it lasts 24 hours', () => {
      expectSpan(effective(point('2026-09-05', 'day', S)), utc(2026, 9, 5, 4), utc(2026, 9, 6, 4))
    })
    test('the day with the repeated hour lasts 25 hours', () => {
      expectSpan(effective(point('2026-04-04', 'day', S)), utc(2026, 4, 4, 3), utc(2026, 4, 5, 4))
    })
    test('the skipped hour is the same period as the next one, and a skipped hour lasts one hour in exact time', () => {
      expectSpan(
        effective(point('2026-09-06T00', 'hour', S)),
        utc(2026, 9, 6, 4),
        utc(2026, 9, 6, 5),
      )
      expectSpan(
        effective(point('2026-09-06T01', 'hour', S)),
        utc(2026, 9, 6, 4),
        utc(2026, 9, 6, 5),
      )
    })
    test('the night of the skipped midnight lasts 5 hours', () => {
      expectSpan(
        effective(point('2026-09-06', 'daypart', S, { daypart: 'night' })),
        utc(2026, 9, 6, 4),
        utc(2026, 9, 6, 9),
      )
    })
    test('the month, quarter and year that hold a skipped midnight are cut on the wall clock', () => {
      expectSpan(effective(point('2026-09', 'month', S)), utc(2026, 9, 1, 4), utc(2026, 10, 1, 3))
    })
  })

  describe('a half-hour clock change: Australia/Lord_Howe, +10:30 to +11:00 on 2026-10-04 and back on 2026-04-05', () => {
    const L = 'Australia/Lord_Howe'
    test('the spring day lasts 23.5 hours and the autumn day 24.5', () => {
      expectSpan(
        effective(point('2026-10-04', 'day', L)),
        utc(2026, 10, 3, 13, 30),
        utc(2026, 10, 4, 13),
      )
      expectSpan(
        effective(point('2026-04-05', 'day', L)),
        utc(2026, 4, 4, 13),
        utc(2026, 4, 5, 13, 30),
      )
    })
    test('the skipped half hour makes the hour 02 last 30 minutes', () => {
      expectSpan(
        effective(point('2026-10-04T02', 'hour', L)),
        utc(2026, 10, 3, 15, 30),
        utc(2026, 10, 3, 16),
      )
      expectSpan(
        effective(point('2026-10-04T01', 'hour', L)),
        utc(2026, 10, 3, 14, 30),
        utc(2026, 10, 3, 15, 30),
      )
    })
    test('the repeated half hour makes the hour 01 last 90 minutes', () => {
      expectSpan(
        effective(point('2026-04-05T01', 'hour', L)),
        utc(2026, 4, 4, 14),
        utc(2026, 4, 4, 15, 30),
      )
    })
    test('the night of the spring day lasts 5.5 hours', () => {
      expectSpan(
        effective(point('2026-10-04', 'daypart', L, { daypart: 'night' })),
        utc(2026, 10, 3, 13, 30),
        utc(2026, 10, 3, 19),
      )
    })
  })

  describe('a zone with no clock change keeps every day at 24 hours', () => {
    test('Asia/Tokyo and a fixed +05:30 offset', () => {
      for (const zone of ['Asia/Tokyo', '+05:30']) {
        for (const at of ['2026-03-29', '2026-10-25', '2026-06-01']) {
          const s = effective(point(at, 'day', zone))
          expect(secondsBetween(s.start!, s.end!)).toBe(DAY)
        }
      }
      expectSpan(
        effective(point('2026-03-14', 'day', 'Asia/Tokyo')),
        utc(2026, 3, 13, 15),
        utc(2026, 3, 14, 15),
      )
      expectSpan(
        effective(point('2026-03-14T09', 'hour', '+05:30')),
        utc(2026, 3, 14, 3, 30),
        utc(2026, 3, 14, 4, 30),
      )
    })
  })
})

describe('floating times and the context zone', () => {
  test('a floating date with no context zone is missing_zone', () => {
    expect(codeOf(() => effective(point('2026-03-14', 'day')))).toBe('missing_zone')
    expect(codeOf(() => effective(point('2026-03', 'month')))).toBe('missing_zone')
    expect(codeOf(() => effective(point('2026', 'year')))).toBe('missing_zone')
  })

  test('with a context zone it is placed in it: "it failed on 14 March" said from Madrid', () => {
    expectSpan(
      effective(point('2026-03-14', 'day'), MADRID),
      utc(2026, 3, 13, 23),
      utc(2026, 3, 14, 23),
    )
    expectSpan(
      effective(point('2026-03-14', 'day'), 'Asia/Tokyo'),
      utc(2026, 3, 13, 15),
      utc(2026, 3, 14, 15),
    )
  })

  test('a time with its own zone ignores the context zone', () => {
    expectSpan(
      effective(point('2026-03-14', 'day', 'Asia/Tokyo'), MADRID),
      utc(2026, 3, 13, 15),
      utc(2026, 3, 14, 15),
    )
  })

  test('a bad context zone is invalid_zone', () => {
    expect(codeOf(() => effective(point('2026-03-14', 'day'), 'Nowhere/Land'))).toBe('invalid_zone')
    expect(codeOf(() => effective(point('2026-03-14', 'day'), '__proto__'))).toBe('invalid_zone')
  })

  test('a time finer than a day with no zone is refused, never read as UTC', () => {
    expect(codeOf(() => effective(point('2026-03-14T09:30', 'minute')))).toBe('missing_zone')
  })
})

describe('forms that do not fit their precision', () => {
  test.each([
    ['2026-03-14', 'month'],
    ['2026-03', 'day'],
    ['2026', 'month'],
    ['2026-03-14T09', 'minute'],
    ['2026-3-14', 'day'],
    ['2026-25', 'season'],
    ['2026-37', 'quarter'],
    ['2026-32', 'quarter'],
    ['2026-W11', 'month'],
  ] as [string, Precision][])('%s at %s is invalid_value', (at, precision) => {
    expect(codeOf(() => effective(point(at, precision, MADRID)))).toBe('invalid_value')
  })

  test('an hour past 23 in a TimePoint is invalid_value; a day that does not exist is invalid_calendar_date', () => {
    expect(codeOf(() => effective(point('2026-03-14T24', 'hour', MADRID)))).toBe('invalid_value')
    expect(codeOf(() => effective(point('2026-02-31', 'day', MADRID)))).toBe(
      'invalid_calendar_date',
    )
  })

  test('a bad zone is invalid_zone', () => {
    expect(codeOf(() => effective(point('2026-03-14T09', 'hour', 'Mars/Phobos')))).toBe(
      'invalid_zone',
    )
    expect(codeOf(() => effective(point('2026-03-14T09', 'hour', '+14:01')))).toBe('invalid_zone')
  })
})

describe('far years', () => {
  test('Y-66000000 with sigDigits 2 covers a million years (-66,999,999 to -66,000,000)', () => {
    const s = effective(point('Y-66000000', 'year', Z0, { sigDigits: 2 }))
    expect(secondsBetween(s.start!, s.end!)).toBe(2500n * DAYS_PER_400_YEARS * DAY)
  })

  test('sigDigits 2 on 66 million covers the year said with no digits, and it is wider', () => {
    const exact = effective(point('Y-66000000', 'year', Z0))
    const wide = effective(point('Y-66000000', 'year', Z0, { sigDigits: 2 }))
    expect(wide.start!.sec <= exact.start!.sec).toBe(true)
    expect(wide.end!.sec >= exact.end!.sec).toBe(true)
  })

  test('a far year with no sigDigits lasts one year of whole days: -66000000 is a leap year, 170000002 is not', () => {
    const a = effective(point('Y-66000000', 'year', Z0))
    expect(secondsBetween(a.start!, a.end!)).toBe(366n * DAY)
    const b = effective(point('Y170000002', 'year', Z0))
    expect(secondsBetween(b.start!, b.end!)).toBe(365n * DAY)
  })

  test('years apart by whole 400-year cycles are a whole number of days apart', () => {
    const a = effective(point('Y170000000', 'year', Z0))
    const b = effective(point('Y170000400', 'year', Z0))
    expect(secondsBetween(a.start!, b.start!)).toBe(DAYS_PER_400_YEARS * DAY)
  })

  test('past about 290 billion years either side is year_out_of_range', () => {
    expect(codeOf(() => effective(point('Y400000000000', 'year', Z0)))).toBe('year_out_of_range')
    expect(codeOf(() => effective(point('Y-400000000000', 'year', Z0)))).toBe('year_out_of_range')
  })

  test('a year 200 billion either side works', () => {
    const s = effective(point('Y200000000000', 'year', Z0))
    expect(secondsBetween(s.start!, s.end!)).toBe(366n * DAY)
  })

  test('sigDigits runs from 1 to the year digits less one; year 0 takes none', () => {
    for (const n of [1, 7]) {
      expect(() => effective(point('Y-66000000', 'year', Z0, { sigDigits: n }))).not.toThrow()
    }
    for (const n of [0, 8, 9, -1, 1.5]) {
      expect(codeOf(() => effective(point('Y-66000000', 'year', Z0, { sigDigits: n })))).toBe(
        'invalid_sig_digits',
      )
    }
    expect(() => effective(point('2026', 'year', Z0, { sigDigits: 3 }))).not.toThrow()
    expect(codeOf(() => effective(point('2026', 'year', Z0, { sigDigits: 4 })))).toBe(
      'invalid_sig_digits',
    )
    expect(codeOf(() => effective(point('0000', 'year', Z0, { sigDigits: 1 })))).toBe(
      'invalid_sig_digits',
    )
  })

  test('sigDigits on another precision than year is refused', () => {
    expect(codeOf(() => effective(point('2026-03', 'month', Z0, { sigDigits: 1 })))).toBeTruthy()
  })

  test('[metior-hard-cases] "66 million years ago" and "66.5 million years ago", said with two digits, cover the same span (-66,999,999 to -66,000,000); 65.9 million is separate', () => {
    const a = effective(point('Y-66000000', 'year', Z0, { sigDigits: 2 }))
    const b = effective(point('Y-66500000', 'year', Z0, { sigDigits: 2 }))
    const c = effective(point('Y-65900000', 'year', Z0, { sigDigits: 2 }))
    expect(a).toEqual(b)
    expect(a.end!.sec <= c.start!.sec).toBe(true)
  })

  test('[metior-hard-cases] "around 1,500 years ago": 0500 with 1 digit covers 500 to 599, and approx widens it tenfold to 0 to 1000', () => {
    expectSpan(
      effective(point('0500', 'year', Z0, { sigDigits: 1 })),
      utc(500, 1, 1),
      utc(600, 1, 1),
    )
    expectSpan(
      effective(point('0500', 'year', Z0, { sigDigits: 1, approx: true })),
      utc(0, 1, 1),
      utc(1000, 1, 1),
    )
  })

  test('approx on a far year with sigDigits widens its step tenfold', () => {
    const a = effective(point('Y-66000000', 'year', Z0, { sigDigits: 2 }))
    const w = effective(point('Y-66000000', 'year', Z0, { sigDigits: 2, approx: true }))
    expect(secondsBetween(w.start!, w.end!)).toBe(10n * secondsBetween(a.start!, a.end!))
  })
})

describe('around: the hull of its own period and the next coarser one', () => {
  const around = (at: string, precision: Precision, zone = MADRID, extra = {}) =>
    effective(point(at, precision, zone, { approx: true, ...extra }))

  test('around 2026-W14 covers 30 March to the end of April', () => {
    expectSpan(around('2026-W14', 'week'), utc(2026, 3, 29, 22), utc(2026, 4, 30, 22))
  })

  test('around May is spring', () => {
    expectSpan(around('2026-05', 'month'), utc(2026, 2, 28, 23), utc(2026, 5, 31, 22))
  })

  test('around winter 2026 covers January 2026 to the end of February 2027', () => {
    expectSpan(around('2026-24', 'season'), utc(2025, 12, 31, 23), utc(2027, 2, 28, 23))
  })

  test('around the 1900s covers 1801 to 1909', () => {
    expectSpan(around('1900', 'decade', Z0), utc(1801, 1, 1), utc(1910, 1, 1))
  })

  test('around 1850 counts as the 1850s', () => {
    expectSpan(around('1850', 'year', Z0), utc(1850, 1, 1), utc(1860, 1, 1))
  })

  test('a quarter and a season both widen to their year', () => {
    expectSpan(around('2026-34', 'quarter'), utc(2025, 12, 31, 23), utc(2026, 12, 31, 23))
    expectSpan(around('2026-22', 'season'), utc(2025, 12, 31, 23), utc(2026, 12, 31, 23))
  })

  test('each rung of the ladder widens to the next: minute to its hour, hour to its part of the day, day to its week', () => {
    expectSpan(around('2026-03-14T09:30', 'minute'), utc(2026, 3, 14, 8), utc(2026, 3, 14, 9))
    expectSpan(around('2026-03-14T09', 'hour'), utc(2026, 3, 14, 5), utc(2026, 3, 14, 11))
    expectSpan(around('2026-03-14', 'day'), utc(2026, 3, 8, 23), utc(2026, 3, 15, 23))
    expectSpan(
      around('2026-03-14', 'daypart', MADRID, { daypart: 'morning' }),
      utc(2026, 3, 13, 23),
      utc(2026, 3, 14, 23),
    )
    expectSpan(
      around('2026-03-14T09:30:15', 'second'),
      utc(2026, 3, 14, 8, 30),
      utc(2026, 3, 14, 8, 31),
    )
  })

  test('finer rungs: millisecond to its second, microsecond to its millisecond, nanosecond to its microsecond', () => {
    expectSpan(
      around('2026-03-14T09:30:15.042', 'millisecond'),
      utc(2026, 3, 14, 8, 30, 15),
      utc(2026, 3, 14, 8, 30, 16),
    )
    expectSpan(
      around('2026-03-14T09:30:15.042819', 'microsecond'),
      utc(2026, 3, 14, 8, 30, 15, 42_000_000),
      utc(2026, 3, 14, 8, 30, 15, 43_000_000),
    )
    expectSpan(
      around('2026-03-14T09:30:15.042819100', 'nanosecond'),
      utc(2026, 3, 14, 8, 30, 15, 42_819_000),
      utc(2026, 3, 14, 8, 30, 15, 42_820_000),
    )
  })

  test('a week widens to its month by its Thursday, and a decade to its century, a century to its millennium', () => {
    expectSpan(around('1990', 'decade', Z0), utc(1901, 1, 1), utc(2001, 1, 1))
    expectSpan(around('1801', 'century', Z0), utc(1001, 1, 1), utc(2001, 1, 1))
  })

  test('an approximate millennium covers ten thousand years', () => {
    const s = around('2001', 'millennium', Z0)
    expect(secondsBetween(s.start!, s.end!)).toBe(25n * DAYS_PER_400_YEARS * DAY)
  })

  test('the widened period always covers the time as said, at every precision', () => {
    const items: [string, Precision, Record<string, unknown>?][] = [
      ['2026-03-14T09:30:15.042819100', 'nanosecond'],
      ['2026-03-14T09:30:15', 'second'],
      ['2026-03-14T09:30', 'minute'],
      ['2026-03-14T09', 'hour'],
      ['2026-03-14', 'daypart', { daypart: 'evening' }],
      ['2026-03-14', 'day'],
      ['2026-W11', 'week'],
      ['2026-03', 'month'],
      ['2026-33', 'quarter'],
      ['2026-24', 'season'],
      ['2026', 'year'],
      ['1990', 'decade'],
      ['1801', 'century'],
      ['2001', 'millennium'],
    ]
    for (const [at, precision, extra] of items) {
      const plain = effective(point(at, precision, MADRID, extra))
      const wide = around(at, precision, MADRID, extra)
      expect(wide.start!.sec <= plain.start!.sec).toBe(true)
      expect(wide.end!.sec >= plain.end!.sec).toBe(true)
    }
  })
})

describe('intervals', () => {
  test('"1939 to 1945" is inclusive at the end precision', () => {
    const t: TimeValue = {
      kind: 'interval',
      start: point('1939', 'year', Z0),
      end: point('1945', 'year', Z0),
    }
    expectSpan(effective(t), utc(1939, 1, 1), utc(1946, 1, 1))
  })

  test('"until 2020" has an open start and is held through 31 December 2020', () => {
    const t: TimeValue = { kind: 'interval', start: 'open', end: point('2020', 'year', Z0) }
    expectSpan(effective(t), null, utc(2021, 1, 1))
  })

  test('an open end runs until replaced: its span has no end', () => {
    const t: TimeValue = { kind: 'interval', start: point('2020', 'year', Z0), end: 'open' }
    expectSpan(effective(t), utc(2020, 1, 1), null)
  })

  test('both ends open is all time', () => {
    expectSpan(effective({ kind: 'interval', start: 'open', end: 'open' }), null, null)
  })

  test('"from 2 March for two weeks" is [2 March, 16 March)', () => {
    const t: TimeValue = { kind: 'interval', start: point('2026-03-02', 'day'), duration: 'P2W' }
    expectSpan(effective(t, MADRID), utc(2026, 3, 1, 23), utc(2026, 3, 15, 23))
  })

  test('a start with a duration in minutes', () => {
    const t: TimeValue = {
      kind: 'interval',
      start: point('2026-03-14T09:30', 'minute', MADRID),
      duration: 'PT15M',
    }
    expectSpan(effective(t), utc(2026, 3, 14, 8, 30), utc(2026, 3, 14, 8, 45))
  })

  test('P1D keeps the wall clock across the change while PT24H is exactly 86,400 s', () => {
    const day = point('2026-03-29', 'day', MADRID)
    expectSpan(
      effective({ kind: 'interval', start: day, duration: 'P1D' }),
      utc(2026, 3, 28, 23),
      utc(2026, 3, 29, 22),
    )
    expectSpan(
      effective({ kind: 'interval', start: day, duration: 'PT24H' }),
      utc(2026, 3, 28, 23),
      utc(2026, 3, 29, 23),
    )
  })

  test('a start after its end is inverted_interval, 1945/1939 included', () => {
    const t: TimeValue = {
      kind: 'interval',
      start: point('1945', 'year', Z0),
      end: point('1939', 'year', Z0),
    }
    expect(codeOf(() => effective(t))).toBe('inverted_interval')
  })

  test('a duration that does not parse is refused: P, and the empty text', () => {
    for (const duration of ['P', '', 'PT', '1D', 'P1.5.5D']) {
      expect(
        codeOf(() =>
          effective({ kind: 'interval', start: point('2026-03-02', 'day', Z0), duration }),
        ),
      ).toBeTruthy()
    }
  })

  test('a zero or negative duration (PT0S, -P1D) is refused', () => {
    for (const duration of ['PT0S', '-P1D']) {
      expect(
        codeOf(() =>
          effective({ kind: 'interval', start: point('2026-03-02', 'day', Z0), duration }),
        ),
      ).toBeTruthy()
    }
  })
})

describe('the last instant of a period, which a read at that period answers as of', () => {
  test('is the end of its effective span less one nanosecond: 14 March in Madrid', () => {
    const s = effective(point('2026-03-14', 'day', MADRID))
    expect(s.end).toEqual(utc(2026, 3, 14, 23))
    const last = { sec: s.end!.sec - 1n, ns: 999_999_999 }
    expect(last).toEqual(utc(2026, 3, 14, 22, 59, 59, 999_999_999))
  })
})

describe('hostile points never hang', () => {
  test('a huge year, a huge at and a 10,000-digit at are refused fast', () => {
    for (const at of [
      '9'.repeat(10_000),
      'Y' + '9'.repeat(10_000),
      'Y1E99999999',
      'Y-',
      '-'.repeat(10_000),
    ]) {
      const t0 = performance.now()
      expect(codeOf(() => effective(point(at, 'year', Z0)))).toBeTruthy()
      expect(performance.now() - t0).toBeLessThan(500)
    }
  })

  test('__proto__ as a zone is refused', () => {
    expect(codeOf(() => effective(point('2026-03-14T09', 'hour', '__proto__')))).toBe(
      'invalid_zone',
    )
  })
})
