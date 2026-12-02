import { describe, expect, test } from 'bun:test'
import {
  effectiveSpan,
  parseInstant,
  toTimes,
  type LocatedTime,
  type TimeExpression,
} from '@laros/metior/time'
import { validateTimeExpression } from '@laros/metior/grounding'
import { codeOf, expectSpan, utc } from './time-helpers.ts'

const anchor = parseInstant('2026-11-24T10:00:00+01:00')
const madrid = 'Europe/Madrid'

// Existing candidate helpers in metior2-{readings,totimes} are file-local.
const values = (expr: TimeExpression, zone = madrid): LocatedTime[] => {
  const result = toTimes(expr, anchor, zone)
  expect(result.status).toBe('ok')
  if (result.status !== 'ok') throw new Error('expected located times')
  return result.candidates.map(({ value }) => value)
}

describe('locate the period before selecting its weekday and clock', () => {
  // §8 rule 1: "Every rule that takes a period ... takes it however the expression
  // names it — by its fields, by relation + offset, or as a range end".
  // §8 ordinal: "the n-th weekday of that period (counting back for a minus n)".
  for (const form of ['explicit', 'relative', 'explicit range end', 'relative range end'] as const)
    test.each([
      [{ year: 2026, month: 12 }, 'month', '2026-12-07'],
      [{ year: 2026, season: 'winter' }, 'season', '2026-12-07'],
      [{ year: 2027, quarter: 1 }, 'quarter', '2027-01-04'],
      [{ year: 2027, quadrimester: 1 }, 'quadrimester', '2027-01-04'],
      [{ year: 2027, semester: 1 }, 'semester', '2027-01-04'],
      [{ year: 2027 }, 'year', '2027-01-04'],
      [{ decade: 2030 }, 'decade', '2030-01-07'],
      [{ century: 22 }, 'century', '2101-01-03'],
    ] as const)(`${form}: %j / %s selects %s`, (fields, unit, at) => {
      const explicit: TimeExpression = { type: 'DATE', ...fields, weekday: 1, ordinal: 1 }
      const relative: TimeExpression = {
        type: 'DATE',
        relation: 'next',
        offset: { unit, count: 1 },
        weekday: 1,
        ordinal: 1,
      }
      const expr = form.startsWith('explicit') ? explicit : relative
      if (!form.endsWith('range end')) {
        expect(values(expr)).toMatchObject([{ kind: 'point', at, precision: 'day' }])
      } else {
        // §8(7) fills omitted coarser fields from the other end. An offset-only
        // beginning leaves no month/day to copy onto a coarser ordinal period.
        expect(
          values({
            type: 'DATE',
            beginPoint: { type: 'DATE', offset: { unit: 'day', count: 0 } },
            endPoint: expr,
          }),
        ).toMatchObject([{ kind: 'interval', end: { at, precision: 'day' } }])
      }
    })

  test('the last Friday next quarter at 10:00 attaches the clock to 26 March', () => {
    // §8 rule 1: "locating the period first and then applying the rule".
    expect(
      values({
        type: 'TIME',
        relation: 'next',
        offset: { unit: 'quarter', count: 1 },
        weekday: 5,
        ordinal: -1,
        hour: 10,
        minute: 0,
        clock24: true,
      }),
    ).toMatchObject([{ at: '2027-03-26T10:00', precision: 'minute', zone: madrid }])
  })

  test('a fixed period missing its occurrence is invalid_calendar_date', () => {
    // §8 ordinal: "a fixed one is invalid_calendar_date".
    for (const ordinal of [5, -5]) {
      expect(
        codeOf(() =>
          values({
            type: 'DATE',
            year: 2027,
            month: 2,
            weekday: 1,
            ordinal,
          }),
        ),
      ).toBe('invalid_calendar_date')
    }
  })

  test('the first Monday bounded to Q1 2027 gives the same plan as next quarter', () => {
    // §8(1): "Every rule that takes a period ... takes it however the expression
    // names it". §8 ordinal: "a grouping’s or year’s ... is BYSETPOS".
    const explicit = toTimes(
      { type: 'SET', year: 2027, quarter: 1, weekday: 1, ordinal: 1 },
      anchor,
      madrid,
    )
    const relative = toTimes(
      {
        type: 'SET',
        relation: 'next',
        offset: { unit: 'quarter', count: 1 },
        weekday: 1,
        ordinal: 1,
      },
      anchor,
      madrid,
    )
    for (const result of [explicit, relative]) {
      expect(result.status).toBe('recurrence')
      if (result.status !== 'recurrence') throw new Error('expected a bounded plan')
      expect(result.candidates).toHaveLength(1)
      expect(result.candidates[0]!.value).toMatchObject({
        rule: 'FREQ=YEARLY;BYMONTH=1,2,3;BYDAY=MO;BYSETPOS=1;UNTIL=20270331',
        start: { at: '2027-01-04', precision: 'day' },
      })
    }
  })
})

describe('modifiers use resolved instant boundaries', () => {
  // §8 rule 8: "AFTER p never overlaps p and BEFORE p ends where p starts,
  // across skipped and repeated hours alike". §6: "A period is its whole
  // wall-clock period", and a missing time "lands after" the gap.
  test.each([
    [madrid, { year: 2026, month: 3, day: 29, hour: 1 }, utc(2026, 3, 29), utc(2026, 3, 29, 1)],
    [madrid, { year: 2026, month: 3, day: 29, hour: 2 }, utc(2026, 3, 29, 1), utc(2026, 3, 29, 2)],
    [madrid, { year: 2026, month: 3, day: 29, hour: 3 }, utc(2026, 3, 29, 1), utc(2026, 3, 29, 2)],
    [madrid, { year: 2026, month: 10, day: 25, hour: 1 }, utc(2026, 10, 24, 23), utc(2026, 10, 25)],
    [madrid, { year: 2026, month: 10, day: 25, hour: 2 }, utc(2026, 10, 25), utc(2026, 10, 25, 2)],
    [
      madrid,
      { year: 2026, month: 10, day: 25, hour: 3 },
      utc(2026, 10, 25, 2),
      utc(2026, 10, 25, 3),
    ],
    [
      'Australia/Lord_Howe',
      { year: 2026, month: 10, day: 4, hour: 2, minute: 15 },
      utc(2026, 10, 3, 15, 45),
      utc(2026, 10, 3, 15, 46),
    ],
    [
      'Australia/Lord_Howe',
      { year: 2026, month: 4, day: 5, hour: 1 },
      utc(2026, 4, 4, 14),
      utc(2026, 4, 4, 15, 30),
    ],
    [
      'America/New_York',
      { year: 2026, month: 3, day: 8, hour: 2 },
      utc(2026, 3, 8, 7),
      utc(2026, 3, 8, 8),
    ],
    [
      'America/New_York',
      { year: 2026, month: 11, day: 1, hour: 1 },
      utc(2026, 11, 1, 5),
      utc(2026, 11, 1, 7),
    ],
  ] as const)('%s %j has exact modifier boundaries', (zone, fields, start, end) => {
    const expr: TimeExpression = { type: 'TIME', ...fields, clock24: true }
    expectSpan(effectiveSpan(values(expr, zone)[0]!, zone), start, end)
    expectSpan(effectiveSpan(values({ ...expr, mod: 'BEFORE' }, zone)[0]!, zone), null, start)
    expectSpan(effectiveSpan(values({ ...expr, mod: 'AFTER' }, zone)[0]!, zone), end, null)
  })
})

describe('a clock binds its components by position', () => {
  test.each(['1 to 5 March', 'March 1 to 5'])(
    'a shared month grounds both ordered range ends in %s',
    (text) => {
      // §10: "a shared token may ground the same value on both ends when §8
      // rule (7) would fill one end from the other"; ends "match strictly
      // left-to-right (beginPoint before endPoint, so swapped range ends disagree)".
      const beginPoint: TimeExpression = { type: 'DATE', day: 1, month: 3 }
      const endPoint: TimeExpression = { type: 'DATE', day: 5, month: 3 }
      expect(
        validateTimeExpression({ type: 'DATE', beginPoint, endPoint }, text, ['en']).matched,
      ).toEqual(['beginPoint.day', 'beginPoint.month', 'endPoint.day', 'endPoint.month'])
      const swapped = validateTimeExpression(
        { type: 'DATE', beginPoint: endPoint, endPoint: beginPoint },
        text,
        ['en'],
      )
      expect(swapped.disagreed).toEqual(['beginPoint.day', 'endPoint.day'])
      expect(swapped.matched).toEqual(['beginPoint.month', 'endPoint.month'])
    },
  )

  test('a written UTC offset grounds the zone beside an independent clock', () => {
    // §10: "zone a readZone match ... fixed offsets by value"; "an hour
    // matches its 12-hour face as well as itself".
    const expr: TimeExpression = { type: 'TIME', hour: 6, meridiem: 'pm', zone: '+05:30' }
    expect(validateTimeExpression(expr, '6pm +05:30', ['en']).matched).toEqual([
      'hour',
      'meridiem',
      'zone',
    ])
    const wrong = validateTimeExpression({ ...expr, zone: '+04:30' }, '6pm +05:30', ['en'])
    expect(wrong.matched).toEqual(['hour', 'meridiem'])
    expect(wrong.disagreed).toEqual(['zone'])
  })

  test('a hyphen separates a positional clock from the other range clock', () => {
    // §10: clock digits "bind by position" and ends "match strictly left-to-right".
    const beginPoint: TimeExpression = { type: 'TIME', hour: 3, minute: 5 }
    const endPoint: TimeExpression = { type: 'TIME', hour: 7, meridiem: 'pm' }
    expect(
      validateTimeExpression({ type: 'TIME', beginPoint, endPoint }, '03:05-7pm', ['en']).matched,
    ).toEqual(['beginPoint.hour', 'beginPoint.minute', 'endPoint.hour', 'endPoint.meridiem'])
    expect(
      validateTimeExpression(
        { type: 'TIME', beginPoint: endPoint, endPoint: beginPoint },
        '03:05-7pm',
        ['en'],
      ).disagreed,
    ).toEqual(expect.arrayContaining(['beginPoint.hour', 'endPoint.hour']))
  })

  // §10: "a field matches only its own position, and a run in that position
  // with another value is disagreed"; "Otherwise ... remaining digit runs".
  test.each([
    ['03:05', { hour: 3, minute: 5 }, { hour: 'matched', minute: 'matched' }],
    ['03:05', { hour: 5, minute: 3 }, { hour: 'disagreed', minute: 'disagreed' }],
    [
      '09:30:15',
      { hour: 9, minute: 30, second: 15 },
      { hour: 'matched', minute: 'matched', second: 'matched' },
    ],
    [
      '09:30:15',
      { hour: 15, minute: 9, second: 30 },
      { hour: 'disagreed', minute: 'disagreed', second: 'disagreed' },
    ],
    ['03:05', { day: 3, year: 5 }, { day: 'ungrounded', year: 'ungrounded' }],
    ['03 then 05', { hour: 5, minute: 3 }, { hour: 'matched', minute: 'matched' }],
    ['03:05', { hour: 15, minute: 5 }, { hour: 'matched', minute: 'matched' }],
  ] as const)('%s grounds %j as %j', (text, fields, parts) => {
    expect(validateTimeExpression({ type: 'TIME', ...fields }, text, ['en']).parts).toMatchObject(
      parts,
    )
  })

  test('a second locale uses the same clock positions', () => {
    const text = '٠٤:٢٧:٥٦'
    expect(
      validateTimeExpression({ type: 'TIME', hour: 4, minute: 27, second: 56 }, text, ['ar'])
        .matched,
    ).toEqual(['hour', 'minute', 'second'])
    expect(
      validateTimeExpression({ type: 'TIME', hour: 27, minute: 56, second: 4 }, text, ['ar'])
        .disagreed,
    ).toEqual(['hour', 'minute', 'second'])
  })

  test('range clocks retain their own minute and second positions in left-to-right order', () => {
    // §10: "tokens each end holds alone must match strictly left-to-right".
    const beginPoint: TimeExpression = { type: 'TIME', hour: 3, minute: 5, second: 7 }
    const endPoint: TimeExpression = { type: 'TIME', hour: 4, minute: 6, second: 8 }
    const expr: TimeExpression = { type: 'TIME', beginPoint, endPoint }
    const text = '03:05:07 to 04:06:08'
    expect(validateTimeExpression(expr, text, ['en']).matched).toEqual([
      'beginPoint.hour',
      'beginPoint.minute',
      'beginPoint.second',
      'endPoint.hour',
      'endPoint.minute',
      'endPoint.second',
    ])
    expect(
      validateTimeExpression({ ...expr, beginPoint: endPoint, endPoint: beginPoint }, text, ['en'])
        .disagreed,
    ).toEqual([
      'beginPoint.hour',
      'beginPoint.minute',
      'beginPoint.second',
      'endPoint.hour',
      'endPoint.minute',
      'endPoint.second',
    ])
  })

  test('a positional clock and a loose meridiem clock each ground their own range end', () => {
    // §10: clock digits "bind by position" and ends "match strictly left-to-right".
    expect(
      validateTimeExpression(
        {
          type: 'TIME',
          beginPoint: { type: 'TIME', hour: 3, minute: 5 },
          endPoint: { type: 'TIME', hour: 7, meridiem: 'pm' },
        },
        '03:05 to 7pm',
        ['en'],
      ).matched,
    ).toEqual(['beginPoint.hour', 'beginPoint.minute', 'endPoint.hour', 'endPoint.meridiem'])
  })
})

describe('a compound grounds only its complete quantity', () => {
  // §10: "number-unit pairs join into one compound quantity when nothing but
  // whitespace, punctuation or Intl.ListFormat(locale)'s conjunction stands
  // between them, in descending unit order"; "compared by quantity".
  test.each([
    ['1 hour 30 minutes', 'en', 'PT1H30M', 'matched'],
    ['1 hour 30 minutes', 'en', 'PT1H', 'disagreed'],
    ['1 hour 30 minutes', 'en', 'PT30M', 'disagreed'],
    ['1 hour and 30 minutes', 'en', 'PT90M', 'matched'],
    ['1 hour, 30 minutes', 'en', 'PT30M', 'disagreed'],
    ['2 horas y 15 minutos', 'es', 'PT135M', 'matched'],
    ['2 horas y 15 minutos', 'es', 'PT2H', 'disagreed'],
    ['1 year 6 months', 'en', 'P18M', 'matched'],
    ['1 year 6 months', 'en', 'P1Y', 'disagreed'],
    ['1 week 2 days', 'en', 'P9D', 'matched'],
    ['1 week 2 days', 'en', 'P1W', 'disagreed'],
    ['1 hour for setup; 30 minutes for cleanup', 'en', 'PT1H', 'matched'],
    ['1 hour for setup; 30 minutes for cleanup', 'en', 'PT30M', 'matched'],
    ['1 hour for setup; 30 minutes for cleanup', 'en', 'PT90M', 'disagreed'],
    ['30 minutes 1 hour', 'en', 'PT1H', 'matched'],
    ['30 minutes 1 hour', 'en', 'PT90M', 'disagreed'],
  ] as const)('%s / %s grounds %s as %s', (text, locale, duration, status) => {
    expect(
      validateTimeExpression({ type: 'DURATION', duration }, text, [locale]).parts.duration,
    ).toBe(status)
  })
})
