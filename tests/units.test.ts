import { describe, expect, test } from 'bun:test'
import { ratio, toDec } from '@laros/metior/decimal'
import { fromBase, isCurrency, readUnit, toBase, unitLabels } from '@laros/metior/units'
import type { UnitInfo } from '@laros/metior/units'
import { equals, equalsRatio } from './support.ts'

const unit = (code: string): UnitInfo => {
  const info = readUnit(code)
  if (!info) throw new Error(`readUnit(${code}) gave null`)
  return info
}

describe('readUnit: UCUM codes read back as exact decimals', () => {
  test('Cel has dimension K, factor 1, offset 273.15 and kind offset', () => {
    const cel = unit('Cel')
    expect(cel.code).toBe('Cel')
    expect(cel.dimension).toBe('K')
    expect(equals(cel.factor, '1')).toBe(true)
    expect(equals(cel.offset, '273.15')).toBe(true)
    expect(cel.kind).toBe('offset')
  })

  test('[degF] has factor 1/1.8 and offset 459.67', () => {
    const f = unit('[degF]')
    expect(f.dimension).toBe('K')
    expect(f.kind).toBe('offset')
    expect(equals(f.offset, '459.67')).toBe(true)
    expect(equalsRatio(f.factor, '1', '1.8')).toBe(true)
  })

  test('a proper unit has offset 0 and kind ratio', () => {
    for (const code of ['kg', '%', 'm/s', 'mm', '{coffee}', '1']) {
      const info = unit(code)
      expect(equals(info.offset, '0')).toBe(true)
      expect(info.kind).toBe('ratio')
    }
  })

  test('[pH] is oneUnit: its dimension is its own code, factor 1, offset 0', () => {
    const ph = unit('[pH]')
    expect(ph.kind).toBe('oneUnit')
    expect(ph.dimension).toBe('[pH]')
    expect(equals(ph.factor, '1')).toBe(true)
    expect(equals(ph.offset, '0')).toBe(true)
  })

  test('B, dB and [IU] are oneUnit, each its own dimension', () => {
    for (const code of ['B', 'dB', '[IU]']) {
      const info = unit(code)
      expect(info.kind).toBe('oneUnit')
      expect(info.dimension).toBe(code)
    }
  })

  test('dimension is the base-unit exponents in code-point order, empty for 1', () => {
    expect(unit('m/s').dimension).toBe('m.s-1')
    expect(unit('1').dimension).toBe('')
    expect(unit('%').dimension).toBe('')
    expect(unit('kg').dimension).toBe('g')
    expect(unit('N').dimension).toBe('g.m.s-2')
  })

  test('factors are base units per unit, exact: mm, kg, [lb_av], a prefix at both ends', () => {
    expect(equals(unit('mm').factor, '0.001')).toBe(true)
    expect(equals(unit('kg').factor, '1000')).toBe(true)
    expect(equals(unit('[lb_av]').factor, '453.59237')).toBe(true)
    expect(equals(unit('Ym').factor, '1e24')).toBe(true)
    expect(equals(unit('ym').factor, '1e-24')).toBe(true)
  })

  test('as reads as 1e-18 s (exact SI factor)', () => {
    expect(equals(unit('as').factor, '1e-18')).toBe(true)
  })

  test('a rate carries its factor: kcal/h is 4184000/3600 g.m2.s-3', () => {
    const rate = unit('kcal/h')
    expect(rate.dimension).toBe('g.m2.s-3')
    expect(rate.kind).toBe('ratio')
    expect(equalsRatio(rate.factor, '4184000', '3600')).toBe(true)
  })

  test('a label rides on the code: {coffee}/[sft_i] has the label coffee over and dimension m-2', () => {
    const per = unit('{coffee}/[sft_i]')
    expect(per.labels).toEqual({ over: ['coffee'], under: [] })
    expect(per.dimension).toBe('m-2')
  })

  test('qs is null: UCUM 2.1 prefixes beyond UCUM 2.2 are not read', () => {
    expect(readUnit('qs')).toBeNull()
  })

  test('Cel/h is null: UCUM writes no offset unit inside a compound', () => {
    expect(readUnit('Cel/h')).toBeNull()
  })

  test.each(['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'xyzzy'])(
    '%s as a unit is refused',
    (code) => {
      expect(readUnit(code)).toBeNull()
    },
  )

  test.each(['{a{b}', '{a', 'kg}', 'xyzzy', 'kg m'])('malformed code %p is null', (code) => {
    expect(readUnit(code)).toBeNull()
  })

  test('{caf%C3%A8} reads and {cafè} is refused (UCUM ASCII-only labels)', () => {
    expect(readUnit('{caf%C3%A8}')).not.toBeNull()
    expect(readUnit('{cafè}')).toBeNull()
    expect(readUnit('{two words}')).toBeNull()
    expect(readUnit('{two%20words}')).not.toBeNull()
  })
})

describe('UnitInfo has no `exact`: every factor is the table’s exact product', () => {
  test('kcal/h is 4184000/3600 J/s and [mi_us] is 6336000/3937 m, both exact; no unit carries `exact`', () => {
    expect(equalsRatio(unit('kcal/h').factor, '4184000', '3600')).toBe(true)
    expect(equalsRatio(unit('[mi_us]').factor, '6336000', '3937')).toBe(true)
    for (const code of ['kg', 'Cel', '[lb_av]', 'mm']) expect('exact' in unit(code)).toBe(false)
  })
})

describe('hostile UCUM codes', () => {
  test.each(['m/0', '/0', '1/0'])('readUnit(%p) is null and never throws', (code) => {
    expect(readUnit(code)).toBeNull()
  })

  test('a code over 1,000 characters is not read, quickly', () => {
    const long = 'm.'.repeat(600) + 'm'
    const start = performance.now()
    expect(readUnit(long)).toBeNull()
    expect(unitLabels(long)).toBeNull()
    expect(readUnit('{a}'.repeat(400))).toBeNull()
    expect(unitLabels('{a}'.repeat(400))).toBeNull()
    expect(performance.now() - start).toBeLessThan(1000)
  })

  test('an exponent of more than two digits is not read: {a}100 is null', () => {
    expect(unitLabels('{a}100')).toBeNull()
    expect(readUnit('m100')).toBeNull()
  })

  test('a % that starts no UTF-8 escape is a character of the label: {50%} reads 50%25', () => {
    expect(unitLabels('{50%}')).toEqual({ over: ['50%25'], under: [] })
  })
})

describe('unitLabels: the {…} labels of any code UCUM parses', () => {
  test('{page} reads through unitLabels', () => {
    expect(unitLabels('{page}')).toEqual({ over: ['page'], under: [] })
  })

  test('"{b}.{a}2/{c}" gives each label per its exponent, each side sorted', () => {
    expect(unitLabels('{b}.{a}2/{c}')).toEqual({ over: ['a', 'a', 'b'], under: ['c'] })
  })

  test('a code with no label has empty sides', () => {
    expect(unitLabels('kg')).toEqual({ over: [], under: [] })
  })

  test('a label under the slash and a proper unit over it', () => {
    expect(unitLabels('EUR/{dog}')).toEqual({ over: [], under: ['dog'] })
    expect(unitLabels('1/{dog}')).toEqual({ over: [], under: ['dog'] })
    expect(unitLabels('{treat}/{dog}')).toEqual({ over: ['treat'], under: ['dog'] })
    expect(unitLabels('{dog}/[sft_i]')).toEqual({ over: ['dog'], under: [] })
  })

  test('labels are in normal form: NFC and lower-case, so {Dog} and {dog} are one', () => {
    expect(unitLabels('{Dog}')).toEqual({ over: ['dog'], under: [] })
    expect(unitLabels('{DOG}')).toEqual(unitLabels('{dog}'))
  })

  test('{dog}, {dogs} and {canine} are three labels', () => {
    expect(unitLabels('{dog}')).not.toEqual(unitLabels('{dogs}'))
    expect(unitLabels('{dog}')).not.toEqual(unitLabels('{canine}'))
  })

  test('a percent-encoded label stays in its encoded form', () => {
    expect(unitLabels('{caf%C3%A8}')).toEqual({ over: ['caf%C3%A8'], under: [] })
  })

  test('each side is a multiset sorted in code-point order, whatever the written order', () => {
    expect(unitLabels('{c}.{a}.{b}')).toEqual({ over: ['a', 'b', 'c'], under: [] })
    expect(unitLabels('{a}.{b}')).toEqual(unitLabels('{b}.{a}'))
  })

  test('a code UCUM does not parse is null', () => {
    expect(unitLabels('{a{b}')).toBeNull()
    expect(unitLabels('{cafè}')).toBeNull()
    expect(unitLabels('{two words}')).toBeNull()
  })
})

describe('toBase and fromBase ((value + offset) × factor)', () => {
  test('toBase of 32 [degF] is 273.15 K exactly', () => {
    expect(equals(toBase(toDec('32'), unit('[degF]')), '273.15')).toBe(true)
  })

  test('toBase of 212 [degF] is 373.15 K and of -40 [degF] is 233.15 K', () => {
    expect(equals(toBase(toDec('212'), unit('[degF]')), '373.15')).toBe(true)
    expect(equals(toBase(toDec('-40'), unit('[degF]')), '233.15')).toBe(true)
  })

  test('toBase of 0 Cel is 273.15 K and of -40 Cel equals -40 [degF]', () => {
    expect(equals(toBase(toDec('0'), unit('Cel')), '273.15')).toBe(true)
    expect(equals(toBase(toDec('-40'), unit('Cel')), '233.15')).toBe(true)
  })

  test('a delta takes the factor alone: 1.5 Cel is 1.5 K, 9 [degF] is 5 K', () => {
    expect(equals(toBase(toDec('1.5'), unit('Cel'), true), '1.5')).toBe(true)
    expect(equals(toBase(toDec('9'), unit('[degF]'), true), '5')).toBe(true)
  })

  test('toBase on [pH] is the identity, and so is fromBase', () => {
    expect(equals(toBase(toDec('7.2'), unit('[pH]')), '7.2')).toBe(true)
    expect(equals(fromBase(toDec('7.2'), unit('[pH]')), '7.2')).toBe(true)
  })

  test('toBase of a proper unit is value times factor: 82 kg is 82000 g', () => {
    expect(equals(toBase(toDec('82'), unit('kg')), '82000')).toBe(true)
    expect(equals(toBase(toDec('1'), unit('[lb_av]')), '453.59237')).toBe(true)
  })

  test('fromBase undoes toBase, offsets included, from a decimal and from a ratio', () => {
    expect(equals(fromBase(toDec('273.15'), unit('Cel')), '0')).toBe(true)
    expect(equals(fromBase(toDec('373.15'), unit('[degF]')), '212')).toBe(true)
    const back = fromBase(toBase(toDec('68'), unit('[degF]')), unit('[degF]'))
    expect(equals(back, '68')).toBe(true)
    expect(equals(fromBase(ratio(toDec('7'), toDec('2')), unit('K')), '3.5')).toBe(true)
  })

  test('fromBase of a delta takes the factor alone', () => {
    expect(equals(fromBase(toDec('5'), unit('[degF]'), true), '9')).toBe(true)
    expect(equals(fromBase(toDec('1.5'), unit('Cel'), true), '1.5')).toBe(true)
  })

  test('a very large and a very small prefix stay exact', () => {
    expect(equals(toBase(toDec('3'), unit('Ym')), '3e24')).toBe(true)
    expect(equals(toBase(toDec('250'), unit('as')), '2.5e-16')).toBe(true)
  })
})

describe('isCurrency: a code Intl.supportedValuesOf("currency") lists', () => {
  test('EUR, USD and GBP are currencies', () => {
    for (const code of ['EUR', 'USD', 'GBP', 'JPY']) expect(isCurrency(code)).toBe(true)
  })

  test('a UCUM unit, an empty text and an object key are not', () => {
    for (const code of ['kg', 'Cel', '', '__proto__', 'constructor', 'EURO']) {
      expect(isCurrency(code)).toBe(false)
    }
  })
})
