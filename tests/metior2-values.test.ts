import { describe, expect, test } from 'bun:test'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { convert, dimensionKey, sameValue } from '@laros/metior/amounts'
import type { Amount } from '@laros/metior/amounts'
import { add, cmp, powerOfTen, ratio, toDec } from '@laros/metior/decimal'
import { readUnit, unitLabels } from '@laros/metior/units'
import { toPoint, parseInstant } from '@laros/metior/time'
import { packageRoot } from './ucum-table.ts'

const amount = (value: string, unit: string, extra: Partial<Amount> = {}): Amount => ({
  magnitude: { kind: 'point', value },
  unit,
  ...extra,
})

describe('unread stored codes compare exactly', () => {
  test('3 and 3.4 [°] are two values, 3 and 3.0 [°] are one', () => {
    expect(readUnit('[°]')).toBeNull()
    expect(sameValue(amount('3', '[°]'), amount('3.4', '[°]'))).toBe(false)
    expect(sameValue(amount('3', '[°]'), amount('3.0', '[°]'))).toBe(true)
  })

  test('the same holds for any code no table reads: a second one, and a label on it', () => {
    expect(sameValue(amount('7', '[unread]'), amount('7.5', '[unread]'))).toBe(false)
    expect(sameValue(amount('7', '[unread]'), amount('7.00', '[unread]'))).toBe(true)
    expect(sameValue(amount('2', '[°]'), amount('2', '[unread]'))).toBe(false)
  })
})

describe('labels on a unit that never converts', () => {
  test('5 [IU]{Dog} and 5 [IU]{dog} are one value with one dimension key; 5 [IU]{cat} is another', () => {
    const dog = amount('5', '[IU]{Dog}')
    const dog2 = amount('5', '[IU]{dog}')
    const cat = amount('5', '[IU]{cat}')
    expect(sameValue(dog, dog2)).toBe(true)
    expect(dimensionKey(dog)).toBe(dimensionKey(dog2))
    expect(sameValue(dog, cat)).toBe(false)
    expect(dimensionKey(dog)).not.toBe(dimensionKey(cat))
  })

  test('an unread code keys its labels the same way: [unread]{Dog} and {dog} equal, {cat} another', () => {
    expect(dimensionKey(amount('5', '[unread]{Dog}'))).toBe(
      dimensionKey(amount('5', '[unread]{dog}')),
    )
    expect(dimensionKey(amount('5', '[unread]{Dog}'))).not.toBe(
      dimensionKey(amount('5', '[unread]{cat}')),
    )
    expect(dimensionKey(amount('5', '[unread]{Dog}'))).toContain('unknown:[unread]')
  })

  test('another unit that never converts, [pH] and dB, keys its labels too', () => {
    expect(sameValue(amount('7', '[pH]{Lab}'), amount('7', '[pH]{lab}'))).toBe(true)
    expect(sameValue(amount('7', 'dB{Lab}'), amount('7', 'dB{other}'))).toBe(false)
  })
})

describe('cmp at any length', () => {
  const n = powerOfTen(600)
  const one = toDec('1')
  const a = ratio(add(n, one), n)
  const b = ratio(add(n, toDec('2')), add(n, one))

  test('with n = 10^600, (n+1)/n is above (n+2)/(n+1), and antisymmetry holds', () => {
    expect(cmp(a, b)).toBe(1)
    expect(cmp(b, a)).toBe(-1)
    expect(cmp(a, a)).toBe(0)
  })
})

const deeplyFrozen = (value: unknown, path = 'value', seen = new Set<unknown>()): string[] => {
  if (value === null || typeof value !== 'object') return []
  if (seen.has(value)) return []
  seen.add(value)
  const bad = Object.isFrozen(value) ? [] : [path]
  for (const [k, v] of Object.entries(value)) bad.push(...deeplyFrozen(v, `${path}.${k}`, seen))
  return bad
}

describe('shared values are frozen', () => {
  test('readUnit("m"), its labels, their arrays and its factor are deeply frozen, and the same object comes back', () => {
    const m = readUnit('m')!
    expect(deeplyFrozen(m)).toEqual([])
    expect(readUnit('m')).toBe(m)
  })

  test('setting readUnit("m").dimension throws in strict mode, and 1 m is still 100 cm afterwards', () => {
    const m = readUnit('m') as { dimension: string }
    expect(() => {
      m.dimension = 'x'
    }).toThrow(TypeError)
    expect(sameValue(amount('1', 'm'), amount('100', 'cm'))).toBe(true)
  })

  test('the UCUM table the data module exports is deeply frozen', async () => {
    const dir = join(packageRoot, 'src', 'units')
    const files = readdirSync(dir).filter(
      (f) => f.endsWith('.ts') && !['index.ts', 'grammar.ts'].includes(f),
    )
    expect(files.length).toBeGreaterThan(0)
    const holders: string[] = []
    for (const f of files) {
      const mod = (await import(join(dir, f))) as Record<string, unknown>
      for (const [name, value] of Object.entries(mod)) {
        if (value && typeof value === 'object') {
          holders.push(`${f}:${name}`)
          expect(deeplyFrozen(value, `${f}:${name}`)).toEqual([])
        }
      }
    }
    expect(holders.length).toBeGreaterThan(0)
  })

  test('a unit that never converts and an unread label list are frozen too, for kinds ratio, offset and oneUnit', () => {
    for (const code of ['[pH]', 'Cel', 'kg/h', '[IU]{Dog}'])
      expect(deeplyFrozen(readUnit(code))).toEqual([])
  })

  test('a value built for each call is the caller’s: a convert answer and a toPoint answer are not frozen, and changing one leaves the next call as before', () => {
    const c1 = convert(amount('1', 'km'), 'm')!
    expect(Object.isFrozen(c1)).toBe(false)
    ;(c1.magnitude as { value: string }).value = '0'
    expect(convert(amount('1', 'km'), 'm')!.magnitude).toEqual({ kind: 'point', value: '1000' })
    const t1 = toPoint(parseInstant('2026-03-29T00:30:00Z'), 'minute', 'Europe/Madrid')
    expect(Object.isFrozen(t1)).toBe(false)
    t1.at = 'changed'
    expect(toPoint(parseInstant('2026-03-29T00:30:00Z'), 'minute', 'Europe/Madrid').at).toBe(
      '2026-03-29T01:30',
    )
  })

  test('unitLabels answers a fresh object each call (a label list is not shared mutable state)', () => {
    const a = unitLabels('{b}.{a}2/{c}')!
    a.over.push('zzz')
    expect(unitLabels('{b}.{a}2/{c}')).toEqual({ over: ['a', 'a', 'b'], under: ['c'] })
  })
})
