import { describe, expect, test } from 'bun:test'
import {
  readDayPeriod,
  readEraName,
  readMarks,
  readRelativeTime,
  readUnitName,
} from '@laros/metior/grounding'
import type { DayPeriodReading } from '@laros/metior/grounding'
import {
  dateLocales,
  foldName,
  intlUnitNames,
  numberLocales,
  relativeLocales,
  SANCTIONED,
  sameUnit,
} from '../intl-tables.ts'
import { checkRows, type Miss } from './rows.ts'

const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })
const BASE_PINS = ['en', 'es', 'ca', 'hi']
const RTL = ['fa', 'ar', 'ar-EG', 'he', 'ur', 'ps']

// ECMA-402 NumberFormat; CLDR TR35 (Numbers) and UAX #9 for bidirectional marks.
const VALUES = [-1234.5, 0.25, 1234567.891, 12, 1234, 1e6, -0.5]
checkRows(
  'intl-marks',
  numberLocales(),
  (l) => l,
  [...BASE_PINS, ...RTL],
  (loc) => {
    const nf = new Intl.NumberFormat(loc, { maximumFractionDigits: 3 })
    for (const v of VALUES) {
      const text = nf.format(v)
      const got = readMarks(text)
      if (!got || !got.readings.includes(String(v))) {
        return miss(
          String(v),
          JSON.stringify(got),
          `ECMA-402 Intl.NumberFormat ${loc} wrote ${JSON.stringify(text)}; CLDR TR35 Numbers`,
        )
      }
    }
    return null
  },
)

// Each sanctioned unit for each name Intl writes for it, and never one Intl does not.
const longSingular = (unit: string): string =>
  new Intl.NumberFormat('en', { style: 'unit', unit, unitDisplay: 'long' })
    .formatToParts(1)
    .filter((p) => p.type === 'unit')
    .map((p) => p.value)
    .join('')
const refCodes = new Map(
  SANCTIONED.map((u) => [u, readUnitName(foldName(longSingular(u), 'en'), ['en'])]),
)
checkRows(
  'intl-unit-names',
  numberLocales(),
  (l) => l,
  [...BASE_PINS, 'fr', 'lt', 'ru', ...RTL],
  (loc) => {
    const names = new Map(SANCTIONED.map((u) => [u, intlUnitNames(u, loc)]))
    const seen = new Set<string>()
    for (const unit of SANCTIONED) {
      // A bare Intl name also matches with one trailing dot, since a dot may end a sentence
      const texts = [...names.get(unit)!].flatMap((n) => (n.endsWith('.') ? [n] : [n, `${n}.`]))
      for (const name of texts) {
        if (seen.has(name)) continue
        seen.add(name)
        const bare = name.endsWith('.') ? name.slice(0, -1) : null
        const owners = SANCTIONED.filter(
          (u) => names.get(u)!.has(name) || (bare !== null && names.get(u)!.has(bare)),
        )
        const got = readUnitName(name, [loc])
        const source = `ECMA-402 Intl.NumberFormat unit names in ${loc} (readUnitName)`
        for (const code of got) {
          const ok = owners.some((u) => refCodes.get(u)!.some((r) => sameUnit(r, code)))
          if (!ok)
            return miss(`only ${owners.join(', ')}`, `${code} for ${JSON.stringify(name)}`, source)
        }
        for (const u of owners) {
          if (!got.some((c) => refCodes.get(u)!.some((r) => sameUnit(r, c)))) {
            return miss(`${u} for ${JSON.stringify(name)}`, JSON.stringify(got), source)
          }
        }
      }
    }
    return null
  },
)

type Rel = {
  key: string
  loc: string
  numeric: 'auto' | 'always'
  style: 'long' | 'short' | 'narrow'
}
const relRows: Rel[] = relativeLocales().flatMap((loc) =>
  (['auto', 'always'] as const).flatMap((numeric) =>
    (['long', 'short', 'narrow'] as const).map((style) => ({
      key: `${loc} ${numeric} ${style}`,
      loc,
      numeric,
      style,
    })),
  ),
)
const UNITS = ['second', 'minute', 'hour', 'day', 'week', 'month', 'quarter', 'year'] as const
// Relative time and collision readings across Intl locales.
checkRows(
  'intl-relative-time',
  relRows,
  (r) => r.key,
  [
    'hi auto long',
    'es auto long',
    'ca auto long',
    'en auto long',
    'en always short',
    'ar always narrow',
  ],
  ({ loc, numeric, style }) => {
    const rtf = new Intl.RelativeTimeFormat(loc, { numeric, style })
    const byText = new Map<string, Set<string>>()
    for (const unit of UNITS) {
      for (let count = -10; count <= 10; count++) {
        const text = rtf.format(count, unit)
        const key = foldName(text, loc)
        if (!byText.has(key)) byText.set(key, new Set())
        byText.get(key)!.add(`${unit}|${count}`)
      }
    }
    for (const [text, pairs] of byText) {
      const got = readRelativeTime(text, [loc])
      for (const p of pairs) {
        const [unit, count] = p.split('|')
        if (!got.some((r) => r.unit === unit && r.count === Number(count))) {
          return miss(
            `{ unit: ${unit}, count: ${count} }`,
            JSON.stringify(got),
            `ECMA-402 Intl.RelativeTimeFormat ${loc} ${numeric} ${style} wrote ${JSON.stringify(text)}`,
          )
        }
      }
    }
    return null
  },
)

const covers = (r: DayPeriodReading, minute: number): boolean =>
  r.startMinute <= r.endMinute
    ? minute >= r.startMinute && minute < r.endMinute
    : minute >= r.startMinute || minute < r.endMinute
const probes = (): { minute: number; date: Date }[] => [
  ...Array.from({ length: 24 }, (_, h) => ({
    minute: h * 60,
    date: new Date(Date.UTC(2026, 0, 15, h, 0)),
  })),
  { minute: 1, date: new Date(Date.UTC(2026, 0, 15, 0, 1)) },
  { minute: 721, date: new Date(Date.UTC(2026, 0, 15, 12, 1)) },
]
/** The names Intl writes at a date; `standalone` adds the `{ dayPeriod }` form, which is checked separately from the h:mm dayPeriod span. */
const dayPeriodTexts = (loc: string, date: Date, standalone = true): string[] => {
  const texts: string[] = []
  const find = (opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(loc, { ...opts, timeZone: 'UTC' })
      .formatToParts(date)
      .find((p) => p.type === 'dayPeriod')?.value
  for (const style of ['long', 'short', 'narrow'] as const) {
    texts.push(
      standalone ? (find({ dayPeriod: style }) ?? '') : '',
      find({ hour: 'numeric', minute: '2-digit', hourCycle: 'h12', dayPeriod: style }) ?? '',
    )
  }
  texts.push(find({ hour: 'numeric', hourCycle: 'h12' }) ?? '')
  return texts.filter(Boolean)
}
// Day-period and era round trips across Intl locales.
checkRows(
  'intl-day-period',
  dateLocales(),
  (l) => l,
  [...BASE_PINS, 'ja', 'ar'],
  (loc) => {
    for (const { minute, date } of probes()) {
      // A span is the run of minutes sharing the same emitted dayPeriod in h:mm format, so en "noon" is [720, 721): stand-alone name checked at hour probes, not at 12:01
      for (const text of dayPeriodTexts(loc, date, minute % 60 === 0)) {
        const got = readDayPeriod(text, [loc])
        if (!got.some((r) => covers(r, minute))) {
          return miss(
            `a reading covering minute ${minute}`,
            JSON.stringify(got),
            `ECMA-402 Intl.DateTimeFormat ${loc} dayPeriod ${JSON.stringify(text)} at probe ${minute}`,
          )
        }
      }
    }
    return null
  },
)

const bce = new Date(0)
bce.setUTCFullYear(-100, 5, 15)
const ce = new Date(Date.UTC(2026, 5, 15))
checkRows(
  'intl-era',
  dateLocales(),
  (l) => l,
  [...BASE_PINS, 'ja', 'ar'],
  (loc) => {
    for (const style of ['long', 'short', 'narrow'] as const) {
      for (const [date, want] of [
        [bce, 'bce'],
        [ce, 'ce'],
      ] as const) {
        const era = new Intl.DateTimeFormat(loc, {
          era: style,
          year: 'numeric',
          calendar: 'gregory',
          timeZone: 'UTC',
        })
          .formatToParts(date)
          .find((p) => p.type === 'era')
        if (era && !readEraName(era.value, [loc]).includes(want)) {
          return miss(
            want,
            JSON.stringify(readEraName(era.value, [loc])),
            `ECMA-402 Intl.DateTimeFormat ${loc} era ${style} wrote ${JSON.stringify(era.value)}`,
          )
        }
      }
    }
    return null
  },
)

describe('the Intl grids have tables to run', () => {
  test('the host knows a hundred locales or more, and the right-to-left ones the spec pins', () => {
    expect(numberLocales().length).toBeGreaterThan(100)
    for (const l of RTL) expect(numberLocales()).toContain(l)
  })
})
