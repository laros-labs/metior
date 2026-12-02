import { describe, expect, test } from 'bun:test'
import { convert } from '@laros/metior/amounts'
import type { Amount } from '@laros/metior/amounts'
import { readUnit } from '@laros/metior/units'
import type { UnitInfo } from '@laros/metior/units'
import { equals, equalsRatio } from './support.ts'
const pt = (value: string, unit?: string): Amount => ({
  magnitude: { kind: 'point', value },
  ...(unit === undefined ? {} : { unit }),
})
const valueOf = (a: Amount | null): string => {
  if (!a || a.magnitude.kind !== 'point') throw new Error('expected a point amount')
  return a.magnitude.value
}
const info = (code: string): UnitInfo => {
  const u = readUnit(code)
  if (!u) throw new Error(`readUnit(${code}) gave null`)
  return u
}

describe('the UCUM table: exact values from UCUM', () => {
  test('[ft_us] is 1200/3937 m, the inch 0.0254 m, [degF] 5/9 K per degree with offset 459.67', () => {
    expect(equalsRatio(info('[ft_us]').factor, '1200', '3937')).toBe(true)
    expect(equals(info('[in_i]').factor, '0.0254')).toBe(true)
    expect(equalsRatio(info('[degF]').factor, '5', '9')).toBe(true)
    expect(equals(info('[degF]').offset, '459.67')).toBe(true)
  })

  test('[degRe] is 5/4 with offset 218.52 (UCUM § 43 ■5), and 0 [degRe] converts to 0 Cel (today 68.2875)', () => {
    expect(equalsRatio(info('[degRe]').factor, '5', '4')).toBe(true)
    expect(equals(info('[degRe]').offset, '218.52')).toBe(true)
    expect(valueOf(convert(pt('0', '[degRe]'), 'Cel'))).toBe('0')
  })

  test('80 [degRe] (water boils) is 100 Cel and 373.15 K; 32 [degF] is 273.15 K; 212 [degF] is 100 Cel', () => {
    expect(valueOf(convert(pt('80', '[degRe]'), 'Cel'))).toBe('100')
    expect(valueOf(convert(pt('80', '[degRe]'), 'K'))).toBe('373.15')
    expect(valueOf(convert(pt('32', '[degF]'), 'K'))).toBe('273.15')
    expect(valueOf(convert(pt('212', '[degF]'), 'Cel'))).toBe('100')
  })

  test('a unit is the exact product of its definitions: kcal/h is 4184000/3600 J/s, never a float', () => {
    expect(equalsRatio(info('kcal/h').factor, '4184000', '3600')).toBe(true)
    expect(valueOf(convert(pt('1', 'kcal/h'), 'kJ/h'))).toBe('4.184')
  })
})

describe('prefixes on every metric unit', () => {
  test('fCel and mCel are offset kind in K, and 1 fCel converts to Cel', () => {
    for (const code of ['fCel', 'mCel']) {
      expect(info(code).kind).toBe('offset')
      expect(info(code).dimension).toBe('K')
    }
    expect(convert(pt('1', 'fCel'), 'Cel')).not.toBeNull()
    expect(equals(info('mCel').factor, '0.001')).toBe(true)
    expect(equals(info('mCel').offset, '273150')).toBe(true)
  })

  test('p[degF] and y[degRe] are null: the table marks [degF] and [degRe] non-metric (UCUM § 11 ■1)', () => {
    expect(readUnit('p[degF]')).toBeNull()
    expect(readUnit('y[degRe]')).toBeNull()
  })

  test('the same rule gives a coding or research caller a prefix on another metric unit: 3 mCel and 2 uCel (µ)', () => {
    expect(readUnit('uCel')?.kind).toBe('offset')
    expect(valueOf(convert(pt('1000', 'mCel'), 'Cel'))).toBe('1')
  })
})

describe('number factors on special units', () => {
  test('1 of 2.Cel converts to 2 Cel; 1.Cel and Cel.1 read as Cel', () => {
    expect(valueOf(convert(pt('1', '2.Cel'), 'Cel'))).toBe('2')
    for (const code of ['1.Cel', 'Cel.1']) {
      const got = info(code)
      expect(got.kind).toBe('offset')
      expect(equals(got.factor, '1')).toBe(true)
      expect(equals(got.offset, '273.15')).toBe(true)
    }
  })

  test('2.Cel has factor 2 and offset 136.575; 2.[degF] reads', () => {
    expect(equals(info('2.Cel').factor, '2')).toBe(true)
    expect(equals(info('2.Cel').offset, '136.575')).toBe(true)
    expect(readUnit('2.[degF]')?.kind).toBe('offset')
  })

  test('100 %.Cel is 1 Cel (UCUM § 22 ■5)', () => {
    expect(valueOf(convert(pt('100', '%.Cel'), 'Cel'))).toBe('1')
  })
})

describe('special units take part in no algebra (UCUM § 22 ■1)', () => {
  test.each(['[pH]/h', 'B[SPL].m', 'Cel/h', 'Cel2', 'Cel/2', '[degF].m'])('%s is null', (code) => {
    expect(readUnit(code)).toBeNull()
  })
})

describe('[mesh_i] UCUM unit', () => {
  test('is a ratio unit of dimension m-1 and factor 5000/127, and 1 [mesh_i] converts to /m', () => {
    const mesh = info('[mesh_i]')
    expect(mesh.kind).toBe('ratio')
    expect(mesh.dimension).toBe('m-1')
    expect(equalsRatio(mesh.factor, '5000', '127')).toBe(true)
    const out = convert(pt('1', '[mesh_i]'), '/m')
    expect(out).not.toBeNull()
  })
})
