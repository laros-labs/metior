import { describe, expect, test } from 'bun:test'
import { convert } from '@laros/metior/amounts'
import type { Amount } from '@laros/metior/amounts'
import { divRatios, formatDec, mul, round, toDec } from '@laros/metior/decimal'
import { fromBase, readUnit, toBase } from '@laros/metior/units'
import { asRat } from '../intl-tables.ts'
import {
  createEvaluator,
  dimensionText,
  eqR,
  mulR,
  powR,
  rat,
  ratOfText,
  readFunctionalCases,
  readTable,
  type Rat,
} from '../ucum-table.ts'
import { checkRows, type Miss } from './rows.ts'

const table = readTable()
const evaluator = createEvaluator(table)
const atomCodes = new Set([...table.units.map((u) => u.code), ...table.baseUnits])
const allCodes = [...table.baseUnits, ...table.units.map((u) => u.code)]
const metricCodes = [
  ...table.baseUnits,
  ...table.units.filter((u) => u.isMetric).map((u) => u.code),
]
const pt = (value: string, unit: string): Amount => ({ magnitude: { kind: 'point', value }, unit })
const valueOf = (a: Amount | null): string | null =>
  a && a.magnitude.kind === 'point' ? a.magnitude.value : null
const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })
const CELSIUS_K = ratOfText('273.15')

describe('UCUM table: the table itself', () => {
  test('UCUM 2.2: 305 units, 7 base units, 24 prefixes, none of r, q, R, Q', () => {
    expect(table.units).toHaveLength(305)
    expect(table.baseUnits).toEqual(['m', 's', 'g', 'rad', 'K', 'C', 'cd'])
    expect(table.prefixes).toHaveLength(24)
    for (const q of ['r', 'q', 'R', 'Q'])
      expect(table.prefixes.some((p) => p.code === q)).toBe(false)
  })

  test('the table names exactly the special functions the spec lists', () => {
    const names = new Set(table.units.map((u) => u.fn).filter(Boolean))
    expect([...names].sort()).toEqual(
      [
        'Cel',
        'degF',
        'degRe',
        'pH',
        'ln',
        'lg',
        'lgTimes2',
        'ld',
        'sqrt',
        'tanTimes100',
        '100tan',
        'hpX',
        'hpC',
        'hpM',
        'hpQ',
      ].sort(),
    )
  })
})

// UCUM § 43 (special functions) and § 11, § 22: every unit of the table, alone.
checkRows(
  'ucum-units',
  allCodes,
  (c) => c,
  ['Cel', '[degF]', '[degRe]', '[pH]', '[mesh_i]', '[ft_us]', '[IU]', 'B[SPL]', "[p'diop]", 'rad'],
  (code) => {
    const got = readUnit(code)
    if (!got)
      return miss('a unit', 'null', 'UCUM ucum-essence.xml: every unit the table defines reads')
    const u = table.units.find((x) => x.code === code)
    if (!u) return null
    if (u.isSpecial) {
      const converts = u.fn === 'Cel' || u.fn === 'degF' || u.fn === 'degRe'
      if (got.kind !== (converts ? 'offset' : 'oneUnit'))
        return miss(converts ? 'offset' : 'oneUnit', got.kind, `UCUM § 43 function ${u.fn}`)
      if (converts) {
        if (got.dimension !== 'K') return miss('K', got.dimension, `UCUM § 43 ${u.fn}`)
        const zero = asRat(toBase(toDec('0'), got))
        const want = u.fn === 'degF' ? rat(45967n, 180n) : CELSIUS_K
        if (!eqR(zero, want))
          return miss(
            `${want.n}/${want.d} K`,
            `${zero.n}/${zero.d} K`,
            `UCUM § 43 ${u.fn}: 0 lies at its definition`,
          )
        if (!eqR(asRat(fromBase(toBase(toDec('0'), got), got)), rat(0n)))
          return miss('0', 'not 0', 'UCUM § 43 round trip')
      }
      return null
    }
    if (u.isArbitrary)
      return got.kind === 'oneUnit' ? null : miss('oneUnit', got.kind, 'UCUM § 24 arbitrary units')
    const want = evaluator.atom(code)
    if (!want) return miss('an evaluable definition', 'none', 'UCUM ucum-essence.xml')
    if (got.kind !== 'ratio') return miss('ratio', got.kind, 'UCUM § 11')
    if (got.dimension !== dimensionText(want.dim))
      return miss(dimensionText(want.dim), got.dimension, 'UCUM § 4 base-unit exponents')
    const f = asRat(got.factor)
    if (!eqR(f, want.factor))
      return miss(
        `${want.factor.n}/${want.factor.d}`,
        `${f.n}/${f.d}`,
        'UCUM the product of the table’s definitions',
      )
    return null
  },
)

// UCUM § 11 ■1: a prefix on a metric unit atom; § 22 ■4–■5 for an offset.
const prefixRows = metricCodes.flatMap((code) =>
  table.prefixes
    .filter((p) => !atomCodes.has(p.code + code))
    .map((p) => ({ code, prefix: p.code, value: p.value })),
)
checkRows(
  'ucum-prefixes',
  prefixRows,
  (r) => r.prefix + r.code,
  ['fCel', 'mCel', 'kg', 'as', 'km', 'uCel', 'Ym', 'ym'],
  ({ code, prefix, value }) => {
    const plain = readUnit(code)!
    const got = readUnit(prefix + code)
    if (!got) return miss('a unit', 'null', 'UCUM § 11 ■1: a prefix on a metric atom')
    if (got.kind !== plain.kind) return miss(plain.kind, got.kind, 'UCUM § 22 ■4')
    if (plain.kind === 'oneUnit') return null
    if (got.dimension !== plain.dimension)
      return miss(plain.dimension, got.dimension, 'UCUM § 22 ■4: a prefix keeps the dimension')
    const power = ratOfText(value)
    if (!eqR(asRat(got.factor), mulR(asRat(plain.factor), power)))
      return miss('prefix × factor', 'another', 'UCUM prefix table')
    if (!eqR(asRat(got.offset), mulR(asRat(plain.offset), powR(power, -1))))
      return miss('offset ÷ prefix', 'another', 'UCUM § 22 ■5')
    if (
      plain.kind === 'offset' &&
      !eqR(asRat(toBase(toDec('0'), got)), asRat(toBase(toDec('0'), plain)))
    ) {
      return miss('the same zero', 'another zero', 'UCUM § 22 ■4–■5')
    }
    return null
  },
)

// UCUM § 22 ■3: a number factor on any unit, special ones included.
const numberRows = allCodes.flatMap((code) =>
  [`2.${code}`, `${code}.2`].map((text) => ({ code, text })),
)
checkRows(
  'ucum-number-factors',
  numberRows,
  (r) => r.text,
  ['2.Cel', 'Cel.2', '2.[degF]', '2.[pH]', '2.B'],
  ({ code, text }) => {
    const plain = readUnit(code)!
    const got = readUnit(text)
    if (!got)
      return miss(
        'a unit',
        'null',
        'UCUM § 22 ■3: special units may be scaled through an arbitrary numeric factor',
      )
    if (got.kind !== plain.kind) return miss(plain.kind, got.kind, 'UCUM § 22 ■4')
    if (plain.kind === 'oneUnit') return null
    if (got.dimension !== plain.dimension)
      return miss(plain.dimension, got.dimension, 'UCUM § 22 ■4')
    if (!eqR(asRat(got.factor), mulR(asRat(plain.factor), rat(2n))))
      return miss('2 × factor', 'another', 'UCUM § 22 ■4')
    if (!eqR(asRat(got.offset), mulR(asRat(plain.offset), rat(1n, 2n))))
      return miss('offset ÷ 2', 'another', 'UCUM § 22 ■5')
    return null
  },
)

// UCUM § 22 ■1: a special unit takes part in no other algebra.
const algebraRows = table.units
  .filter((u) => u.isSpecial)
  .flatMap((u) => [
    `${u.code}/h`,
    `${u.code}2`,
    `${u.code}/2`,
    `${u.code}.m`,
    `m.${u.code}`,
    `1/${u.code}`,
  ])
checkRows(
  'ucum-special-algebra',
  algebraRows,
  (t) => t,
  ['Cel/h', 'Cel2', 'Cel/2', '[pH]/h', 'B[SPL].m', '[degF].m'],
  (text) =>
    readUnit(text) === null
      ? null
      : miss(
          'null',
          'a unit',
          'UCUM § 22 ■1: special units cannot take part in any algebraic operations',
        ),
)

// Non-metric atoms take no prefix (UCUM § 11 ■1).
const nonMetric = table.units
  .filter((u) => !u.isMetric)
  .flatMap((u) => ['k', 'm', 'n', 'p', 'y'].map((p) => p + u.code))
  .filter((c) => !atomCodes.has(c))
checkRows(
  'ucum-nonmetric',
  nonMetric,
  (c) => c,
  ['p[degF]', 'y[degRe]', 'k[pH]'],
  (code) =>
    readUnit(code) === null
      ? null
      : miss(
          'null',
          'a unit',
          'UCUM § 11 ■1: only metric unit atoms may be combined with a prefix',
        ),
)

/** Half a unit of the last written place of a decimal text. */
const halfPlace = (text: string): Rat => {
  const m = /^-?\d+(?:\.(\d+))?(?:e(-?\d+))?$/i.exec(text.trim())!
  const exp = (m[2] ? Number(m[2]) : 0) - (m[1]?.length ?? 0)
  return exp >= 0 ? rat(10n ** BigInt(exp), 2n) : rat(1n, 2n * 10n ** BigInt(-exp))
}
const within = (got: string, want: string, tol: Rat): boolean => {
  const a = ratOfText(got)
  const b = ratOfText(want)
  const n = a.n * b.d - b.n * a.d
  return (n < 0n ? -n : n) * tol.d <= tol.n * (a.d * b.d)
}
const maxR = (a: Rat, b: Rat): Rat => (a.n * b.d >= b.n * a.d ? a : b)

// UCUM's functional tests (EPL 1.0): validation, conversion, multiplication and division.
type Func = {
  key: string
  kind: 'validation' | 'conversion' | 'multiplication' | 'division'
  a: Record<string, string>
}
const funcRows: Func[] = (
  ['validation', 'conversion', 'multiplication', 'division'] as const
).flatMap((kind) =>
  readFunctionalCases(kind).map((c) => ({
    key: `${kind} ${c.id}${kind === 'validation' ? ` ${c.attrs.unit}` : ''}`,
    kind,
    a: c.attrs,
  })),
)
checkRows(
  'ucum-functional',
  funcRows,
  (r) => r.key,
  ['conversion 3-122', 'conversion 3-128', 'validation 1-257 Cel', 'division 4-103'],
  ({ kind, a }) => {
    const source = 'UCUM functional tests'
    if (kind === 'validation') {
      const valid = readUnit(a.unit!) !== null
      return valid === (a.valid === 'true')
        ? null
        : miss(`valid=${a.valid}`, `valid=${valid}`, source)
    }
    if (kind === 'conversion') {
      const out = convert(pt(a.value!, a.srcUnit!), a.dstUnit!)
      const got = valueOf(out)
      if (
        got === null ||
        !within(got, a.outcome!, maxR(halfPlace(a.outcome!), halfPlace(a.value!)))
      )
        return miss(a.outcome!, String(got), source)
      const padded = (a.value!.includes('.') ? a.value! : `${a.value}.`) + '0'.repeat(40)
      const fine = valueOf(convert(pt(padded, a.srcUnit!), a.dstUnit!))
      return fine !== null && within(fine, a.outcome!, halfPlace(a.outcome!))
        ? null
        : miss(a.outcome!, `${fine} (input to 40 more places)`, source)
    }
    if (kind === 'multiplication') {
      const got = valueOf(
        convert(pt(formatDec(mul(toDec(a.v1!), toDec(a.v2!))), `(${a.u1}).(${a.u2})`), a.uRes!),
      )
      return got !== null && within(got, a.vRes!, halfPlace(a.vRes!))
        ? null
        : miss(a.vRes!, String(got), source)
    }
    const q = formatDec(round(divRatios(toDec(a.v1!), toDec(a.v2!)), 40, 'halfAway'), 40)
    const got = valueOf(convert(pt(q, `(${a.u1})/(${a.u2})`), a.uRes || '1'))
    return got !== null && within(got, a.vRes!, halfPlace(a.vRes!))
      ? null
      : miss(a.vRes!, String(got), source)
  },
)

void expect
