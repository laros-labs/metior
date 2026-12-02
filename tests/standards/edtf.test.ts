import { describe, expect, test } from 'bun:test'
import {
  effectiveSpan,
  formatEdtf,
  parseEdtf,
  parseInstant,
  sameValue,
  TimeError,
} from '@laros/metior/time'
import type { TimeValue } from '@laros/metior/time'
import { checkRows, type Miss } from './rows.ts'

const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })
const instantOf = (text: string | null) => (text === null ? null : parseInstant(text, 'UTC'))
const errorCode = (fn: () => unknown): string => {
  try {
    fn()
  } catch (e) {
    return e instanceof TimeError ? e.code : `not a TimeError: ${String(e)}`
  }
  return 'no error'
}

type Row = {
  text: string
  level: 0 | 1 | 2
  /** The period it covers, [start, end) as dates or instants read on UTC, null for an open end; absent when the year lies past Temporal's range */
  span?: [string | null, string | null]
  match?: Record<string, unknown>
  /** An EDTF text it is the same value as */
  sameAs?: string
}

// Library of Congress EDTF specification (https://www.loc.gov/standards/datetime/), levels 0 to 2 (supported subset).
const rows: Row[] = [
  {
    level: 0,
    text: '1985-04-12',
    span: ['1985-04-12', '1985-04-13'],
    match: { kind: 'point', precision: 'day' },
  },
  {
    level: 0,
    text: '1985-04',
    span: ['1985-04-01', '1985-05-01'],
    match: { kind: 'point', precision: 'month' },
  },
  {
    level: 0,
    text: '1985',
    span: ['1985-01-01', '1986-01-01'],
    match: { kind: 'point', precision: 'year' },
  },
  {
    level: 0,
    text: '1985-04-12T23:20:30Z',
    span: ['1985-04-12T23:20:30Z', '1985-04-12T23:20:31Z'],
    match: { precision: 'second' },
  },
  {
    level: 0,
    text: '1985-04-12T23:20:30-04',
    span: ['1985-04-13T03:20:30Z', '1985-04-13T03:20:31Z'],
    match: { precision: 'second', zone: '-04:00' },
  },
  {
    level: 0,
    text: '1985-04-12T23:20:30+04:30',
    span: ['1985-04-12T18:50:30Z', '1985-04-12T18:50:31Z'],
    match: { precision: 'second', zone: '+04:30' },
  },
  { level: 0, text: '1964/2008', span: ['1964-01-01', '2009-01-01'], match: { kind: 'interval' } },
  {
    level: 0,
    text: '2004-06/2006-08',
    span: ['2004-06-01', '2006-09-01'],
    match: { kind: 'interval' },
  },
  {
    level: 0,
    text: '2004-02-01/2005-02-08',
    span: ['2004-02-01', '2005-02-09'],
    match: { kind: 'interval' },
  },
  {
    level: 0,
    text: '2004-02-01/2005-02',
    span: ['2004-02-01', '2005-03-01'],
    match: { kind: 'interval' },
  },
  {
    level: 0,
    text: '2004-02-01/2005',
    span: ['2004-02-01', '2006-01-01'],
    match: { kind: 'interval' },
  },
  {
    level: 0,
    text: '2005/2006-02',
    span: ['2005-01-01', '2006-03-01'],
    match: { kind: 'interval' },
  },
  { level: 1, text: 'Y170000002', match: { kind: 'point', precision: 'year' } },
  { level: 1, text: 'Y-170000002', match: { kind: 'point', precision: 'year' } },
  {
    level: 1,
    text: '2001-21',
    span: ['2001-03-01', '2001-06-01'],
    match: { precision: 'season', at: '2001-21' },
  },
  {
    level: 1,
    text: '2004-06~',
    span: ['2004-06-01', '2004-09-01'],
    match: { precision: 'month', approx: true },
  },
  { level: 1, text: '1985-04-12/..', span: ['1985-04-12', null], match: { kind: 'interval' } },
  { level: 1, text: '1985-04/..', span: ['1985-04-01', null], match: { kind: 'interval' } },
  { level: 1, text: '1985/..', span: ['1985-01-01', null], match: { kind: 'interval' } },
  { level: 1, text: '../1985-04-12', span: [null, '1985-04-13'], match: { kind: 'interval' } },
  { level: 1, text: '../1985-04', span: [null, '1985-05-01'], match: { kind: 'interval' } },
  { level: 1, text: '../1985', span: [null, '1986-01-01'], match: { kind: 'interval' } },
  {
    level: 1,
    text: '-1985',
    span: ['-001985-01-01', '-001984-01-01'],
    match: { kind: 'point', precision: 'year' },
  },
  { level: 2, text: 'Y-17E7', match: { kind: 'point', precision: 'year' }, sameAs: 'Y-170000000' },
  { level: 2, text: '1950S2', match: { kind: 'point', precision: 'year', sigDigits: 2 } },
  { level: 2, text: 'Y171010000S3', match: { kind: 'point', precision: 'year', sigDigits: 3 } },
  { level: 2, text: 'Y3388E2S3', match: { kind: 'point', precision: 'year', sigDigits: 3 } },
  // Sub-year groupings 21 to 41 (EDTF Seasons, Quarters, Quadrimesters, Semesters): [start, end) months of 2001
  ...(
    [
      [22, '2001-06-01', '2001-09-01'],
      [23, '2001-09-01', '2001-12-01'],
      [24, '2001-12-01', '2002-03-01'],
      [25, '2001-03-01', '2001-06-01'],
      [26, '2001-06-01', '2001-09-01'],
      [27, '2001-09-01', '2001-12-01'],
      [28, '2001-12-01', '2002-03-01'],
      [29, '2001-09-01', '2001-12-01'],
      [30, '2001-12-01', '2002-03-01'],
      [31, '2001-03-01', '2001-06-01'],
      [32, '2001-06-01', '2001-09-01'],
      [33, '2001-01-01', '2001-04-01'],
      [34, '2001-04-01', '2001-07-01'],
      [35, '2001-07-01', '2001-10-01'],
      [36, '2001-10-01', '2002-01-01'],
      [37, '2001-01-01', '2001-05-01'],
      [38, '2001-05-01', '2001-09-01'],
      [39, '2001-09-01', '2002-01-01'],
      [40, '2001-01-01', '2001-07-01'],
      [41, '2001-07-01', '2002-01-01'],
    ] as const
  ).map(([code, from, to]): Row => ({ level: 2, text: `2001-${code}`, span: [from, to] })),
]

checkRows(
  'edtf-read',
  rows,
  (r) => r.text,
  ['2001-25', '2001-32', '2001-37', '2001-41', '1985-04-12T23:20:30-04', 'Y-17E7'],
  (row) => {
    const source = `EDTF level ${row.level} (loc.gov/standards/datetime)`
    let v1: TimeValue
    try {
      v1 = parseEdtf(row.text)
    } catch (e) {
      return miss('a time', String(e), source)
    }
    if (row.match) {
      for (const [k, want] of Object.entries(row.match)) {
        const got = (v1 as Record<string, unknown>)[k]
        if (got !== want) return miss(`${k} = ${String(want)}`, `${k} = ${String(got)}`, source)
      }
    }
    if (row.span && v1.kind !== 'partial') {
      const span = effectiveSpan(v1, 'UTC')
      const [from, to] = row.span
      const a = instantOf(from)
      const b = instantOf(to)
      if (
        JSON.stringify(span.start, (_, x) => (typeof x === 'bigint' ? String(x) : x)) !==
        JSON.stringify(a, (_, x) => (typeof x === 'bigint' ? String(x) : x))
      )
        return miss(
          `start ${from}`,
          `start ${JSON.stringify(span.start, (_, x) => (typeof x === 'bigint' ? String(x) : x))}`,
          source,
        )
      if (
        JSON.stringify(span.end, (_, x) => (typeof x === 'bigint' ? String(x) : x)) !==
        JSON.stringify(b, (_, x) => (typeof x === 'bigint' ? String(x) : x))
      )
        return miss(
          `end ${to}`,
          `end ${JSON.stringify(span.end, (_, x) => (typeof x === 'bigint' ? String(x) : x))}`,
          source,
        )
    }
    const v2 = parseEdtf(formatEdtf(v1))
    if (!sameValue(v1, v2))
      return miss(
        'the same value after formatEdtf and parseEdtf',
        `${formatEdtf(v1)} → ${formatEdtf(v2)}`,
        source,
      )
    if (row.sameAs && !sameValue(v1, parseEdtf(row.sameAs)))
      return miss(`the same value as ${row.sameAs}`, 'another value', source)
    return null
  },
)

// Expected errors/exclusions for the remaining EDTF specification examples: missing_zone, and excluded levels/forms.
type Refusal = { text: string; code: string; why: string }
const refusals: Refusal[] = [
  {
    text: '1985-04-12T23:20:30',
    code: 'missing_zone',
    why: 'a time finer than a day with neither an offset nor a zone',
  },
  { text: '1984?', code: 'invalid_value', why: '`?` is cut' },
  { text: '2004-06-11?', code: 'invalid_value', why: '`?` is cut' },
  { text: '1984%', code: 'invalid_value', why: '`%` is cut' },
  { text: '2004-06-11%', code: 'invalid_value', why: '`%` is cut' },
  { text: '1984?~', code: 'invalid_value', why: '`?` and `~` together are cut' },
  { text: '201X', code: 'invalid_value', why: 'masked digits are cut' },
  { text: '20XX', code: 'invalid_value', why: 'masked digits are cut' },
  { text: '2004-XX', code: 'invalid_value', why: 'masked digits are cut' },
  { text: '1985-04-XX', code: 'invalid_value', why: 'masked digits are cut' },
  { text: '1985/', code: 'invalid_value', why: 'unknown end is cut' },
  { text: '/1985', code: 'invalid_value', why: 'unknown start is cut' },
  { text: '1985-04-12/', code: 'invalid_value', why: 'unknown end is cut' },
  { text: '/1985-04-12', code: 'invalid_value', why: 'unknown start is cut' },
  { text: '2004-06~-11', code: 'invalid_value', why: 'a qualifier on one part is cut' },
  { text: '?2004-06-~11', code: 'invalid_value', why: 'a qualifier on one part is cut' },
  { text: '[1667,1668,1670..1672]', code: 'invalid_value', why: 'a set is cut' },
  { text: '{1667,1670..1672}', code: 'invalid_value', why: 'a list is cut' },
  {
    text: '2004-06-XX/2004-07-03',
    code: 'invalid_value',
    why: 'a level 2 interval of masked digits is cut',
  },
  {
    text: '2004-06-11%/2004-07-03?',
    code: 'invalid_value',
    why: 'a level 2 interval of uncertain ends is cut',
  },
]
checkRows(
  'edtf-cuts',
  refusals,
  (r) => r.text,
  ['1985-04-12T23:20:30', '1985/', '2004-06~-11'],
  (r) => {
    const code = errorCode(() => parseEdtf(r.text))
    return code === r.code ? null : miss(r.code, code, `EDTF excluded form (${r.why})`)
  },
)

describe('EDTF: spelled-out forms of the standard', () => {
  test('-04 is written -04:00 and is the same value as the -04:00 text', () => {
    expect(
      sameValue(parseEdtf('1985-04-12T23:20:30-04'), parseEdtf('1985-04-12T23:20:30-04:00')),
    ).toBe(true)
  })
})
