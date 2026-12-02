import { readUnitName } from '@laros/metior/grounding'
import { toDec } from '@laros/metior/decimal'
import { readUnit, toBase } from '@laros/metior/units'
import { asRat, intlUnitNames, SANCTIONED } from '../intl-tables.ts'
import { eqR, rat, ratOfText } from '../ucum-table.ts'
import { checkRows, type Miss } from './rows.ts'

const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })

/** CLDR units.xml (release-47, common/supplemental): the factor to the unit's base, exact (`ft_to_m` 0.3048, `lb_to_kg` 0.45359237, `gal_to_m3` 231 in³). */
const CLDR: Record<string, { base: string; factor: string }> = {
  millimeter: { base: 'm', factor: '0.001' },
  centimeter: { base: 'm', factor: '0.01' },
  meter: { base: 'm', factor: '1' },
  kilometer: { base: 'm', factor: '1000' },
  inch: { base: 'm', factor: '0.0254' },
  foot: { base: 'm', factor: '0.3048' },
  yard: { base: 'm', factor: '0.9144' },
  mile: { base: 'm', factor: '1609.344' },
  'mile-scandinavian': { base: 'm', factor: '10000' },
  hectare: { base: 'm2', factor: '10000' },
  acre: { base: 'm2', factor: '4046.8564224' },
  milliliter: { base: 'm3', factor: '0.000001' },
  liter: { base: 'm3', factor: '0.001' },
  gallon: { base: 'm3', factor: '0.003785411784' },
  'fluid-ounce': { base: 'm3', factor: '0.0000295735295625' },
  gram: { base: 'kg', factor: '0.001' },
  kilogram: { base: 'kg', factor: '1' },
  ounce: { base: 'kg', factor: '0.028349523125' },
  pound: { base: 'kg', factor: '0.45359237' },
  stone: { base: 'kg', factor: '6.35029318' },
  nanosecond: { base: 's', factor: '0.000000001' },
  microsecond: { base: 's', factor: '0.000001' },
  millisecond: { base: 's', factor: '0.001' },
  second: { base: 's', factor: '1' },
  minute: { base: 's', factor: '60' },
  hour: { base: 's', factor: '3600' },
  day: { base: 's', factor: '86400' },
  week: { base: 's', factor: '604800' },
  bit: { base: 'bit', factor: '1' },
  byte: { base: 'bit', factor: '8' },
  kilobit: { base: 'bit', factor: '1000' },
  megabit: { base: 'bit', factor: '1000000' },
  gigabit: { base: 'bit', factor: '1000000000' },
  terabit: { base: 'bit', factor: '1000000000000' },
  kilobyte: { base: 'bit', factor: '8000' },
  megabyte: { base: 'bit', factor: '8000000' },
  gigabyte: { base: 'bit', factor: '8000000000' },
  terabyte: { base: 'bit', factor: '8000000000000' },
  petabyte: { base: 'bit', factor: '8000000000000000' },
}
const rows = SANCTIONED.map((unit) => ({ unit }))

// Every unit Intl lists converts to its base at UCUM's factor.
checkRows(
  'cldr-units',
  rows,
  (r) => r.unit,
  ['acre', 'month', 'year', 'celsius', 'fahrenheit', 'mile-scandinavian'],
  ({ unit }) => {
    const longName =
      [...intlUnitNames(unit, 'en')]
        .filter((n) => !n.endsWith('.'))
        .sort((a, b) => b.length - a.length)[0] ?? unit
    const source = `CLDR units.xml convertUnit source='${unit}'`
    const codes = readUnitName(longName, ['en'])
    if (codes.length === 0) return miss('a UCUM code', `[] for ${longName}`, source)
    if (unit === 'month' || unit === 'year') {
      const a = readUnit('a')!
      const mo = readUnit('mo')!
      const fa = asRat(a.factor)
      const fm = asRat(mo.factor)
      if (!codes.some((c) => c === 'a' || c === 'mo'))
        return miss('a or mo', codes.join(','), source)
      return eqR(fm, rat(fa.n, fa.d * 12n))
        ? null
        : miss('mo = a / 12', 'another', 'CLDR units.xml: month is 1/12 year')
    }
    if (unit === 'celsius' || unit === 'fahrenheit') {
      const want = unit === 'celsius' ? ratOfText('273.15') : rat(229835n, 900n)
      const ok = codes.some((c) => {
        const u = readUnit(c)
        return u !== null && u.kind === 'offset' && eqR(asRat(toBase(toDec('0'), u)), want)
      })
      return ok ? null : miss(`0 ${unit} at ${want.n}/${want.d} K`, codes.join(','), source)
    }
    if (unit === 'degree' || unit === 'percent') return null
    const want = CLDR[unit]
    if (!want) return miss('a CLDR factor in this table', unit, source)
    const base = readUnit(want.base)!
    const f = ratOfText(want.factor)
    const ok = codes.some((c) => {
      const u = readUnit(c)
      if (!u || u.dimension !== base.dimension) return false
      const a = asRat(u.factor)
      const b = asRat(base.factor)
      return eqR(rat(a.n * b.d * f.d, a.d * b.n * f.n), rat(1n))
    })
    return ok ? null : miss(`${want.factor} ${want.base}`, codes.join(','), source)
  },
)
