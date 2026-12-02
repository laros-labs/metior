import { describe, expect, test } from 'bun:test'
import { effectiveSpan, formatEdtf, parseEdtf, TimeError } from '@laros/metior/time'
import { codeOf, point, refusedFast } from './time-helpers.ts'

// Supported EDTF subset: level 0, level 1 (~, ..), seasons 21 to 24, quarters 33 to 36,
// Y years, level 2's S, and the calendar's partial dates (https://www.loc.gov/standards/datetime/).
describe('parseEdtf and formatEdtf round-trip EDTF examples', () => {
  test.each([
    '2026-03-14',
    '2026-03',
    '2026',
    '0000',
    '-000043',
    '-000499',
    'Y-66000000',
    'Y170000002',
    '2026-21',
    '2026-22',
    '2026-23',
    '2026-24',
    '2026-33',
    '2026-34',
    '2026-35',
    '2026-36',
    '2026-W11',
    '2026-03-14~',
    '2026-03~',
    'Y-66000000S2',
    '1939/1945',
    '../2020',
    '2020/..',
    '2026-03-02/2026-03-15',
    '--03-14',
    '--02-29',
    '--03',
  ])('%s', (text) => {
    expect(formatEdtf(parseEdtf(text))).toBe(text)
  })

  test('a date reads as a floating point at its precision', () => {
    expect(parseEdtf('2026-03-14')).toMatchObject({
      kind: 'point',
      at: '2026-03-14',
      precision: 'day',
    })
    expect(parseEdtf('2026-03')).toMatchObject({ kind: 'point', at: '2026-03', precision: 'month' })
    expect(parseEdtf('2026')).toMatchObject({ kind: 'point', at: '2026', precision: 'year' })
    expect(parseEdtf('2026-21')).toMatchObject({
      kind: 'point',
      at: '2026-21',
      precision: 'season',
    })
    expect(parseEdtf('2026-33')).toMatchObject({
      kind: 'point',
      at: '2026-33',
      precision: 'quarter',
    })
    expect(parseEdtf('2026-W11')).toMatchObject({
      kind: 'point',
      at: '2026-W11',
      precision: 'week',
    })
  })

  test('~ is approx, S is sigDigits on a year, Y is a far year', () => {
    expect(parseEdtf('2026-03-14~')).toMatchObject({
      kind: 'point',
      at: '2026-03-14',
      precision: 'day',
      approx: true,
    })
    expect(parseEdtf('Y-66000000S2')).toMatchObject({
      kind: 'point',
      at: 'Y-66000000',
      precision: 'year',
      sigDigits: 2,
    })
  })

  test('an interval has its start and end; .. is open', () => {
    expect(parseEdtf('1939/1945')).toMatchObject({
      kind: 'interval',
      start: { at: '1939', precision: 'year' },
      end: { at: '1945', precision: 'year' },
    })
    expect(parseEdtf('../2020')).toMatchObject({
      kind: 'interval',
      start: 'open',
      end: { at: '2020' },
    })
    expect(parseEdtf('2020/..')).toMatchObject({
      kind: 'interval',
      start: { at: '2020' },
      end: 'open',
    })
  })

  test('--03-14 is a day of every year', () => {
    expect(parseEdtf('--03-14')).toEqual({ kind: 'partial', value: '--03-14', precision: 'day' })
    expect(parseEdtf('--03')).toEqual({ kind: 'partial', value: '--03', precision: 'month' })
  })

  test('a date and time with an offset reads that offset as its zone', () => {
    expect(parseEdtf('2026-03-14T09:30+02:00')).toMatchObject({
      kind: 'point',
      at: '2026-03-14T09:30',
      precision: 'minute',
      zone: '+02:00',
    })
  })
})

describe('EDTF Y form is at year or coarser', () => {
  test('Y-66000000 at day and at month is precision_mismatch, in text and as a point', () => {
    expect(codeOf(() => parseEdtf('Y-66000000-03-14'))).toBe('precision_mismatch')
    expect(codeOf(() => parseEdtf('Y-66000000-03'))).toBe('precision_mismatch')
    for (const precision of ['day', 'month'] as const) {
      expect(codeOf(() => effectiveSpan(point('Y-66000000', precision, '+00:00')))).toBe(
        'precision_mismatch',
      )
    }
  })

  test('Y-66000000 at year and Y-66000999 at millennium still works', () => {
    expect(() => effectiveSpan(point('Y-66000000', 'year', '+00:00'))).not.toThrow()
    expect(() => effectiveSpan(point('Y-66000999', 'millennium', '+00:00'))).not.toThrow()
    expect(codeOf(() => effectiveSpan(point('Y-66000000', 'millennium', '+00:00')))).toBe(
      'invalid_value',
    )
  })

  test('a ±YYYYYY year past 270,000 works at day: +300000-03-14', () => {
    const span = effectiveSpan(point('+300000-03-14', 'day', '+00:00'))
    expect(span.end!.sec - span.start!.sec).toBe(86_400n)
    expect(parseEdtf('+300000-03-14')).toMatchObject({
      kind: 'point',
      at: '+300000-03-14',
      precision: 'day',
    })
  })
})

describe('formatEdtf writes the precision after the year for a decade, century or millennium', () => {
  test.each([
    ['1990', 'decade', '1990 decade'],
    ['1801', 'century', '1801 century'],
    ['2001', 'millennium', '2001 millennium'],
    ['-000048', 'decade', '-000048 decade'],
  ] as const)('%s at %s is written %s and read back', (at, precision, text) => {
    const p = point(at, precision)
    expect(formatEdtf(p)).toBe(text)
    expect(parseEdtf(text)).toMatchObject({ kind: 'point', at, precision })
    expect(formatEdtf(parseEdtf(text))).toBe(text)
  })

  test('a zone follows after a further space and reads back', () => {
    const text = '1990 decade Europe/Madrid'
    expect(formatEdtf(point('1990', 'decade', 'Europe/Madrid'))).toBe(text)
    expect(parseEdtf(text)).toMatchObject({
      at: '1990',
      precision: 'decade',
      zone: 'Europe/Madrid',
    })
  })
})

describe('refusals carry a code and never the text', () => {
  test('a day that does not exist is invalid_calendar_date, in any era', () => {
    expect(codeOf(() => parseEdtf('2026-02-31'))).toBe('invalid_calendar_date')
    expect(codeOf(() => parseEdtf('1900-02-29'))).toBe('invalid_calendar_date')
    expect(codeOf(() => parseEdtf('-000100-02-29'))).toBe('invalid_calendar_date')
    expect(() => parseEdtf('0000-02-29')).not.toThrow()
    expect(() => parseEdtf('2000-02-29')).not.toThrow()
    expect(() => parseEdtf('-000004-02-29')).not.toThrow()
  })

  test('--02-29 is a day of every year; --02-30 and --04-31 are not', () => {
    expect(() => parseEdtf('--02-29')).not.toThrow()
    expect(codeOf(() => parseEdtf('--02-30'))).toBe('invalid_calendar_date')
    expect(codeOf(() => parseEdtf('--04-31'))).toBe('invalid_calendar_date')
  })

  test('2026-W53 reads (2026 has 53 weeks) and 2025-W53 does not', () => {
    expect(() => parseEdtf('2026-W53')).not.toThrow()
    expect(refusedFast(() => parseEdtf('2025-W53'))).toBeTruthy()
  })

  test('1945/1939 is inverted_interval', () => {
    expect(codeOf(() => parseEdtf('1945/1939'))).toBe('inverted_interval')
  })

  test('sigDigits out of range is invalid_sig_digits: S0, S8 on 8 digits, and on year 0', () => {
    expect(codeOf(() => parseEdtf('Y-66000000S0'))).toBe('invalid_sig_digits')
    expect(codeOf(() => parseEdtf('Y-66000000S8'))).toBe('invalid_sig_digits')
    expect(codeOf(() => parseEdtf('0000S1'))).toBe('invalid_sig_digits')
  })

  test('a year past 290 billion years is year_out_of_range', () => {
    expect(codeOf(() => parseEdtf('Y400000000000'))).toBe('year_out_of_range')
    expect(codeOf(() => parseEdtf('Y-400000000000'))).toBe('year_out_of_range')
  })

  test.each([
    ['10,000 digits', '9'.repeat(10_000)],
    ['Y-', 'Y-'],
    ['Y alone', 'Y'],
    ['1945/1939 is inverted_interval, checked above; 3 slashes', '1939/1945/1950'],
    ['Y1E99999999', 'Y1E99999999'],
    ['a long Y year', 'Y' + '9'.repeat(10_000)],
    ['a long negative year', '-' + '9'.repeat(10_000)],
    ['a long S', 'Y-66000000S' + '9'.repeat(10_000)],
    ['many slashes', '/'.repeat(10_000)],
    ['many tildes', '2026' + '~'.repeat(10_000)],
    ['empty', ''],
    ['text', 'abc'],
    ['unknown and uncertain (cut): 2026?', '2026?'],
    ['unknown and uncertain (cut): 2026%', '2026%'],
    ['masked digits (cut)', '19X5'],
    ['a set (cut)', '{2026,2027}'],
    ['a list (cut)', '[2026,2027]'],
    ['a month 13', '2026-13'],
    ['a week 54', '2026-W54'],
    ['an hour 24', '2026-03-14T24:00+01:00'],
    ['a leap second', '2026-03-14T23:59:60+01:00'],
    ['__proto__', '__proto__'],
    ['whitespace', ' 2026 '],
  ])('%s is refused with a code, fast', (_name, text) => {
    refusedFast(() => parseEdtf(text))
  })

  test('the message holds none of the text', () => {
    for (const text of ['hostile-marker-text', '2026-02-31-marker', '1945/1939']) {
      try {
        parseEdtf(text)
      } catch (e) {
        expect(e).toBeInstanceOf(TimeError)
        expect((e as Error).message).not.toContain('marker')
        expect((e as Error).message).not.toContain('1945')
      }
    }
  })
})
