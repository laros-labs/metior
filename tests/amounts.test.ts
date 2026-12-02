import { describe, expect, test } from 'bun:test'
import { toDec } from '@laros/metior/decimal'
import {
  Amount,
  compareOrder,
  convert,
  covers,
  dimensionKey,
  gridOf,
  keyOf,
  overlaps,
  sameValue,
  scaleKindOf,
} from '@laros/metior/amounts'
import { equals, equalsRatio } from './support.ts'

type Extra = Partial<Omit<Amount, 'magnitude'>>

const pt = (value: string, unit?: string, extra: Extra = {}): Amount => ({
  magnitude: { kind: 'point', value },
  ...(unit === undefined ? {} : { unit }),
  ...extra,
})
const plusMinus = (value: string, delta: string, unit?: string, extra: Extra = {}): Amount => ({
  magnitude: { kind: 'estimate', value, spread: { kind: 'plus_minus', delta } },
  ...(unit === undefined ? {} : { unit }),
  ...extra,
})
const bounds = (
  value: string,
  min: string,
  max: string,
  unit?: string,
  more: { basis?: 'tolerance' | 'sd' | 'se' | 'ci' | 'iqr'; level?: string } = {},
): Amount => ({
  magnitude: { kind: 'estimate', value, spread: { kind: 'bounds', min, max }, ...more },
  ...(unit === undefined ? {} : { unit }),
})
const range = (
  r: { min?: string; max?: string; minExclusive?: true; maxExclusive?: true },
  unit?: string,
  extra: Extra = {},
): Amount => ({
  magnitude: { kind: 'range', ...r },
  ...(unit === undefined ? {} : { unit }),
  ...extra,
})

const group = (...amounts: Amount[]) => {
  const grid = gridOf(amounts)
  if (!grid) throw new Error('gridOf gave null')
  return grid
}
const pointText = (a: Amount | null): string => {
  if (!a || a.magnitude.kind !== 'point') throw new Error('not a point')
  return a.magnitude.value
}
const converted = (a: Amount, unit: string): Amount => {
  const out = convert(a, unit)
  if (!out) throw new Error(`convert to ${unit} gave null`)
  return out
}

describe('Amount schema and validation errors', () => {
  test('every shape of the spec parses and keeps its decimals as written', () => {
    const cases: unknown[] = [
      pt('82.0', 'kg'),
      pt('3'),
      plusMinus('82', '0.5', 'kg'),
      bounds('1.42', '1.10', '1.84', undefined, { basis: 'ci', level: '0.95' }),
      bounds('210', '180', '260', 'ms', { basis: 'iqr' }),
      range({ min: '3', max: '4' }, 'h'),
      range({ min: '5' }, 'kg'),
      range({ max: '200', maxExclusive: true }, 'ms'),
      range({ max: '0.05' }),
      pt('40', undefined, { currency: 'EUR' }),
      pt('900', '1/mo', { currency: 'EUR' }),
      pt('5', '{dog}', { currency: 'USD', currencyPower: -1 }),
      pt('7', undefined, { scale: { max: '10' } }),
      pt('4', undefined, { scale: { min: '1', max: '5' } }),
      pt('1.5', 'Cel', { isDelta: true }),
      pt('82', 'kg', { approx: true }),
      pt('6.022e23', 'mol'),
    ]
    for (const c of cases) expect(Amount.parse(c)).toEqual(c as Amount)
  })

  test('a decimal that is not the grammar is refused', () => {
    for (const value of ['1,5', '+1', '1.', '.5', '-0', '01', 'abc', '', '1e401', 'NaN', '1e0']) {
      expect(Amount.safeParse(pt(value, 'kg')).success).toBe(false)
    }
  })

  test('a key the shape does not define is refused', () => {
    expect(Amount.safeParse({ ...pt('1', 'kg'), extra: true }).success).toBe(false)
    expect(
      Amount.safeParse({ magnitude: { kind: 'point', value: '1', extra: 1 }, unit: 'kg' }).success,
    ).toBe(false)
  })

  test('a JSON number for a decimal is refused', () => {
    expect(Amount.safeParse({ magnitude: { kind: 'point', value: 82 } }).success).toBe(false)
  })

  test.each([
    ['a range with no bound', range({}, 'kg')],
    ['a range with min above max', range({ min: '5', max: '3' }, 'kg')],
    ['equal bounds with one exclusive', range({ min: '3', max: '3', minExclusive: true }, 'kg')],
    ['an estimate whose delta is 0', plusMinus('82', '0', 'kg')],
    ['an estimate whose delta is negative', plusMinus('82', '-0.5', 'kg')],
    ['an estimate whose value lies outside its bounds', bounds('90', '81', '83', 'kg')],
    ['a level of 0', bounds('1', '0.5', '2', undefined, { basis: 'ci', level: '0' })],
    ['a level of 1', bounds('1', '0.5', '2', undefined, { basis: 'ci', level: '1' })],
    ['a basis on a point', { magnitude: { kind: 'point', value: '1', basis: 'sd' } }],
    ['a level on a range', { magnitude: { kind: 'range', min: '1', level: '0.9' } }],
    ['currencyPower with no currency', pt('5', '{dog}', { currencyPower: -1 })],
    ['a scale with a currency', pt('7', undefined, { currency: 'EUR', scale: { max: '10' } })],
    ['a scale with a dimension', pt('7', 'kg', { scale: { max: '10' } })],
    ['isDelta on a mass', pt('1.5', 'kg', { isDelta: true })],
  ])('refuses %s', (_name, amount) => {
    expect(Amount.safeParse(amount).success).toBe(false)
  })

  test.each(['%', '[ppm]', '10*3', 'kg', 'm'])(
    'a scale goes only with unit 1 or labels alone: refused on %s',
    (unit) => {
      expect(Amount.safeParse(pt('7', unit, { scale: { max: '10' } })).success).toBe(false)
    },
  )

  test('a scale is accepted on unit 1 and on a label alone', () => {
    expect(Amount.safeParse(pt('7', '1', { scale: { max: '10' } })).success).toBe(true)
    expect(Amount.safeParse(pt('7', '{star}', { scale: { max: '10' } })).success).toBe(true)
  })

  test('isDelta goes on K, Cel and [degF]', () => {
    for (const unit of ['K', 'Cel', '[degF]']) {
      expect(Amount.safeParse(pt('1.5', unit, { isDelta: true })).success).toBe(true)
    }
  })

  test('equal bounds, both inclusive, are one point of a range', () => {
    expect(Amount.safeParse(range({ min: '3', max: '3' }, 'kg')).success).toBe(true)
  })
})

describe('dimensionKey (UCUM dimension, labels, currency, scale, isDelta)', () => {
  test('60 {req}/min and 1 {req}/s are one dimension key', () => {
    expect(dimensionKey(pt('60', '{req}/min'))).toBe(dimensionKey(pt('1', '{req}/s')))
  })

  test('87 %, 0.87 and an omitted unit are one dimension key', () => {
    expect(dimensionKey(pt('87', '%'))).toBe(dimensionKey(pt('0.87')))
    expect(dimensionKey(pt('0.87', '1'))).toBe(dimensionKey(pt('0.87')))
  })

  test('3 {coffee}, 3 {tea} and 3 are three keys', () => {
    const keys = new Set([
      dimensionKey(pt('3', '{coffee}')),
      dimensionKey(pt('3', '{tea}')),
      dimensionKey(pt('3')),
    ])
    expect(keys.size).toBe(3)
  })

  test('labels compare by normal form: {Dog} is {dog}, {dogs} is another', () => {
    expect(dimensionKey(pt('3', '{Dog}'))).toBe(dimensionKey(pt('3', '{dog}')))
    expect(dimensionKey(pt('3', '{dogs}'))).not.toBe(dimensionKey(pt('3', '{dog}')))
  })

  test('labels are a multiset: {a}.{b} is {b}.{a}, {a}2 is {a}.{a}, and the side of the slash counts', () => {
    expect(dimensionKey(pt('1', '{a}.{b}'))).toBe(dimensionKey(pt('1', '{b}.{a}')))
    expect(dimensionKey(pt('1', '{a}.{a}'))).not.toBe(dimensionKey(pt('1', '{a}.{b}')))
    expect(dimensionKey(pt('1', '{a}/{b}'))).not.toBe(dimensionKey(pt('1', '{b}/{a}')))
  })

  test('the currency, with its power, is part of the key: EUR, USD and USD-1 are three', () => {
    const keys = new Set([
      dimensionKey(pt('40', undefined, { currency: 'EUR' })),
      dimensionKey(pt('40', undefined, { currency: 'USD' })),
      dimensionKey(pt('40', undefined, { currency: 'USD', currencyPower: -1 })),
    ])
    expect(keys.size).toBe(3)
  })

  test('5 dogs per dollar and 0.20 USD per dog are two keys', () => {
    expect(dimensionKey(pt('5', '{dog}', { currency: 'USD', currencyPower: -1 }))).not.toBe(
      dimensionKey(pt('0.20', '1/{dog}', { currency: 'USD' })),
    )
  })

  test('EUR with 1/mo and EUR with 1/a are one key; EUR with 1/L is another', () => {
    const month = dimensionKey(pt('900', '1/mo', { currency: 'EUR' }))
    expect(month).toBe(dimensionKey(pt('10800', '1/a', { currency: 'EUR' })))
    expect(month).not.toBe(dimensionKey(pt('1.2', '1/L', { currency: 'EUR' })))
  })

  test('the scale is part of the key: 7/10 and 3/5 are two, and a missing min is not 0', () => {
    expect(dimensionKey(pt('7', undefined, { scale: { max: '10' } }))).not.toBe(
      dimensionKey(pt('3', undefined, { scale: { max: '5' } })),
    )
    expect(dimensionKey(pt('7', undefined, { scale: { max: '10' } }))).toBe(
      dimensionKey(pt('3', undefined, { scale: { max: '10' } })),
    )
    expect(dimensionKey(pt('7', undefined, { scale: { max: '10' } }))).not.toBe(
      dimensionKey(pt('7', undefined, { scale: { min: '0', max: '10' } })),
    )
    expect(dimensionKey(pt('7', undefined, { scale: { max: '10' } }))).not.toBe(
      dimensionKey(pt('7')),
    )
  })

  test('a change of 1.5 Cel and the temperature 1.5 Cel are two keys; a delta in K and Cel is one', () => {
    expect(dimensionKey(pt('1.5', 'Cel', { isDelta: true }))).not.toBe(
      dimensionKey(pt('1.5', 'Cel')),
    )
    expect(dimensionKey(pt('1.5', 'Cel', { isDelta: true }))).toBe(
      dimensionKey(pt('1.5', 'K', { isDelta: true })),
    )
  })

  test('Cel and [degF] are one dimension', () => {
    expect(dimensionKey(pt('20', 'Cel'))).toBe(dimensionKey(pt('68', '[degF]')))
  })

  test('a one-unit code is its own key: [pH], dB and [IU] differ, and so do [IU] and m[IU]', () => {
    const keys = new Set([
      dimensionKey(pt('7', '[pH]')),
      dimensionKey(pt('7', 'dB')),
      dimensionKey(pt('7', '[IU]')),
      dimensionKey(pt('7', 'm[IU]')),
    ])
    expect(keys.size).toBe(4)
  })

  test('a code the package does not read keys on the code with "unknown:"', () => {
    expect(dimensionKey(pt('3', 'qs'))).toContain('unknown:qs')
    expect(dimensionKey(pt('3', 'qs'))).not.toBe(dimensionKey(pt('3', 'qm')))
  })

  test('the key never depends on the magnitude shape or approx', () => {
    expect(dimensionKey(pt('82', 'kg'))).toBe(dimensionKey(plusMinus('82', '0.5', 'kg')))
    expect(dimensionKey(pt('82', 'kg'))).toBe(dimensionKey(range({ min: '1' }, 'kg')))
    expect(dimensionKey(pt('82', 'kg'))).toBe(dimensionKey(pt('82', 'kg', { approx: true })))
  })
})

describe('scaleKindOf (ratio, offset, scale, oneUnit)', () => {
  test.each([
    ['kg', pt('82', 'kg')],
    ['%', pt('87', '%')],
    ['a plain number', pt('3')],
    ['a label', pt('3', '{coffee}')],
    ['a currency', pt('40', undefined, { currency: 'EUR' })],
    ['a currency with 1/mo', pt('900', '1/mo', { currency: 'EUR' })],
    ['a currency in the denominator', pt('5', '{dog}', { currency: 'USD', currencyPower: -1 })],
    ['a temperature with isDelta', pt('1.5', 'Cel', { isDelta: true })],
    ['a rate', pt('60', '{req}/min')],
  ])('%s is ratio', (_name, amount) => {
    expect(scaleKindOf(amount)).toBe('ratio')
  })

  test.each([pt('20', 'Cel'), pt('68', '[degF]')])('a temperature %j is offset', (amount) => {
    expect(scaleKindOf(amount)).toBe('offset')
  })

  test('a value with a scale is scale', () => {
    expect(scaleKindOf(pt('7', undefined, { scale: { max: '10' } }))).toBe('scale')
    expect(scaleKindOf(pt('4', undefined, { scale: { min: '1', max: '5' } }))).toBe('scale')
  })

  test.each(['[pH]', 'B', 'dB', 'Np', '[IU]'])('%s is oneUnit', (code) => {
    expect(scaleKindOf(pt('7', code))).toBe('oneUnit')
  })

  test('a code the package stopped reading is oneUnit', () => {
    expect(scaleKindOf(pt('3', 'qs'))).toBe('oneUnit')
  })

  test('the shape of the magnitude does not change the kind', () => {
    expect(scaleKindOf(plusMinus('20', '1', 'Cel'))).toBe('offset')
    expect(scaleKindOf(range({ min: '1' }, 'kg'))).toBe('ratio')
  })
})

describe('convert (exact unit conversions and dimension compatibility)', () => {
  test('1 kcal/h to kJ/h is 4.184', () => {
    const out = convert(pt('1', 'kcal/h'), 'kJ/h')
    expect(out).toEqual({ magnitude: { kind: 'point', value: '4.184' }, unit: 'kJ/h' })
  })

  test('1 [lb_av]/h to g/h is 453.59237', () => {
    expect(pointText(convert(pt('1', '[lb_av]/h'), 'g/h'))).toBe('453.59237')
  })

  test('100 Cel in [degF] is 212, and 0 Cel in K is 273.15', () => {
    expect(pointText(convert(pt('100', 'Cel'), '[degF]'))).toBe('212')
    expect(pointText(convert(pt('0', 'Cel'), 'K'))).toBe('273.15')
  })

  test('68 [degF] in Cel is 20 and -40 Cel in [degF] is -40', () => {
    expect(pointText(convert(pt('68', '[degF]'), 'Cel'))).toBe('20')
    expect(pointText(convert(pt('-40', 'Cel'), '[degF]'))).toBe('-40')
  })

  test('180.8 [lb_av] in kg is 82.009500496, shown in full', () => {
    expect(pointText(convert(pt('180.8', '[lb_av]'), 'kg'))).toBe('82.009500496')
  })

  test('a result that is not a decimal rounds at the finest written place: 1 [degF] in Cel is -17.2, 82 kg in [lb_av] is 181', () => {
    expect(pointText(convert(pt('1', '[degF]'), 'Cel'))).toBe('-17.2')
    expect(pointText(convert(pt('82', 'kg'), '[lb_av]'))).toBe('181')
  })

  test('an isDelta of 1.5 Cel converts without the offset, and stays a delta', () => {
    const k = converted(pt('1.5', 'Cel', { isDelta: true }), 'K')
    expect(pointText(k)).toBe('1.5')
    expect(k.isDelta).toBe(true)
    expect(pointText(convert(pt('1.5', 'Cel', { isDelta: true }), '[degF]'))).toBe('2.7')
  })

  test('the temperature 1.5 Cel is 274.65 K, with the offset', () => {
    expect(pointText(convert(pt('1.5', 'Cel'), 'K'))).toBe('274.65')
  })

  test('250 as/{pulse} is 0.25 fs/{pulse} and 2.5e-16 s/{pulse}', () => {
    const fs = converted(pt('250', 'as/{pulse}'), 'fs/{pulse}')
    expect(equals(toDec(pointText(fs)), '0.25')).toBe(true)
    const s = converted(pt('250', 'as/{pulse}'), 's/{pulse}')
    expect(equals(toDec(pointText(s)), '2.5e-16')).toBe(true)
  })

  test('the span of the prefixes: 1 Ym is 1e24 m and 1 ym is 1e-24 m', () => {
    expect(equals(toDec(pointText(convert(pt('1', 'Ym'), 'm'))), '1e24')).toBe(true)
    expect(equals(toDec(pointText(convert(pt('1', 'ym'), 'm'))), '1e-24')).toBe(true)
  })

  test('900 EUR a month is 10800 EUR a year, the currency kept', () => {
    const out = converted(pt('900', '1/mo', { currency: 'EUR' }), '1/a')
    expect(pointText(out)).toBe('10800')
    expect(out.currency).toBe('EUR')
    expect(out.unit).toBe('1/a')
  })

  test('87 % converts to 0.87 as a plain number', () => {
    expect(equals(toDec(pointText(convert(pt('87', '%'), '1'))), '0.87')).toBe(true)
  })

  test('a rate of labels converts by its proper units: 60 {req}/min is 1 {req}/s', () => {
    expect(pointText(convert(pt('60', '{req}/min'), '{req}/s'))).toBe('1')
  })

  test('an estimate converts each decimal and keeps its basis and level', () => {
    const out = converted(plusMinus('82', '0.5', 'kg', { approx: true }), 'g')
    expect(out.magnitude).toEqual({
      kind: 'estimate',
      value: '82000',
      spread: { kind: 'plus_minus', delta: '500' },
    })
    expect(out.approx).toBe(true)
    const ci = converted(bounds('1', '0.5', '2', 'kg', { basis: 'ci', level: '0.95' }), 'g')
    expect(ci.magnitude).toEqual({
      kind: 'estimate',
      value: '1000',
      spread: { kind: 'bounds', min: '500', max: '2000' },
      basis: 'ci',
      level: '0.95',
    })
  })

  test('a range converts its ends and keeps its exclusive flags and an open end', () => {
    const out = converted(range({ min: '3', max: '4', maxExclusive: true }, 'h'), 'min')
    expect(out.magnitude).toEqual({ kind: 'range', min: '180', max: '240', maxExclusive: true })
    const half = converted(range({ min: '5' }, 'kg'), 'g')
    expect(half.magnitude).toEqual({ kind: 'range', min: '5000' })
  })

  test('an offset range converts with the offset, a delta estimate without', () => {
    const out = converted(range({ min: '0', max: '100' }, 'Cel'), 'K')
    expect(out.magnitude).toEqual({ kind: 'range', min: '273.15', max: '373.15' })
    const delta = converted(plusMinus('1', '0.5', 'Cel', { isDelta: true }), 'K')
    expect(delta.magnitude).toEqual({
      kind: 'estimate',
      value: '1',
      spread: { kind: 'plus_minus', delta: '0.5' },
    })
  })

  test('a very large and a very small magnitude stay exact', () => {
    const big = converted(pt('1e300', 'm'), 'mm')
    expect(equals(toDec(pointText(big)), '1e303')).toBe(true)
    const tiny = converted(pt('1.5e-6', 's'), 'ns')
    expect(equals(toDec(pointText(tiny)), '1500')).toBe(true)
  })

  test('the same unit gives the same value back', () => {
    expect(equals(toDec(pointText(convert(pt('82.0', 'kg'), 'kg'))), '82')).toBe(true)
  })

  test('null across dimension keys', () => {
    expect(convert(pt('1', 'kg'), 'm')).toBeNull()
    expect(convert(pt('2', '{dog}/[sft_i]'), '{cat}/[sft_i]')).toBeNull()
    expect(convert(pt('3', '{coffee}'), '1')).toBeNull()
    expect(convert(pt('1.5', 'Cel', { isDelta: true }), 'kg')).toBeNull()
  })

  test('a result out of the decimal range is null, never a throw', () => {
    expect(convert(pt('1e-398', 'm'), 'km')).toBeNull()
    expect(convert(pt('1e400', 'km'), 'm')).toBeNull()
  })

  test('null for a scale', () => {
    expect(convert(pt('7', undefined, { scale: { max: '10' } }), '1')).toBeNull()
    expect(convert(pt('7', undefined, { scale: { max: '10' } }), '%')).toBeNull()
  })

  test('null for a oneUnit kind, the same code included', () => {
    expect(convert(pt('7.2', '[pH]'), '[pH]')).toBeNull()
    expect(convert(pt('3', 'dB'), 'B')).toBeNull()
    expect(convert(pt('3', '[IU]'), 'm[IU]')).toBeNull()
    expect(convert(pt('3', 'm[IU]'), '[IU]')).toBeNull()
  })

  test('null for a code the package does not read, on either side', () => {
    expect(convert(pt('3', 'qs'), 's')).toBeNull()
    expect(convert(pt('3', 's'), 'qs')).toBeNull()
    expect(convert(pt('3', 'kg'), '__proto__')).toBeNull()
    expect(convert(pt('3', 'kg'), '{a{b}')).toBeNull()
  })
})

describe('gridOf (coarsest resolution in dimension group)', () => {
  test('82 kg, 180.8 [lb_av] and 82.01 kg: step 1 kg (1000 g), origin 0', () => {
    const grid = group(pt('82', 'kg'), pt('180.8', '[lb_av]'), pt('82.01', 'kg'))
    expect(equals(grid.step, '1000')).toBe(true)
    expect(equals(grid.origin, '0')).toBe(true)
  })

  test('20 Cel and 20.4 Cel: step 1 K, origin 273.15 K, in either order', () => {
    for (const grid of [
      group(pt('20', 'Cel'), pt('20.4', 'Cel')),
      group(pt('20.4', 'Cel'), pt('20', 'Cel')),
    ]) {
      expect(equals(grid.step, '1')).toBe(true)
      expect(equals(grid.origin, '273.15')).toBe(true)
    }
  })

  test('20 Cel, 20.4 Cel and 68 [degF]: the coarsest step is Cel, so the origin is 273.15 K', () => {
    const grid = group(pt('20', 'Cel'), pt('20.4', 'Cel'), pt('68', '[degF]'))
    expect(equals(grid.step, '1')).toBe(true)
    expect(equals(grid.origin, '273.15')).toBe(true)
  })

  test('[degF] values: origin 459.67/1.8 K as a Ratio, step 1/1.8 K', () => {
    const grid = group(pt('68', '[degF]'), pt('68.4', '[degF]'))
    expect(equalsRatio(grid.origin, '459.67', '1.8')).toBe(true)
    expect(equalsRatio(grid.step, '1', '1.8')).toBe(true)
  })

  test('0.1 [degF] is a grid of 1/18 K, never 255.43 K, and 0.1 Cel is 0.1 K', () => {
    const f = group(pt('68.1', '[degF]'))
    expect(equalsRatio(f.step, '1', '18')).toBe(true)
    const c = group(pt('20.1', 'Cel'))
    expect(equals(c.step, '0.1')).toBe(true)
    expect(equals(c.origin, '273.15')).toBe(true)
  })

  test('on a tie of steps the unit first in code-point order gives the origin', () => {
    for (const grid of [
      group(pt('293', 'K'), pt('20', 'Cel')),
      group(pt('20', 'Cel'), pt('293', 'K')),
    ]) {
      expect(equals(grid.step, '1')).toBe(true)
      expect(equals(grid.origin, '273.15')).toBe(true)
    }
  })

  test('a point written 82.0 sets a 0.1 step, an estimate and a range the finest of their decimals', () => {
    expect(equals(group(pt('82.0', 'kg')).step, '100')).toBe(true)
    expect(equals(group(plusMinus('82', '0.5', 'kg')).step, '100')).toBe(true)
    expect(equals(group(range({ min: '3', max: '4.5' }, 'h')).step, '360')).toBe(true)
    expect(equals(group(range({ min: '0', max: '0.05' }, 'kg')).step, '10')).toBe(true)
  })

  test('6.022e23 has a step of 1e20 and 1.5e-6 a step of 1e-7', () => {
    expect(equals(group(pt('6.022e23', 'm')).step, '1e20')).toBe(true)
    expect(equals(group(pt('1.5e-6', 'm')).step, '1e-7')).toBe(true)
  })

  test('a grid is null when the group holds more than one dimension key', () => {
    expect(
      gridOf([pt('40', undefined, { currency: 'EUR' }), pt('40', undefined, { currency: 'USD' })]),
    ).toBeNull()
    expect(gridOf([pt('3', '{coffee}'), pt('3', '{tea}')])).toBeNull()
    expect(gridOf([pt('3', '{coffee}'), pt('3')])).toBeNull()
    expect(gridOf([pt('1.5', 'Cel', { isDelta: true }), pt('1.5', 'Cel')])).toBeNull()
    expect(
      gridOf([
        pt('7', undefined, { scale: { max: '10' } }),
        pt('3', undefined, { scale: { max: '5' } }),
      ]),
    ).toBeNull()
    expect(gridOf([pt('7', '[pH]'), pt('7', 'dB')])).toBeNull()
  })
})

describe('gridOf of an empty group', () => {
  test('is null: no dimension key to hold', () => {
    expect(gridOf([])).toBeNull()
  })
})

describe('covers takes exact intervals only', () => {
  test('20 and 20.4 Cel are one value on a 1 K grid but do not cover each other', () => {
    expect(sameValue(pt('20', 'Cel'), pt('20.4', 'Cel'))).toBe(true)
    expect(covers(pt('20', 'Cel'), pt('20.4', 'Cel'))).toBe(false)
    expect(covers(pt('20.4', 'Cel'), pt('20', 'Cel'))).toBe(false)
  })
})

describe('keyOf (grid key equality)', () => {
  test('20.4 Cel keys "20" on the grid of 20 and 20.4 Cel, the same as 20 Cel', () => {
    const grid = group(pt('20', 'Cel'), pt('20.4', 'Cel'))
    expect(keyOf(pt('20.4', 'Cel'), grid)).toBe('20')
    expect(keyOf(pt('20', 'Cel'), grid)).toBe('20')
  })

  test('19.4 Cel keys 19, another value', () => {
    const grid = group(pt('20', 'Cel'), pt('20.4', 'Cel'))
    expect(keyOf(pt('19.4', 'Cel'), grid)).toBe('19')
  })

  test('20 Cel, 20.4 Cel and 68 [degF] all key the same', () => {
    const grid = group(pt('20', 'Cel'), pt('20.4', 'Cel'), pt('68', '[degF]'))
    expect(keyOf(pt('68', '[degF]'), grid)).toBe(keyOf(pt('20', 'Cel'), grid))
    expect(keyOf(pt('20.4', 'Cel'), grid)).toBe(keyOf(pt('20', 'Cel'), grid))
  })

  test('halves round away from zero: 82.5 kg keys 83, and -82.5 kg keys -83', () => {
    const grid = group(pt('82', 'kg'))
    expect(keyOf(pt('82.5', 'kg'), grid)).toBe(keyOf(pt('83', 'kg'), grid))
    expect(keyOf(pt('-82.5', 'kg'), grid)).toBe(keyOf(pt('-83', 'kg'), grid))
    expect(keyOf(pt('82.4', 'kg'), grid)).toBe(keyOf(pt('82', 'kg'), grid))
  })

  test('82.0 kg and 82.4 kg key 820 and 824 on a step of 0.1 kg', () => {
    const grid = group(pt('82.0', 'kg'), pt('82.4', 'kg'))
    expect(keyOf(pt('82.0', 'kg'), grid)).toBe('820')
    expect(keyOf(pt('82.4', 'kg'), grid)).toBe('824')
  })

  test('the key is decided exactly, past what a float holds', () => {
    const a = pt('1.00000000000000000000000001', 'm')
    const b = pt('1.00000000000000000000000002', 'm')
    const grid = group(a, b)
    expect(keyOf(a, grid)).not.toBe(keyOf(b, grid))
  })
})

describe('sameValue (grid-aligned equality)', () => {
  test('82 kg, 180.8 [lb_av] and 82.01 kg are one value on their grid', () => {
    const a = pt('82', 'kg')
    const b = pt('180.8', '[lb_av]')
    const c = pt('82.01', 'kg')
    const grid = group(a, b, c)
    expect(sameValue(a, b, grid)).toBe(true)
    expect(sameValue(b, c, grid)).toBe(true)
    expect(sameValue(a, c, grid)).toBe(true)
  })

  test('82 kg and 85 kg are two values, and so are 82 kg and 187.4 [lb_av]', () => {
    expect(sameValue(pt('82', 'kg'), pt('85', 'kg'))).toBe(false)
    expect(sameValue(pt('82', 'kg'), pt('187.4', '[lb_av]'))).toBe(false)
  })

  test('82.0 kg and 82.4 kg differ on their own grid of 0.1 kg', () => {
    expect(sameValue(pt('82.0', 'kg'), pt('82.4', 'kg'))).toBe(false)
  })

  test('the boundary: on a slice holding 82, 82.4 kg is the same value and 82.5 kg is not', () => {
    expect(sameValue(pt('82', 'kg'), pt('82.4', 'kg'))).toBe(true)
    expect(sameValue(pt('82', 'kg'), pt('82.5', 'kg'))).toBe(false)
    expect(sameValue(pt('-82', 'kg'), pt('-82.5', 'kg'))).toBe(false)
    expect(sameValue(pt('-82', 'kg'), pt('-81.5', 'kg'))).toBe(true)
    expect(sameValue(pt('0', 'kg'), pt('0.5', 'kg'))).toBe(false)
  })

  test('20 Cel and 20.4 Cel are one value on a 1 K grid, and 19.4 and 20 Cel are not', () => {
    expect(sameValue(pt('20', 'Cel'), pt('20.4', 'Cel'))).toBe(true)
    expect(sameValue(pt('19.4', 'Cel'), pt('20', 'Cel'))).toBe(false)
    expect(sameValue(pt('19.4', 'Cel'), pt('20.4', 'Cel'))).toBe(false)
  })

  test('the answer does not depend on the order of the pair', () => {
    expect(sameValue(pt('20.4', 'Cel'), pt('20', 'Cel'))).toBe(true)
    expect(sameValue(pt('20', 'Cel'), pt('19.4', 'Cel'))).toBe(false)
  })

  test('[degF] behaves the same: 68 and 68.4 are one value, 67.4 and 68 are not', () => {
    expect(sameValue(pt('68', '[degF]'), pt('68.4', '[degF]'))).toBe(true)
    expect(sameValue(pt('67.4', '[degF]'), pt('68', '[degF]'))).toBe(false)
  })

  test('20 Cel, 20.4 Cel and 68 [degF] are one value, 19.4 Cel is another', () => {
    const grid = group(pt('20', 'Cel'), pt('20.4', 'Cel'), pt('68', '[degF]'))
    expect(sameValue(pt('20', 'Cel'), pt('68', '[degF]'), grid)).toBe(true)
    expect(sameValue(pt('20.4', 'Cel'), pt('68', '[degF]'), grid)).toBe(true)
    expect(sameValue(pt('19.4', 'Cel'), pt('20', 'Cel'), grid)).toBe(false)
  })

  test('-40 Cel and -40 [degF] are one value', () => {
    expect(sameValue(pt('-40', 'Cel'), pt('-40', '[degF]'))).toBe(true)
  })

  test('293.15 K and 20 Cel are one value', () => {
    expect(sameValue(pt('293.15', 'K'), pt('20', 'Cel'))).toBe(true)
  })

  test('"3" and "3.0" are one value, 3 {coffee} and 3 are two', () => {
    expect(sameValue(pt('3'), pt('3.0'))).toBe(true)
    expect(sameValue(pt('3', '{coffee}'), pt('3'))).toBe(false)
  })

  test('87 % and 0.87 are one value; 0.3 % and 3000 [ppm] are one', () => {
    expect(sameValue(pt('87', '%'), pt('0.87'))).toBe(true)
    expect(sameValue(pt('0.3', '%'), pt('3000', '[ppm]'))).toBe(true)
  })

  test('60 {req}/min and 1 {req}/s are one value', () => {
    expect(sameValue(pt('60', '{req}/min'), pt('1', '{req}/s'))).toBe(true)
  })

  test('1.20 EUR with 1/L and 4.54 EUR with 1/[gal_us] are one value', () => {
    expect(
      sameValue(
        pt('1.20', '1/L', { currency: 'EUR' }),
        pt('4.54', '1/[gal_us]', { currency: 'EUR' }),
      ),
    ).toBe(true)
  })

  test('900 EUR a month and 10800 EUR a year are one value, exactly', () => {
    expect(
      sameValue(pt('900', '1/mo', { currency: 'EUR' }), pt('10800', '1/a', { currency: 'EUR' })),
    ).toBe(true)
  })

  test('250 as/{pulse} and 0.25 fs/{pulse} are one value', () => {
    expect(sameValue(pt('250', 'as/{pulse}'), pt('0.25', 'fs/{pulse}'))).toBe(true)
  })

  test('EUR and USD never compare equal, the same number included', () => {
    const eur = pt('40', undefined, { currency: 'EUR' })
    const usd = pt('40', undefined, { currency: 'USD' })
    expect(sameValue(eur, usd)).toBe(false)
    expect(sameValue(eur, eur)).toBe(true)
    expect(sameValue(eur, pt('40.0', undefined, { currency: 'EUR' }))).toBe(true)
  })

  test('5 dogs per dollar and 0.20 USD per dog never compare', () => {
    expect(
      sameValue(
        pt('5', '{dog}', { currency: 'USD', currencyPower: -1 }),
        pt('0.20', '1/{dog}', { currency: 'USD' }),
      ),
    ).toBe(false)
    expect(
      sameValue(
        pt('5', undefined, { currency: 'USD', currencyPower: -1 }),
        pt('5', undefined, { currency: 'USD' }),
      ),
    ).toBe(false)
  })

  test('7/10 and 3/5 are two values, 7/10 twice is one, a scale with a min is another scale', () => {
    expect(
      sameValue(
        pt('7', undefined, { scale: { max: '10' } }),
        pt('3', undefined, { scale: { max: '5' } }),
      ),
    ).toBe(false)
    expect(
      sameValue(
        pt('7', undefined, { scale: { max: '10' } }),
        pt('7', undefined, { scale: { max: '10' } }),
      ),
    ).toBe(true)
    expect(
      sameValue(
        pt('7', undefined, { scale: { max: '10' } }),
        pt('7', undefined, { scale: { min: '1', max: '10' } }),
      ),
    ).toBe(false)
    expect(sameValue(pt('7', undefined, { scale: { max: '10' } }), pt('7'))).toBe(false)
  })

  test('a change of 1.5 Cel and the temperature 1.5 Cel are two values', () => {
    expect(sameValue(pt('1.5', 'Cel', { isDelta: true }), pt('1.5', 'Cel'))).toBe(false)
    expect(sameValue(pt('1.5', 'Cel', { isDelta: true }), pt('1.5', 'K', { isDelta: true }))).toBe(
      true,
    )
  })

  test('a delta in [degF] steps by its factor alone: 9 [degF] and 5 K are one delta', () => {
    expect(sameValue(pt('9', '[degF]', { isDelta: true }), pt('5', 'K', { isDelta: true }))).toBe(
      true,
    )
  })

  test('a one-unit code compares within its code: 7.2 and 7.20 [pH] are one, 7.2 and 7.3 are not', () => {
    expect(sameValue(pt('7.2', '[pH]'), pt('7.20', '[pH]'))).toBe(true)
    expect(sameValue(pt('7.2', '[pH]'), pt('7.3', '[pH]'))).toBe(false)
    expect(sameValue(pt('7', '[pH]'), pt('7', 'dB'))).toBe(false)
  })

  test('[IU] and m[IU] never compare', () => {
    expect(sameValue(pt('3', '[IU]'), pt('3', 'm[IU]'))).toBe(false)
    expect(sameValue(pt('3', '[IU]'), pt('3000', 'm[IU]'))).toBe(false)
  })

  test('a code the package stopped reading compares only exactly', () => {
    expect(sameValue(pt('3', 'qs'), pt('3', 'qs'))).toBe(true)
    expect(sameValue(pt('3', 'qs'), pt('4', 'qs'))).toBe(false)
    expect(sameValue(pt('3', 'qs'), pt('3', 'qm'))).toBe(false)
  })

  test('labels compare by normal form: 3 {Dog} is 3 {dog}; {dog} and {dogs} are two', () => {
    expect(sameValue(pt('3', '{Dog}'), pt('3', '{dog}'))).toBe(true)
    expect(sameValue(pt('3', '{dog}'), pt('3', '{dogs}'))).toBe(false)
  })

  test('a different value of the same shape on a same unit is not the same', () => {
    expect(sameValue(pt('3', '{coffee}'), pt('4', '{coffee}'))).toBe(false)
  })

  test('"between 3 and 4 hours" and "between 180 and 240 min" are one value, on a step of 3600 s', () => {
    expect(
      sameValue(range({ min: '3', max: '4' }, 'h'), range({ min: '180', max: '240' }, 'min')),
    ).toBe(true)
  })

  test('a range keys each bound: an absent bound equals only an absent bound, and flags must match', () => {
    expect(sameValue(range({ min: '5' }, 'kg'), range({ min: '5' }, 'kg'))).toBe(true)
    expect(sameValue(range({ min: '5' }, 'kg'), range({ min: '5', max: '9' }, 'kg'))).toBe(false)
    expect(sameValue(range({ max: '0.05', maxExclusive: true }), range({ max: '0.05' }))).toBe(
      false,
    )
    expect(
      sameValue(range({ min: '1', minExclusive: true, max: '2' }), range({ min: '1', max: '2' })),
    ).toBe(false)
  })

  test('an estimate and a range with the same ends are two values', () => {
    expect(sameValue(plusMinus('82', '0.5', 'kg'), range({ min: '81.5', max: '82.5' }, 'kg'))).toBe(
      false,
    )
  })

  test('82 ± 0.5 kg and 82 (81.5 to 82.5) kg are one value: same centre, same ends, no basis', () => {
    expect(sameValue(plusMinus('82', '0.5', 'kg'), bounds('82', '81.5', '82.5', 'kg'))).toBe(true)
  })

  test('an estimate with the same bounds and another centre is another value', () => {
    expect(sameValue(bounds('82', '80', '86', 'kg'), bounds('84', '80', '86', 'kg'))).toBe(false)
  })

  test('± 0.5 SD, ± 0.5 CI and ± 0.5 are three values: basis must match, absent equals only absent', () => {
    const none = bounds('82', '81.5', '82.5', 'kg')
    const sd = bounds('82', '81.5', '82.5', 'kg', { basis: 'sd' })
    const ci = bounds('82', '81.5', '82.5', 'kg', { basis: 'ci' })
    expect(sameValue(sd, ci)).toBe(false)
    expect(sameValue(none, sd)).toBe(false)
    expect(sameValue(sd, bounds('82', '81.5', '82.5', 'kg', { basis: 'sd' }))).toBe(true)
  })

  test('level compares by exact value: 0.95 and 0.950 are one, 0.95 and 0.9 are two', () => {
    const at = (level: string) => bounds('1.42', '1.10', '1.84', undefined, { basis: 'ci', level })
    expect(sameValue(at('0.95'), at('0.950'))).toBe(true)
    expect(sameValue(at('0.95'), at('0.9'))).toBe(false)
  })

  test('"< 0.05" and "≤ 0.05" are two values', () => {
    expect(sameValue(range({ max: '0.05', maxExclusive: true }), range({ max: '0.05' }))).toBe(
      false,
    )
  })

  test('a point, an estimate and a range are never one value', () => {
    expect(sameValue(pt('82', 'kg'), plusMinus('82', '0.5', 'kg'))).toBe(false)
    expect(sameValue(pt('82', 'kg'), range({ min: '82', max: '82' }, 'kg'))).toBe(false)
    expect(sameValue(plusMinus('82', '0.5', 'kg'), range({ min: '81.5', max: '82.5' }, 'kg'))).toBe(
      false,
    )
  })

  test('approx is never compared', () => {
    expect(sameValue(pt('82', 'kg', { approx: true }), pt('82', 'kg'))).toBe(true)
    expect(sameValue(pt('82', 'kg', { approx: true }), pt('83', 'kg'))).toBe(false)
    expect(compareOrder(pt('82', 'kg', { approx: true }), pt('82', 'kg'))).toBe(0)
    expect(
      sameValue(plusMinus('82', '0.5', 'kg', { approx: true }), plusMinus('82', '0.5', 'kg')),
    ).toBe(true)
  })

  test('the same value on a grid stays exact for a very large and a very small amount', () => {
    expect(sameValue(pt('6.022e23', 'm'), pt('6.023e23', 'm'))).toBe(false)
    expect(sameValue(pt('6.022e23', 'm'), pt('6.022e23', 'm'))).toBe(true)
    expect(sameValue(pt('1.5e-6', 'm'), pt('1.5e-6', 'm'))).toBe(true)
    expect(sameValue(pt('1.5e-6', 'm'), pt('1.6e-6', 'm'))).toBe(false)
  })

  test('a very long decimal is not rounded through a float', () => {
    expect(
      sameValue(pt('1.00000000000000000000000001', 'm'), pt('1.00000000000000000000000002', 'm')),
    ).toBe(false)
  })

  test('sameValue is false across dimension keys, never an error', () => {
    expect(sameValue(pt('1', 'kg'), pt('1', 'm'))).toBe(false)
    expect(sameValue(pt('7', undefined, { scale: { max: '10' } }), pt('7', '[pH]'))).toBe(false)
  })

  test('sameValue is reflexive and symmetric', () => {
    const samples = [
      pt('82', 'kg'),
      pt('20', 'Cel'),
      pt('7.2', '[pH]'),
      pt('40', undefined, { currency: 'EUR' }),
      plusMinus('82', '0.5', 'kg'),
      range({ min: '1', max: '2' }, 'h'),
    ]
    for (const a of samples) {
      expect(sameValue(a, a)).toBe(true)
      for (const b of samples) expect(sameValue(a, b)).toBe(sameValue(b, a))
    }
  })
})

describe('compareOrder (exact total ordering within dimension)', () => {
  test('40 EUR and 40 USD have no order', () => {
    expect(
      compareOrder(
        pt('40', undefined, { currency: 'EUR' }),
        pt('40', undefined, { currency: 'USD' }),
      ),
    ).toBeNull()
  })

  test('amounts of two dimension keys have no order, by unit, label, scale, delta or one-unit code', () => {
    expect(compareOrder(pt('1', 'kg'), pt('1', 'm'))).toBeNull()
    expect(compareOrder(pt('3', '{coffee}'), pt('3'))).toBeNull()
    expect(
      compareOrder(
        pt('7', undefined, { scale: { max: '10' } }),
        pt('3', undefined, { scale: { max: '5' } }),
      ),
    ).toBeNull()
    expect(compareOrder(pt('1.5', 'Cel', { isDelta: true }), pt('1.5', 'Cel'))).toBeNull()
    expect(compareOrder(pt('7', '[pH]'), pt('7', 'dB'))).toBeNull()
    expect(compareOrder(pt('3', '[IU]'), pt('3', 'm[IU]'))).toBeNull()
    expect(
      compareOrder(
        pt('5', '{dog}', { currency: 'USD', currencyPower: -1 }),
        pt('0.2', '1/{dog}', { currency: 'USD' }),
      ),
    ).toBeNull()
  })

  test('points order by value, across units', () => {
    expect(compareOrder(pt('3', 'kg'), pt('5', 'kg'))).toBe(-1)
    expect(compareOrder(pt('5', 'kg'), pt('3', 'kg'))).toBe(1)
    expect(compareOrder(pt('5', 'kg'), pt('5.0', 'kg'))).toBe(0)
    expect(compareOrder(pt('1', 'kg'), pt('1000', 'g'))).toBe(0)
    expect(compareOrder(pt('1', '[lb_av]'), pt('400', 'g'))).toBe(1)
    expect(compareOrder(pt('-3', 'kg'), pt('2', 'kg'))).toBe(-1)
  })

  test('the order is exact and has no grid: 82 kg is before 82.01 kg', () => {
    expect(compareOrder(pt('82', 'kg'), pt('82.01', 'kg'))).toBe(-1)
    expect(
      compareOrder(
        pt('1.00000000000000000000000001', 'm'),
        pt('1.00000000000000000000000002', 'm'),
      ),
    ).toBe(-1)
  })

  test('offset units order by their temperature: 20 Cel is 68 [degF], and before 69 [degF]', () => {
    expect(compareOrder(pt('20', 'Cel'), pt('68', '[degF]'))).toBe(0)
    expect(compareOrder(pt('20', 'Cel'), pt('69', '[degF]'))).toBe(-1)
    expect(compareOrder(pt('-40', 'Cel'), pt('-40', '[degF]'))).toBe(0)
  })

  test('a one-unit code orders by its own value: 7.2 is above 6.8 [pH]', () => {
    expect(compareOrder(pt('7.2', '[pH]'), pt('6.8', '[pH]'))).toBe(1)
    expect(compareOrder(pt('6.8', '[pH]'), pt('7.2', '[pH]'))).toBe(-1)
  })

  test('a scale orders its points within one scale', () => {
    const s = (v: string) => pt(v, undefined, { scale: { max: '10' } })
    expect(compareOrder(s('3'), s('7'))).toBe(-1)
  })

  test('a range orders by its midpoint, then its low end', () => {
    expect(
      compareOrder(range({ min: '1', max: '3' }, 'kg'), range({ min: '2', max: '4' }, 'kg')),
    ).toBe(-1)
    expect(compareOrder(range({ min: '3', max: '5' }, 'kg'), pt('4', 'kg'))).toBe(-1)
    expect(compareOrder(pt('4', 'kg'), range({ min: '3', max: '5' }, 'kg'))).toBe(1)
  })

  test('a half-open range orders by its one bound, then −∞ before a number and +∞ after', () => {
    expect(compareOrder(range({ min: '5' }, 'kg'), pt('6', 'kg'))).toBe(-1)
    expect(compareOrder(pt('5', 'kg'), range({ min: '5' }, 'kg'))).toBe(-1)
    expect(compareOrder(range({ max: '5' }, 'kg'), pt('5', 'kg'))).toBe(-1)
  })

  test('an exclusive end sits just inside its number: "< 0.05" is before "≤ 0.05"', () => {
    expect(compareOrder(range({ max: '0.05', maxExclusive: true }), range({ max: '0.05' }))).toBe(
      -1,
    )
    expect(compareOrder(range({ min: '1', minExclusive: true }), range({ min: '1' }))).toBe(1)
  })

  test('two different amounts never tie: shape orders point, estimate, range', () => {
    const est = plusMinus('82', '0.5', 'kg')
    const rng = range({ min: '81.5', max: '82.5' }, 'kg')
    expect(compareOrder(est, rng)).toBe(-1)
    expect(compareOrder(rng, est)).toBe(1)
  })

  test('basis orders absent first, then in code-point order', () => {
    const none = bounds('82', '81', '83', 'kg')
    const ci = bounds('82', '81', '83', 'kg', { basis: 'ci' })
    const sd = bounds('82', '81', '83', 'kg', { basis: 'sd' })
    expect(compareOrder(none, ci)).toBe(-1)
    expect(compareOrder(ci, sd)).toBe(-1)
    expect(compareOrder(sd, none)).toBe(1)
  })

  test('the exclusive flags order inclusive first', () => {
    expect(
      compareOrder(
        range({ min: '1', max: '2' }),
        range({ min: '1', max: '2', maxExclusive: true }),
      ),
    ).toBe(1)
  })

  test('the order is antisymmetric and transitive over a mixed set', () => {
    const items = [
      pt('3', 'kg'),
      pt('82', 'kg'),
      pt('82.01', 'kg'),
      plusMinus('82', '0.5', 'kg'),
      range({ min: '81.5', max: '82.5' }, 'kg'),
      range({ min: '5' }, 'kg'),
      range({ max: '5' }, 'kg'),
      pt('1', '[lb_av]'),
      bounds('82', '81', '83', 'kg', { basis: 'sd' }),
    ]
    for (const a of items) {
      for (const b of items) {
        const ab = compareOrder(a, b)
        const ba = compareOrder(b, a)!
        expect(ab).toBe(ba === 0 ? 0 : (-ba as -1 | 1))
        for (const c of items) {
          if (ab !== null && ab <= 0 && compareOrder(b, c)! <= 0) {
            expect(compareOrder(a, c)!).toBeLessThanOrEqual(0)
          }
        }
      }
    }
  })

  test('a sort groups by dimension key and orders inside each, so a list sorts without a tie', () => {
    const list = [pt('5', 'kg'), pt('1', 'kg'), pt('3', 'kg')]
    const sorted = [...list].sort((a, b) => compareOrder(a, b) ?? 0)
    expect(sorted.map((a) => (a.magnitude.kind === 'point' ? a.magnitude.value : ''))).toEqual([
      '1',
      '3',
      '5',
    ])
  })

  test('approx does not change the order', () => {
    expect(compareOrder(pt('3', 'kg', { approx: true }), pt('5', 'kg'))).toBe(-1)
    expect(compareOrder(pt('5', 'kg', { approx: true }), pt('5', 'kg', { approx: true }))).toBe(0)
  })
})

describe('overlaps (exact interval intersection)', () => {
  test('82 ± 0.5 kg overlaps the range 81.5 to 82.5 kg and the point 82 kg', () => {
    expect(overlaps(plusMinus('82', '0.5', 'kg'), range({ min: '81.5', max: '82.5' }, 'kg'))).toBe(
      true,
    )
    expect(overlaps(plusMinus('82', '0.5', 'kg'), pt('82', 'kg'))).toBe(true)
    expect(overlaps(pt('82', 'kg'), plusMinus('82', '0.5', 'kg'))).toBe(true)
  })

  test('"< 0.05" does not overlap 0.05, "≤ 0.05" does', () => {
    expect(overlaps(range({ max: '0.05', maxExclusive: true }), pt('0.05'))).toBe(false)
    expect(overlaps(pt('0.05'), range({ max: '0.05', maxExclusive: true }))).toBe(false)
    expect(overlaps(range({ max: '0.05' }), pt('0.05'))).toBe(true)
  })

  test('two intervals sharing only a closed end overlap, and not when one end is exclusive', () => {
    expect(
      overlaps(range({ min: '81', max: '82' }, 'kg'), range({ min: '82', max: '83' }, 'kg')),
    ).toBe(true)
    expect(
      overlaps(
        range({ min: '81', max: '82', maxExclusive: true }, 'kg'),
        range({ min: '82', max: '83' }, 'kg'),
      ),
    ).toBe(false)
    expect(
      overlaps(
        range({ min: '81', max: '82' }, 'kg'),
        range({ min: '82', max: '83', minExclusive: true }, 'kg'),
      ),
    ).toBe(false)
  })

  test('separate intervals do not overlap, open ends included', () => {
    expect(overlaps(pt('1', 'kg'), pt('2', 'kg'))).toBe(false)
    expect(overlaps(range({ min: '5' }, 'kg'), range({ max: '3' }, 'kg'))).toBe(false)
    expect(overlaps(range({ min: '5' }, 'kg'), range({ max: '9' }, 'kg'))).toBe(true)
  })

  test('intervals overlap across units, offsets honoured', () => {
    expect(overlaps(pt('1', 'kg'), pt('1000', 'g'))).toBe(true)
    expect(overlaps(range({ min: '0', max: '100' }, 'Cel'), pt('212', '[degF]'))).toBe(true)
    expect(overlaps(range({ min: '0', max: '100' }, 'Cel'), pt('213', '[degF]'))).toBe(false)
  })

  test('an estimate overlaps by its bounds, a plus_minus one by value ± delta', () => {
    expect(overlaps(bounds('1.42', '1.10', '1.84'), pt('1.8'))).toBe(true)
    expect(overlaps(bounds('1.42', '1.10', '1.84'), pt('1.9'))).toBe(false)
    expect(overlaps(plusMinus('82', '0.5', 'kg'), pt('82.6', 'kg'))).toBe(false)
  })

  test('overlap is false across dimension keys, and symmetric', () => {
    expect(
      overlaps(pt('40', undefined, { currency: 'EUR' }), pt('40', undefined, { currency: 'USD' })),
    ).toBe(false)
    expect(overlaps(pt('3', '{coffee}'), pt('3'))).toBe(false)
    expect(overlaps(pt('1.5', 'Cel', { isDelta: true }), pt('1.5', 'Cel'))).toBe(false)
    expect(overlaps(pt('7', '[pH]'), pt('7', 'dB'))).toBe(false)
    expect(overlaps(pt('7.2', '[pH]'), pt('7.2', '[pH]'))).toBe(true)
  })

  test('approx widens nothing', () => {
    expect(overlaps(pt('82', 'kg', { approx: true }), pt('83', 'kg'))).toBe(false)
  })
})

describe('covers (exact interval containment)', () => {
  test('a range covers a point inside it, and a point never covers a range', () => {
    expect(covers(range({ min: '1', max: '10' }, 'kg'), pt('5', 'kg'))).toBe(true)
    expect(covers(pt('5', 'kg'), range({ min: '1', max: '10' }, 'kg'))).toBe(false)
    expect(covers(range({ min: '1', max: '10' }, 'kg'), pt('11', 'kg'))).toBe(false)
  })

  test('covers is reflexive', () => {
    for (const a of [
      pt('5', 'kg'),
      plusMinus('82', '0.5', 'kg'),
      range({ min: '5' }, 'kg'),
      range({ max: '0.05', maxExclusive: true }),
      pt('20', 'Cel'),
    ]) {
      expect(covers(a, a)).toBe(true)
    }
  })

  test('an estimate and a range with the same ends cover each other', () => {
    const est = plusMinus('82', '0.5', 'kg')
    const rng = range({ min: '81.5', max: '82.5' }, 'kg')
    expect(covers(est, rng)).toBe(true)
    expect(covers(rng, est)).toBe(true)
  })

  test('exclusive ends: [1, 5] covers (1, 5), and (1, 5) does not cover [1, 5]', () => {
    const closed = range({ min: '1', max: '5' }, 'kg')
    const open = range({ min: '1', max: '5', minExclusive: true, maxExclusive: true }, 'kg')
    expect(covers(closed, open)).toBe(true)
    expect(covers(open, closed)).toBe(false)
  })

  test('open ends: "at least 5" covers "at least 6" and not the reverse; a closed range never covers an open one', () => {
    expect(covers(range({ min: '5' }, 'kg'), range({ min: '6' }, 'kg'))).toBe(true)
    expect(covers(range({ min: '6' }, 'kg'), range({ min: '5' }, 'kg'))).toBe(false)
    expect(covers(range({ min: '1', max: '100' }, 'kg'), range({ min: '5' }, 'kg'))).toBe(false)
    expect(covers(range({ min: '5' }, 'kg'), range({ min: '1', max: '100' }, 'kg'))).toBe(false)
  })

  test('covers works across units and offsets', () => {
    expect(covers(range({ min: '0', max: '2' }, 'kg'), pt('1000', 'g'))).toBe(true)
    expect(covers(range({ min: '0', max: '100' }, 'Cel'), pt('212', '[degF]'))).toBe(true)
  })

  test('covers is transitive', () => {
    const a = range({ min: '0', max: '10' }, 'kg')
    const b = range({ min: '1', max: '9' }, 'kg')
    const c = pt('5', 'kg')
    expect(covers(a, b) && covers(b, c)).toBe(true)
    expect(covers(a, c)).toBe(true)
  })

  test('covers is false across dimension keys', () => {
    expect(
      covers(pt('40', undefined, { currency: 'EUR' }), pt('40', undefined, { currency: 'USD' })),
    ).toBe(false)
    expect(covers(pt('3', '{coffee}'), pt('3'))).toBe(false)
    expect(covers(pt('7', '[pH]'), pt('7', 'dB'))).toBe(false)
  })
})
