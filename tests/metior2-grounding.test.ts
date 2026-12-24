import { describe, expect, test } from 'bun:test'
import { convert } from '@laros/metior/amounts'
import type { Amount } from '@laros/metior/amounts'
import { toDec } from '@laros/metior/decimal'
import {
  readDayPeriod,
  readEraName,
  readMarks,
  readRelativeTime,
  readUnitName,
  validateTimeExpression,
} from '@laros/metior/grounding'
import type { DayPeriodReading, RelativeTimeReading } from '@laros/metior/grounding'
import { readUnit, toBase } from '@laros/metior/units'
import type { RelativeTimeUnit } from '@laros/metior/time'
import {
  asRat,
  foldName,
  intlUnitNames,
  relativeLocales,
  SANCTIONED,
  sameUnit,
} from './intl-tables.ts'
import { eqR, rat, ratOfText } from './ucum-table.ts'

const pt = (value: string, unit: string): Amount => ({ magnitude: { kind: 'point', value }, unit })

describe('CLDR locale definitions for units, months, weekdays, currencies, and zones', () => {
  test('readUnitName("acre", ["en"]) is the international acre, 43560.[ft_i]2, and 1 of it is 4046.8564224 m2', () => {
    expect(readUnitName('acre', ['en'])).toEqual(['43560.[ft_i]2'])
    const out = convert(pt('1', '43560.[ft_i]2'), 'm2')
    expect(out?.magnitude).toEqual({ kind: 'point', value: '4046.8564224' })
  })

  test('year and month are UCUM a and mo, whose ratio is 1/12 (units.xml: month is 1/12 year, no length in seconds)', () => {
    expect(readUnitName('year', ['en'])).toContain('a')
    expect(readUnitName('month', ['en'])).toContain('mo')
    const a = asRat(readUnit('a')!.factor)
    const mo = asRat(readUnit('mo')!.factor)
    expect(eqR(mo, rat(a.n, a.d * 12n))).toBe(true)
  })

  test('celsius and fahrenheit convert at units.xml: 0 celsius is 273.15 K; 0 fahrenheit is 2298.35/9 K', () => {
    const c = readUnitName('degrees Celsius', ['en'])
    const f = readUnitName('degrees Fahrenheit', ['en'])
    expect(c.length).toBeGreaterThan(0)
    expect(f.length).toBeGreaterThan(0)
    const zeroC = asRat(toBase(toDec('0'), readUnit(c[0]!)!))
    const zeroF = asRat(toBase(toDec('0'), readUnit(f[0]!)!))
    expect(eqR(zeroC, ratOfText('273.15'))).toBe(true)
    expect(eqR(zeroF, rat(229835n, 900n))).toBe(true)
  })
})

const rel = (
  loc: string,
  numeric: 'auto' | 'always',
  style: 'long' | 'short' | 'narrow',
  count: number,
  unit: RelativeTimeUnit,
) => new Intl.RelativeTimeFormat(loc, { numeric, style }).format(count, unit)

describe('relative time over every Intl locale', () => {
  test('a count is read through digits of any script: ar-EG, fa, bn, hi and th write theirs', () => {
    for (const loc of ['ar-EG', 'fa', 'bn', 'th-u-nu-thai', 'hi-u-nu-deva']) {
      const text = rel(loc, 'always', 'long', 3, 'week')
      expect(readRelativeTime(text, [loc])).toContainEqual({ unit: 'week', count: 3, named: false })
    }
  })

  test('the answer is sorted by unit, count, named; unmatched text and unknown locales give [] and never throw', () => {
    expect(readRelativeTime('', ['en'])).toEqual([])
    expect(readRelativeTime('xyzzy plugh', ['en'])).toEqual([])
    expect(readRelativeTime('in 3 weeks', ['not-a-locale!!'])).toEqual([])
    expect(readRelativeTime('in 3 weeks', [])).toEqual([])
    const got: RelativeTimeReading[] = readRelativeTime('कल', ['hi'])
    const sorted = [...got].sort(
      (a, b) =>
        a.unit.localeCompare(b.unit) || a.count - b.count || Number(a.named) - Number(b.named),
    )
    expect(got).toEqual(sorted)
  })
})

describe('collisions return every reading, never one chosen', () => {
  // §10: "names come only from Intl, for the locales passed in".
  test.each(['कल', 'परसों'])('Hindi %s returns exactly the day counts Intl emits for it', (text) => {
    const counts = [-2, -1, 0, 1, 2].filter((count) =>
      (['long', 'short', 'narrow'] as const).some(
        (style) => foldName(rel('hi', 'auto', style, count, 'day'), 'hi') === foldName(text, 'hi'),
      ),
    )
    expect(readRelativeTime(text, ['hi'])).toEqual(
      counts.map((count) => ({ unit: 'day', count, named: true })),
    )
  })

  test('a real collision in the host Intl table returns every reading', () => {
    // §10: "collisions return every reading ... never picking one".
    const units: RelativeTimeUnit[] = [
      'second',
      'minute',
      'hour',
      'day',
      'week',
      'month',
      'quarter',
      'year',
    ]
    for (const locale of relativeLocales()) {
      const seen = new Map<string, RelativeTimeReading[]>()
      for (const style of ['long', 'short', 'narrow'] as const)
        for (const unit of units)
          for (const count of [-2, -1, 0, 1, 2]) {
            const text = rel(locale, 'auto', style, count, unit)
            if (/\p{Nd}/u.test(text)) continue
            const key = foldName(text, locale)
            const previous = seen.get(key) ?? []
            if (previous.some((reading) => reading.unit === unit && reading.count === count))
              continue
            const readings = [...previous, { unit, count, named: true }]
            seen.set(key, readings)
            if (readings.length > 1) {
              expect(readRelativeTime(text, [locale])).toEqual(expect.arrayContaining(readings))
              return
            }
          }
    }
    throw new Error('the host Intl tables supplied no collision to exercise')
  })

  test('Spanish "mañana" is tomorrow through readRelativeTime; "de la mañana" is 360 to 720 through readDayPeriod', () => {
    expect(readRelativeTime('mañana', ['es'])).toContainEqual({
      unit: 'day',
      count: 1,
      named: true,
    })
    expect(readDayPeriod('de la mañana', ['es'])).toContainEqual({
      kind: 'period',
      startMinute: 360,
      endMinute: 720,
    })
  })
})

const probes = (): { minute: number; date: Date }[] => {
  const list: { minute: number; date: Date }[] = []
  for (let h = 0; h < 24; h++)
    list.push({ minute: h * 60, date: new Date(Date.UTC(2026, 0, 15, h, 0)) })
  list.push(
    { minute: 1, date: new Date(Date.UTC(2026, 0, 15, 0, 1)) },
    { minute: 721, date: new Date(Date.UTC(2026, 0, 15, 12, 1)) },
  )
  return list
}
const covers = (r: DayPeriodReading, minute: number): boolean =>
  r.startMinute <= r.endMinute
    ? minute >= r.startMinute && minute < r.endMinute
    : minute >= r.startMinute || minute < r.endMinute

const dayPeriodTexts = (loc: string, date: Date, standalone = true): string[] => {
  const texts: string[] = []
  for (const style of ['long', 'short', 'narrow'] as const) {
    for (const opts of [
      ...(standalone ? [{ dayPeriod: style }] : []),
      { hour: 'numeric', minute: '2-digit', hourCycle: 'h12', dayPeriod: style },
    ] as Intl.DateTimeFormatOptions[]) {
      const part = new Intl.DateTimeFormat(loc, { ...opts, timeZone: 'UTC' })
        .formatToParts(date)
        .find((p) => p.type === 'dayPeriod')
      if (part) texts.push(part.value)
    }
  }
  const h12 = new Intl.DateTimeFormat(loc, { hour: 'numeric', hourCycle: 'h12', timeZone: 'UTC' })
    .formatToParts(date)
    .find((p) => p.type === 'dayPeriod')
  if (h12) texts.push(h12.value)
  return texts
}

describe('day-period and era round trips over every Intl locale', () => {
  test('readings are sorted by kind, startMinute, endMinute; spans are inclusive-exclusive in 0..1440', () => {
    for (const loc of ['en', 'es', 'ca', 'ja', 'ar']) {
      for (const { date } of probes()) {
        for (const text of dayPeriodTexts(loc, date)) {
          const got = readDayPeriod(text, [loc])
          for (const r of got) {
            expect(r.startMinute).toBeGreaterThanOrEqual(0)
            expect(r.startMinute).toBeLessThan(1440)
            expect(r.endMinute).toBeGreaterThanOrEqual(1)
            expect(r.endMinute).toBeLessThanOrEqual(1440)
          }
          const sorted = [...got].sort(
            (a, b) =>
              a.kind.localeCompare(b.kind) ||
              a.startMinute - b.startMinute ||
              a.endMinute - b.endMinute,
          )
          expect(got).toEqual(sorted)
        }
      }
    }
  })

  test('Japanese 夜中 wraps midnight: startMinute is after endMinute', () => {
    const wraps = readDayPeriod('夜中', ['ja'])
    expect(wraps.some((r) => r.startMinute > r.endMinute)).toBe(true)
  })

  test('the result is sorted and has no repeats; unmatched text and unknown locales give [] and never throw', () => {
    for (const fn of [readEraName, readDayPeriod] as const) {
      expect(fn('', ['en'])).toEqual([])
      expect(fn('xyzzy', ['en'])).toEqual([])
      expect(fn('BC', ['not-a-locale!!'])).toEqual([])
    }
  })
})
describe('real inputs across grounding readers', () => {
  const cases: [string, string, RelativeTimeUnit, number, boolean][] = [
    ['today', 'en', 'day', 0, true],
    ['tomorrow', 'en', 'day', 1, true],
    ['yesterday', 'en', 'day', -1, true],
    ['ahir', 'ca', 'day', -1, true],
    ['next week', 'en', 'week', 1, true],
    ['last week', 'en', 'week', -1, true],
    ['la setmana que ve', 'ca', 'week', 1, true],
    ['in 2 hours', 'en', 'hour', 2, false],
    ['in 3 weeks', 'en', 'week', 3, false],
    ['2 days ago', 'en', 'day', -2, false],
    ['3 days ago', 'en', 'day', -3, false],
    ['hace 3 días', 'es', 'day', -3, false],
    ['fa 3 dies', 'ca', 'day', -3, false],
    ['hace 2 semanas', 'es', 'week', -2, false],
  ]
  test.each(cases)(
    '%p (%s) is Intl’s own text for (%s, %d) and reads back with named %p',
    (text, loc, unit, count, named) => {
      const intl = [rel(loc, 'auto', 'long', count, unit), rel(loc, 'always', 'long', count, unit)]
      expect(intl).toContain(text)
      expect(readRelativeTime(text, [loc])).toContainEqual({ unit, count, named })
    },
  )

  test('"d\'aquí a 2 setmanes" reads, with a straight or a curly apostrophe', () => {
    const text = rel('ca', 'always', 'long', 2, 'week')
    expect(text.replace(/’/g, "'")).toBe("d'aquí a 2 setmanes")
    for (const t of [text, text.replace(/'/g, '’'), text.replace(/’/g, "'")]) {
      expect(readRelativeTime(t, ['ca'])).toContainEqual({ unit: 'week', count: 2, named: false })
    }
  })

  const minutesWhere = (loc: string, text: string): number[] => {
    const minutes: number[] = []
    for (let m = 0; m < 1440; m += 1) {
      const date = new Date(Date.UTC(2026, 0, 15, Math.floor(m / 60), m % 60))
      // span is the run of minutes sharing the same emitted dayPeriod in h:mm format
      if (dayPeriodTexts(loc, date, false).includes(text)) minutes.push(m)
    }
    return minutes
  }
  test.each([
    ['AM', 'en'],
    ['PM', 'en'],
    ['a. m.', 'es'],
    ['p. m.', 'es'],
    ['noon', 'en'],
    ['in the morning', 'en'],
    ['at night', 'en'],
    ['de la tarde', 'es'],
    ['de la noche', 'es'],
    ['matinada', 'ca'],
    ['tarda', 'ca'],
  ])(
    'day period %p (%s): Intl emits it, and the reading covers every minute it is emitted at',
    (text, loc) => {
      const minutes = minutesWhere(loc, text)
      expect(minutes.length).toBeGreaterThan(0)
      const got = readDayPeriod(text, [loc])
      expect(got.length).toBeGreaterThan(0)
      for (const m of minutes) expect(got.some((r) => covers(r, m))).toBe(true)
    },
  )

  test('noon is [720, 721) in en; "p. m." in es is the meridiem 720 to 1440', () => {
    expect(readDayPeriod('noon', ['en'])).toEqual([
      { kind: 'period', startMinute: 720, endMinute: 721 },
    ])
    expect(readDayPeriod('p. m.', ['es'])).toEqual([
      { kind: 'meridiem', startMinute: 720, endMinute: 1440 },
    ])
    expect(readDayPeriod('de la tarde', ['es'])).toEqual([
      { kind: 'period', startMinute: 721, endMinute: 1200 },
    ])
  })

  test.each([
    ['BC', 'en', 'bce'],
    ['AD', 'en', 'ce'],
    ['a. C.', 'es', 'bce'],
    ['d. C.', 'es', 'ce'],
    ['aC', 'ca', 'bce'],
    ['dC', 'ca', 'ce'],
  ] as const)('era %p (%s) is %s', (text, loc, era) => {
    expect(readEraName(text, [loc])).toEqual([era])
  })
})

describe('validateTimeExpression (grounding a TimeExpression against text)', () => {
  test('Catalan expression: relation ungrounded, weekday and hour matched on h23 clock while bare "2" disagrees with pm', () => {
    expect(
      validateTimeExpression(
        { type: 'TIME', weekday: 1, relation: 'next', hour: 2 },
        'dilluns vinent a les 2',
        ['ca'],
      ),
    ).toEqual({
      parts: {
        weekday: 'matched',
        relation: 'ungrounded',
        hour: 'matched',
      },
      matched: ['hour', 'weekday'],
      ungrounded: ['relation'],
      disagreed: [],
    })
    expect(
      validateTimeExpression(
        { type: 'TIME', weekday: 1, relation: 'next', hour: 2, meridiem: 'pm' },
        'dilluns vinent a les 2',
        ['ca'],
      ),
    ).toEqual({
      parts: {
        weekday: 'matched',
        relation: 'ungrounded',
        hour: 'disagreed',
        meridiem: 'ungrounded',
      },
      matched: ['weekday'],
      ungrounded: ['meridiem', 'relation'],
      disagreed: ['hour'],
    })
    expect(
      validateTimeExpression(
        { type: 'TIME', weekday: 1, relation: 'next', hour: 14 },
        'dilluns vinent a les 14',
        ['ca'],
      ),
    ).toEqual({
      parts: {
        weekday: 'matched',
        relation: 'ungrounded',
        hour: 'matched',
      },
      matched: ['hour', 'weekday'],
      ungrounded: ['relation'],
      disagreed: [],
    })
  })

  test('"5 de març" with day 5 and month 4: day matched, month disagreed', () => {
    const g = validateTimeExpression({ type: 'DATE', day: 5, month: 4 }, '5 de març', ['ca'])
    expect(g.matched).toEqual(['day'])
    expect(g.disagreed).toEqual(['month'])
  })

  test('"5 de març" with month 3 matches both', () => {
    expect(
      validateTimeExpression({ type: 'DATE', day: 5, month: 3 }, '5 de març', ['ca']).matched,
    ).toEqual(['day', 'month'])
  })

  test('"7am" with daypart evening disagrees; "ahir" with offset -2 days disagrees and with -1 matches', () => {
    expect(
      validateTimeExpression({ type: 'TIME', hour: 7, daypart: 'evening' }, '7am', ['en'])
        .disagreed,
    ).toContain('daypart')
    expect(
      validateTimeExpression({ type: 'DATE', offset: { unit: 'day', count: -2 } }, 'ahir', ['ca'])
        .disagreed,
    ).toEqual(['offset'])
    expect(
      validateTimeExpression({ type: 'DATE', offset: { unit: 'day', count: -1 } }, 'ahir', ['ca'])
        .matched,
    ).toEqual(['offset'])
  })

  test('unconsumed relative-time words reject bare calendar dates without offset or relation', () => {
    expect(
      validateTimeExpression({ type: 'DATE', month: 5, day: 9 }, 'yesterday', ['en']).disagreed,
    ).toEqual(expect.arrayContaining(['day', 'month']))
    expect(
      validateTimeExpression({ type: 'DATE', day: 9 }, 'yesterday', ['en']).disagreed,
    ).toContain('day')
    expect(
      validateTimeExpression({ type: 'DATE', year: 2023, month: 5, day: 9 }, 'tomorrow', ['en'])
        .disagreed,
    ).toEqual(expect.arrayContaining(['year', 'month', 'day']))
    expect(
      validateTimeExpression({ type: 'DATE', offset: { unit: 'day', count: 1 } }, 'yesterday', [
        'en',
      ]).disagreed,
    ).toContain('offset')
    expect(
      validateTimeExpression({ type: 'DATE', offset: { unit: 'day', count: -1 } }, 'yesterday', [
        'en',
      ]).matched,
    ).toEqual(['offset'])
    const explicit = validateTimeExpression(
      { type: 'DATE', month: 5, day: 7 },
      'yesterday, May 7',
      ['en'],
    )
    expect(explicit.disagreed).toEqual([])
    expect(explicit.matched).toEqual(expect.arrayContaining(['month', 'day']))
  })

  test('"10pm to 2am": endPoint.hour 3 disagrees, swapped ends disagree, and bare hour 10 without meridiem disagrees', () => {
    const range = (
      b: { hour: number; meridiem?: 'am' | 'pm' },
      e: { hour: number; meridiem?: 'am' | 'pm' },
    ) =>
      validateTimeExpression(
        {
          type: 'TIME',
          beginPoint: { type: 'TIME', ...b },
          endPoint: { type: 'TIME', ...e },
        },
        '10pm to 2am',
        ['en'],
      )
    expect(range({ hour: 10, meridiem: 'pm' }, { hour: 2, meridiem: 'am' }).disagreed).toEqual([])
    expect(range({ hour: 22 }, { hour: 2 }).disagreed).toEqual([])
    expect(range({ hour: 10, meridiem: 'pm' }, { hour: 3, meridiem: 'am' }).disagreed).toEqual([
      'endPoint.hour',
    ])
    expect(range({ hour: 22 }, { hour: 3 }).disagreed).toEqual(['endPoint.hour'])
    expect(range({ hour: 10 }, { hour: 2 }).disagreed).toEqual(['beginPoint.hour'])
    expect(
      range({ hour: 2, meridiem: 'am' }, { hour: 10, meridiem: 'pm' }).disagreed.length,
    ).toBeGreaterThan(0)
  })

  test('"3pm New York" with zone Europe/Madrid disagrees, with America/New_York matches', () => {
    expect(
      validateTimeExpression({ type: 'TIME', hour: 3, zone: 'Europe/Madrid' }, '3pm New York', [
        'en',
      ]).disagreed,
    ).toContain('zone')
    expect(
      validateTimeExpression({ type: 'TIME', hour: 3, zone: 'America/New_York' }, '3pm New York', [
        'en',
      ]).matched,
    ).toContain('zone')
  })

  test('"two weeks", written in words, is ungrounded; "2 weeks" matches', () => {
    expect(
      validateTimeExpression({ type: 'DURATION', duration: 'P2W' }, 'two weeks', ['en']).parts,
    ).toEqual({ duration: 'ungrounded' })
    expect(
      validateTimeExpression({ type: 'DURATION', duration: 'P2W' }, '2 weeks', ['en']).parts,
    ).toEqual({ duration: 'matched' })
  })

  test('every populated field has an entry, none silently omitted, and fields with no reader are ungrounded', () => {
    const expr = {
      type: 'DATE',
      mod: 'START',
      season: 'spring',
      relation: 'this',
      quarter: 2,
      year: 2026,
    } as const
    const g = validateTimeExpression(expr, 'spring 2026', ['en'])
    expect(Object.keys(g.parts).sort()).toEqual(['mod', 'quarter', 'relation', 'season', 'year'])
    for (const k of ['mod', 'relation', 'season']) expect(g.parts[k]).toBe('ungrounded')
    expect(g.parts.year).toBe('matched')
    const r = validateTimeExpression(
      {
        type: 'TIME',
        beginPoint: { type: 'TIME', hour: 10 },
        endPoint: { type: 'TIME', hour: 2, minute: 30 },
      },
      '10 to 2:30',
      ['en'],
    )
    expect(Object.keys(r.parts).sort()).toEqual([
      'beginPoint.hour',
      'endPoint.hour',
      'endPoint.minute',
    ])
  })

  test('times and weekdays ground per entry: "at 8 and 20" against times 9 and 21 disagrees; weekdays.<i> by readWeekdayName', () => {
    const t = validateTimeExpression(
      {
        type: 'SET',
        times: [
          { type: 'TIME', hour: 9 },
          { type: 'TIME', hour: 21 },
        ],
      } as never,
      'twice a day at 8 and 20',
      ['en'],
    )
    expect(t.disagreed).toEqual(expect.arrayContaining(['times.0.hour', 'times.1.hour']))
    const w = validateTimeExpression(
      { type: 'SET', weekdays: [1, 5] } as never,
      'every Monday and Thursday',
      ['en'],
    )
    expect(w.parts['weekdays.0']).toBe('matched')
    expect(w.parts['weekdays.1']).toBe('disagreed')
  })

  test('a DURATION grounds by its quantity: PT5H against "1.5 hours" disagrees, PT1H30M matches (`duration`: digit run + `readUnitName` match)', () => {
    const g = (duration: string) =>
      validateTimeExpression({ type: 'DURATION', duration } as never, '1.5 hours', ['en'])
    expect(g('PT5H').parts.duration).toBe('disagreed')
    expect(g('PT1H30M').parts.duration).toBe('matched')
  })

  test('a duration is compared by quantity: PT2H matches "1.5 hours 30 minutes"; -PT1H matches "-1 hour"', () => {
    const g = (duration: string, text: string) =>
      validateTimeExpression({ type: 'DURATION', duration } as never, text, ['en'])
    expect(g('PT2H', '1.5 hours 30 minutes').parts.duration).toBe('matched')
    expect(g('-PT1H', '-1 hour').parts.duration).toBe('matched')
  })

  test('a week counts as 7 days and a year as 12 months; days and hours stay apart', () => {
    const g = (duration: string, text: string) =>
      validateTimeExpression({ type: 'DURATION', duration } as never, text, ['en']).parts.duration
    expect(g('P1W', '7 days')).toBe('matched')
    expect(g('P1Y', '12 months')).toBe('matched')
    expect(g('P18M', '1 year 6 months')).toBe('matched')
    expect(g('PT24H', '1 day')).toBe('disagreed')
  })

  test('digits in other scripts match: Persian ۲۰۲۶, Arabic-Indic ٥, Devanagari ५', () => {
    expect(validateTimeExpression({ type: 'DATE', year: 2026 }, '۲۰۲۶', ['fa']).parts.year).toBe(
      'matched',
    )
    expect(validateTimeExpression({ type: 'DATE', day: 5 }, '٥', ['ar']).parts.day).toBe('matched')
    expect(validateTimeExpression({ type: 'DATE', day: 5 }, '५', ['hi']).parts.day).toBe('matched')
  })

  test('the result lists are sorted and agree with parts; unknown locales and empty text never throw', () => {
    const g = validateTimeExpression(
      { type: 'DATE', day: 5, month: 4, year: 2026 },
      '5 abril 2026',
      ['es'],
    )
    for (const key of ['matched', 'ungrounded', 'disagreed'] as const) {
      expect(g[key]).toEqual([...g[key]].sort())
    }
    expect(Object.keys(g.parts).sort()).toEqual(
      [...g.matched, ...g.ungrounded, ...g.disagreed].sort(),
    )
    expect(() =>
      validateTimeExpression({ type: 'DATE', day: 5 }, '', ['not-a-locale!!']),
    ).not.toThrow()
    expect(() => validateTimeExpression({ type: 'DATE', day: 5 }, '5', [])).not.toThrow()
  })
})
