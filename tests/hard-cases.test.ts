import { describe, expect, test } from 'bun:test'
import {
  convert,
  covers as amountCovers,
  sameValue as sameAmount,
  type Amount,
} from '@laros/metior/amounts'
import {
  add,
  addRatios,
  cmp,
  divRatios,
  formatDec,
  mul,
  mulRatios,
  powerOfTen,
  ratio,
  round,
  subRatios,
  toDec,
  type Dec,
  type Ratio,
} from '@laros/metior/decimal'
import {
  readDayPeriod,
  readMarks,
  readUnitName,
  validateTimeExpression,
} from '@laros/metior/grounding'
import type { IncompleteReason } from '@laros/metior/protocol'
import {
  addAmountToTime,
  aggregate,
  amountToCalendarDuration,
  diffAsAmount,
  type TimedAmount,
} from '@laros/metior/bridge'
import {
  effectiveSpan,
  expandRecurrence,
  formatInstant,
  parseEdtf,
  parseInstant,
  sameSpan,
  sameZone,
  type Instant,
  type Precision,
  type Recurrence,
  type TimePoint,
} from '@laros/metior/time'
import { intlUnitNames, numberLocales } from './intl-tables.ts'
import { codeOf, expectSpan, point, utc } from './time-helpers.ts'

const pt = (value: string, unit?: string, extra: Partial<Amount> = {}): Amount => ({
  magnitude: { kind: 'point', value },
  ...(unit === undefined ? {} : { unit }),
  ...extra,
})

const roundMode = (
  r: Dec | Ratio,
  places: number,
  mode: 'halfAway' | 'up' | 'floor' | 'ceiling',
): Dec =>
  (round as unknown as (r: Dec | Ratio, places: number, mode: string) => Dec)(r, places, mode)

const MADRID = 'Europe/Madrid'
const NY = 'America/New_York'
const Z0 = 'UTC'

describe('[fix-72] [metior-hard-cases] exact ratio arithmetic past 1,000 digits, canonical reduction, and floor/ceiling rounding', () => {
  // "cmp: exact, a ratio included, at any length: two ratios whose cross products pass 1,000 digits still compare exactly"
  // "addRatios, subRatios, mulRatios, divRatios: exact on `Dec | Ratio`, kept unrounded"
  test('addRatios of 1/3 x 2,100 and x 3,000 equals ratio(2100, 3) and ratio(3000, 3) exactly', () => {
    const third = ratio(toDec('1'), toDec('3'))
    let sum2100 = third
    for (let i = 1; i < 2100; i++) sum2100 = addRatios(sum2100, third)
    expect(cmp(sum2100, ratio(toDec('2100'), toDec('3')))).toBe(0)
    expect(cmp(sum2100, toDec('700'))).toBe(0)

    let sum3000 = sum2100
    for (let i = 2100; i < 3000; i++) sum3000 = addRatios(sum3000, third)
    expect(cmp(sum3000, ratio(toDec('3000'), toDec('3')))).toBe(0)
    expect(cmp(sum3000, toDec('1000'))).toBe(0)
    expect(cmp(subRatios(sum3000, toDec('1000')), toDec('0'))).toBe(0)
  })

  test('0.1 / 0.3 canonical reduction stays exact across 3,000 additions and ratio ops', () => {
    const oneTenthOverThreeTenths = divRatios(toDec('0.1'), toDec('0.3'))
    expect(cmp(oneTenthOverThreeTenths, ratio(toDec('1'), toDec('3')))).toBe(0)
    expect(formatDec(round(oneTenthOverThreeTenths, 6, 'halfAway'), 6)).toBe('0.333333')

    const literalRatio = ratio(toDec('0.1'), toDec('0.3'))
    let sum = literalRatio
    for (let i = 1; i < 3000; i++) sum = addRatios(sum, literalRatio)
    expect(cmp(sum, toDec('1000'))).toBe(0)

    const twoOverFour = ratio(toDec('0.2'), toDec('0.4'))
    const fifteenOverThirty = ratio(toDec('0.15'), toDec('0.3'))
    expect(cmp(addRatios(twoOverFour, fifteenOverThirty), toDec('1'))).toBe(0)
    expect(cmp(mulRatios(oneTenthOverThreeTenths, toDec('0.3')), toDec('0.1'))).toBe(0)
  })

  test('cmp, mulRatios, subRatios and divRatios stay exact when cross products exceed 1,000 digits', () => {
    const big = powerOfTen(600)
    const a = ratio(add(big, toDec('1')), add(big, toDec('3')))
    const b = ratio(mul(toDec('2'), add(big, toDec('1'))), mul(toDec('2'), add(big, toDec('3'))))
    expect(cmp(a, b)).toBe(0)

    const near = ratio(add(big, toDec('2')), add(big, toDec('6')))
    expect(cmp(a, near)).toBe(1)
    expect(cmp(near, a)).toBe(-1)

    const c = ratio(add(big, toDec('1')), add(big, toDec('4')))
    expect(cmp(a, c)).toBe(1)
    expect(cmp(c, a)).toBe(-1)

    const diff = subRatios(a, c)
    expect(cmp(diff, toDec('0'))).toBe(1)
    expect(cmp(divRatios(mulRatios(a, c), c), a)).toBe(0)
  })

  // "round(r, places, 'halfAway' | 'up' | 'floor' | 'ceiling'): 'floor' toward −∞ and 'ceiling' toward +∞"
  test.each([
    ['1.2', 0, 'floor', '1'],
    ['1.9', 0, 'floor', '1'],
    ['-1.2', 0, 'floor', '-2'],
    ['-1.9', 0, 'floor', '-2'],
    ['2.0', 0, 'floor', '2'],
    ['-2.0', 0, 'floor', '-2'],
    ['1.2', 0, 'ceiling', '2'],
    ['1.0001', 0, 'ceiling', '2'],
    ['-1.2', 0, 'ceiling', '-1'],
    ['-1.9', 0, 'ceiling', '-1'],
    ['2.0', 0, 'ceiling', '2'],
    ['-2.0', 0, 'ceiling', '-2'],
    ['-0.04', 1, 'ceiling', '0'],
    ['0.04', 1, 'floor', '0'],
    ['-0.04', 1, 'floor', '-0.1'],
    ['0.04', 1, 'ceiling', '0.1'],
    ['1249', -2, 'ceiling', '1300'],
    ['-1201', -2, 'floor', '-1300'],
    ['-1299', -2, 'ceiling', '-1200'],
  ] as const)('round(%s, %i, %s) is %s', (text, places, mode, want) => {
    const got = roundMode(toDec(text), places, mode)
    expect(formatDec(got)).toBe(want)
    expect(formatDec(got)).not.toMatch(/^-0(?:\.0+)?$/)
  })

  test('round with floor and ceiling rounds exact ratios once', () => {
    expect(formatDec(roundMode(ratio(toDec('1'), toDec('3')), 2, 'floor'), 2)).toBe('0.33')
    expect(formatDec(roundMode(ratio(toDec('1'), toDec('3')), 2, 'ceiling'), 2)).toBe('0.34')
    expect(formatDec(roundMode(ratio(toDec('-1'), toDec('3')), 2, 'floor'), 2)).toBe('-0.34')
    expect(formatDec(roundMode(ratio(toDec('-1'), toDec('3')), 2, 'ceiling'), 2)).toBe('-0.33')
    expect(() => roundMode(toDec('1.5'), 1.5, 'floor')).toThrow(RangeError)
  })
})

describe('[metior-hard-cases] Call 1A: convert outward bounds and mean extraPlaces', () => {
  // "every bound (a range's min/max, an estimate's bounds ends) rounds outward at the same places,
  // the low end toward −∞ and the high end toward +∞, and a plus_minus delta up, so covers(convert(a, u), a) holds"
  test('4 to 5 kg in [lb_av] reads 8 to 12 [lb_av] at 0 places and covers the input', () => {
    const src: Amount = { magnitude: { kind: 'range', min: '4', max: '5' }, unit: 'kg' }
    const out = convert(src, '[lb_av]')!
    expect(out).toEqual({
      magnitude: { kind: 'range', min: '8', max: '12' },
      unit: '[lb_av]',
    })
    expect(amountCovers(out, src)).toBe(true)
  })

  test('ranges (negative, half-open, exclusive, offset temperatures) round outward and satisfy covers', () => {
    const cases: [Amount, string][] = [
      [{ magnitude: { kind: 'range', min: '-5', max: '-4' }, unit: 'kg' }, '[lb_av]'],
      [
        {
          magnitude: { kind: 'range', min: '1', minExclusive: true, max: '2', maxExclusive: true },
          unit: 'kg',
        },
        '[lb_av]',
      ],
      [{ magnitude: { kind: 'range', min: '1' }, unit: 'kg' }, '[lb_av]'],
      [{ magnitude: { kind: 'range', max: '1' }, unit: 'kg' }, '[lb_av]'],
      [{ magnitude: { kind: 'range', min: '0', max: '1' }, unit: '[degF]' }, 'Cel'],
      [{ magnitude: { kind: 'range', min: '32', max: '34' }, unit: '[degF]' }, 'Cel'],
    ]
    for (const [src, target] of cases) {
      const out = convert(src, target)!
      expect(out).not.toBeNull()
      expect(amountCovers(out, src)).toBe(true)
    }
    const negOut = convert(
      { magnitude: { kind: 'range', min: '-5', max: '-4' }, unit: 'kg' },
      '[lb_av]',
    )!
    expect(negOut.magnitude).toEqual({ kind: 'range', min: '-12', max: '-8' })
  })

  test('bounds estimates round value halfAway and spread bounds outward, covering input', () => {
    const est: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '4.5',
        spread: { kind: 'bounds', min: '4.1', max: '4.9' },
        basis: 'ci',
        level: '0.95',
      },
      unit: 'kg',
    }
    const out = convert(est, '[lb_av]')!
    expect(out).not.toBeNull()
    expect(amountCovers(out, est)).toBe(true)
    expect(out.magnitude).toMatchObject({ kind: 'estimate', basis: 'ci', level: '0.95' })

    const tempEst: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '1',
        spread: { kind: 'bounds', min: '0.1', max: '1.9' },
      },
      unit: '[degF]',
    }
    const tempOut = convert(tempEst, 'Cel')!
    expect(amountCovers(tempOut, tempEst)).toBe(true)
  })

  test('plus_minus estimates widen delta from rounded centre so covers holds: 1 ± 0.9 [degF] and 1 ± 1.6 [degF] in Cel', () => {
    const a: Amount = {
      magnitude: { kind: 'estimate', value: '1', spread: { kind: 'plus_minus', delta: '0.9' } },
      unit: '[degF]',
    }
    const outA = convert(a, 'Cel')!
    expect(outA.magnitude).toEqual({
      kind: 'estimate',
      value: '-17.22',
      spread: { kind: 'plus_minus', delta: '0.51' },
    })
    expect(amountCovers(outA, a)).toBe(true)

    const b: Amount = {
      magnitude: { kind: 'estimate', value: '1', spread: { kind: 'plus_minus', delta: '1.6' } },
      unit: '[degF]',
    }
    const outB = convert(b, 'Cel')!
    expect(outB.magnitude).toEqual({
      kind: 'estimate',
      value: '-17.22',
      spread: { kind: 'plus_minus', delta: '0.90' },
    })
    expect(amountCovers(outB, b)).toBe(true)

    // Second caller (other unit): 1 ± 0.2 kg -> [lb_av], -5 ± 1.1 [degF] -> Cel
    for (const [src, target] of [
      [
        {
          magnitude: { kind: 'estimate', value: '1', spread: { kind: 'plus_minus', delta: '0.2' } },
          unit: 'kg',
        },
        '[lb_av]',
      ],
      [
        {
          magnitude: {
            kind: 'estimate',
            value: '-5',
            spread: { kind: 'plus_minus', delta: '1.1' },
          },
          unit: '[degF]',
        },
        'Cel',
      ],
    ] as [Amount, string][]) {
      const converted = convert(src, target)!
      expect(amountCovers(converted, src)).toBe(true)
    }
  })

  test('mean of ranges or tolerance estimates writes places + 2 with outward bounds', () => {
    const r: Amount = { magnitude: { kind: 'range', min: '4', max: '5' }, unit: 'kg' }
    const meanRange = aggregate([{ amount: r }, { amount: r }], 'mean', { unit: '[lb_av]' })
    expect(meanRange.status).toBe('ok')
    if (meanRange.status !== 'ok') return
    expect(amountCovers(meanRange.value, r)).toBe(true)
    const rm = meanRange.value.magnitude as { min: string; max: string }
    expect(rm.min).toBe('8.81')
    expect(rm.max).toBe('11.03')

    const tol: Amount = {
      magnitude: { kind: 'estimate', value: '1', spread: { kind: 'plus_minus', delta: '0.9' } },
      unit: '[degF]',
    }
    const meanEst = aggregate([{ amount: tol }, { amount: tol }], 'mean', { unit: 'Cel' })
    expect(meanEst.status).toBe('ok')
    if (meanEst.status !== 'ok') return
    // places = 2 + extraPlaces 2 = 4 places: centre -17.2222 -> true diff within 1e-4, delta 0.5001 covers
    const em = meanEst.value.magnitude as { kind: 'range'; min: string; max: string }
    expect(em.kind).toBe('range')
    expect(em.min).toMatch(/^-17\.7223$/)
    expect(em.max).toMatch(/^-16\.7222$/)
    expect(amountCovers(meanEst.value, tol)).toBe(true)
  })
})

describe('[metior-hard-cases] Call 4a: uniform 1-item sum/mean and statistical_spread on 2+ items', () => {
  test('statistical_spread is returned as IncompleteReason on 2+ statistical estimates', () => {
    const est: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '10',
        spread: { kind: 'plus_minus', delta: '1' },
        basis: 'sd',
      },
      unit: 'kg',
    }
    const r = aggregate([{ amount: est }, { amount: est }], 'sum')
    expect(r.status).toBe('incomplete')
    if (r.status === 'incomplete') {
      const reason: IncompleteReason | string = r.reason
      expect(reason).toBe('statistical_spread')
    }
  })

  test('1-item sum and mean return the item cleanly in asked unit for [pH], offset, scale, and sd/se/ci/iqr estimates', () => {
    // [pH] (oneUnit)
    for (const op of ['sum', 'mean'] as const) {
      const r = aggregate([{ amount: pt('7.2', '[pH]') }], op)
      expect(r).toMatchObject({ status: 'ok', value: pt('7.2', '[pH]'), count: 1 })
      expect(aggregate([{ amount: pt('7.2', '[pH]') }], op, { unit: 'dB' })).toMatchObject({
        status: 'incomplete',
        reason: 'mixed_dimensions',
      })
    }

    // offset (20 Cel): sum keeps value in asked unit; mean writes 2 extra places
    expect(aggregate([{ amount: pt('20', 'Cel') }], 'sum', { unit: '[degF]' })).toMatchObject({
      status: 'ok',
      value: pt('68', '[degF]'),
      count: 1,
    })
    expect(aggregate([{ amount: pt('20', 'Cel') }], 'mean', { unit: '[degF]' })).toMatchObject({
      status: 'ok',
      value: pt('68.00', '[degF]'),
      count: 1,
    })

    // scale (7/10): sum returns 7 cleanly; mean writes 2 extra places (7.00) while preserving scale
    const scaled = pt('7', undefined, { scale: { min: '1', max: '10' } })
    expect(aggregate([{ amount: scaled }], 'sum')).toMatchObject({
      status: 'ok',
      value: scaled,
      count: 1,
    })
    expect(aggregate([{ amount: scaled }], 'mean')).toMatchObject({
      status: 'ok',
      value: pt('7.00', undefined, { scale: { min: '1', max: '10' } }),
      count: 1,
    })
    expect(aggregate([{ amount: scaled }], 'mean', { unit: 'kg' })).toMatchObject({
      status: 'incomplete',
      reason: 'mixed_dimensions',
      count: 1,
    })

    // sd / se / ci / iqr estimates (both plus_minus and bounds)
    for (const basis of ['sd', 'se', 'ci', 'iqr'] as const) {
      const est: Amount = {
        magnitude: {
          kind: 'estimate',
          value: '1.5',
          spread: { kind: 'bounds', min: '1.1', max: '1.9' },
          basis,
          ...(basis === 'ci' ? { level: '0.95' } : {}),
        },
        unit: 'kg',
      }
      for (const op of ['sum', 'mean'] as const) {
        expect(aggregate([{ amount: est }], op)).toMatchObject({
          status: 'ok',
          value: est,
          count: 1,
        })
        const inG = aggregate([{ amount: est }], op, { unit: 'g' })
        expect(inG).toMatchObject({
          status: 'ok',
          count: 1,
          value: {
            unit: 'g',
            magnitude: {
              kind: 'estimate',
              value: '1500',
              spread: { kind: 'bounds', min: '1100', max: '1900' },
              basis,
            },
          },
        })
      }
    }
  })

  test('1-item mean of tolerance or unbased estimate preserves estimate kind, spread, and basis at places + 2', () => {
    const tol: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '10',
        spread: { kind: 'plus_minus', delta: '1' },
        basis: 'tolerance',
      },
      unit: 'kg',
    }
    expect(aggregate([{ amount: tol }], 'sum')).toMatchObject({
      status: 'ok',
      count: 1,
      value: tol,
    })
    for (const opts of [undefined, {}] as const) {
      const m = aggregate([{ amount: tol }], 'mean', opts)
      expect(m).toMatchObject({ status: 'ok', count: 1 })
      if (m.status !== 'ok') continue
      expect(m.value).toEqual({
        unit: 'kg',
        magnitude: {
          kind: 'estimate',
          value: '10.00',
          spread: { kind: 'plus_minus', delta: '1.00' },
          basis: 'tolerance',
        },
      })
    }
    const tolInG = aggregate([{ amount: tol }], 'mean', { unit: 'g' })
    expect(tolInG).toMatchObject({ status: 'ok', count: 1 })
    if (tolInG.status === 'ok') {
      expect(tolInG.value).toEqual({
        unit: 'g',
        magnitude: {
          kind: 'estimate',
          value: '10000.00',
          spread: { kind: 'plus_minus', delta: '1000.00' },
          basis: 'tolerance',
        },
      })
    }

    const unbased: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '10',
        spread: { kind: 'bounds', min: '9', max: '12' },
      },
      unit: 'kg',
    }
    const um = aggregate([{ amount: unbased }], 'mean')
    expect(um).toMatchObject({ status: 'ok', count: 1 })
    if (um.status === 'ok') {
      expect(um.value).toEqual({
        unit: 'kg',
        magnitude: {
          kind: 'estimate',
          value: '10.00',
          spread: { kind: 'bounds', min: '9.00', max: '12.00' },
        },
      })
      expect('basis' in um.value.magnitude).toBe(false)
    }

    const degFTol: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '1',
        spread: { kind: 'plus_minus', delta: '0.9' },
        basis: 'tolerance',
      },
      unit: '[degF]',
    }
    const tolCel = aggregate([{ amount: degFTol }], 'mean', { unit: 'Cel' })
    expect(tolCel).toMatchObject({ status: 'ok', count: 1 })
    if (tolCel.status === 'ok') {
      expect(tolCel.value).toEqual({
        unit: 'Cel',
        magnitude: {
          kind: 'estimate',
          value: '-17.2222',
          spread: { kind: 'plus_minus', delta: '0.5001' },
          basis: 'tolerance',
        },
      })
      expect(amountCovers(tolCel.value, degFTol)).toBe(true)
    }

    const degFUnbased: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '1',
        spread: { kind: 'bounds', min: '0.1', max: '1.9' },
      },
      unit: '[degF]',
    }
    const unbasedCel = aggregate([{ amount: degFUnbased }], 'mean', { unit: 'Cel' })
    expect(unbasedCel).toMatchObject({ status: 'ok', count: 1 })
    if (unbasedCel.status === 'ok') {
      expect(unbasedCel.value).toEqual({
        unit: 'Cel',
        magnitude: {
          kind: 'estimate',
          value: '-17.2222',
          spread: { kind: 'bounds', min: '-17.7223', max: '-16.7222' },
        },
      })
      expect('basis' in unbasedCel.value.magnitude).toBe(false)
      expect(amountCovers(unbasedCel.value, degFUnbased)).toBe(true)
    }
  })

  test('1-item unbounded ranges return ok with that item for min, max, mean, and sum, while 2+ items return unbounded_range', () => {
    const atLeast: Amount = { magnitude: { kind: 'range', min: '4' }, unit: 'kg' }
    const atMost: Amount = { magnitude: { kind: 'range', max: '4' }, unit: 'kg' }

    for (const opts of [undefined, {}] as const) {
      for (const op of ['min', 'max', 'mean', 'sum'] as const) {
        expect(aggregate([{ amount: atLeast }], op, opts)).toMatchObject({
          status: 'ok',
          count: 1,
          value: atLeast,
        })
        expect(aggregate([{ amount: atMost }], op, opts)).toMatchObject({
          status: 'ok',
          count: 1,
          value: atMost,
        })
      }
    }

    for (const op of ['min', 'max', 'mean', 'sum'] as const) {
      expect(aggregate([{ amount: atLeast }], op, { unit: 'g' })).toMatchObject({
        status: 'ok',
        count: 1,
        value: { magnitude: { kind: 'range', min: '4000' }, unit: 'g' },
      })
      expect(aggregate([{ amount: atMost }], op, { unit: 'g' })).toMatchObject({
        status: 'ok',
        count: 1,
        value: { magnitude: { kind: 'range', max: '4000' }, unit: 'g' },
      })
    }

    expect(aggregate([{ amount: atLeast }, { amount: pt('3', 'kg') }], 'mean')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
      count: 2,
    })
    expect(aggregate([{ amount: atMost }, { amount: pt('3', 'kg') }], 'min')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
      count: 2,
    })
  })

  test('2+ items with any sd/se/ci/iqr estimate return incomplete statistical_spread for sum and mean; min/max/count/latest work', () => {
    for (const basis of ['sd', 'se', 'ci', 'iqr'] as const) {
      const est: Amount = {
        magnitude: {
          kind: 'estimate',
          value: '82',
          spread: { kind: 'plus_minus', delta: '0.5' },
          basis,
          ...(basis === 'ci' ? { level: '0.95' } : {}),
        },
        unit: 'kg',
      }
      const other = pt('83', 'kg')
      const timedEst: TimedAmount = { amount: est, at: point('2026-01-01', 'day', Z0) }
      const timedOther: TimedAmount = { amount: other, at: point('2026-01-02', 'day', Z0) }

      for (const op of ['sum', 'mean'] as const) {
        expect(aggregate([timedEst, timedOther], op)).toMatchObject({
          status: 'incomplete',
          reason: 'statistical_spread',
          count: 2,
        })
        expect(aggregate([timedOther, timedEst], op)).toMatchObject({
          status: 'incomplete',
          reason: 'statistical_spread',
          count: 2,
        })
      }
      expect(aggregate([timedEst, timedOther], 'min')).toMatchObject({ status: 'ok', count: 2 })
      expect(aggregate([timedEst, timedOther], 'max')).toMatchObject({ status: 'ok', count: 2 })
      expect(aggregate([timedEst, timedOther], 'count')).toMatchObject({ status: 'ok', count: 2 })
      expect(aggregate([timedEst, timedOther], 'latest')).toMatchObject({ status: 'ok', count: 2 })
    }
  })

  test('2+ items with tolerance or omitted basis still aggregate via interval arithmetic', () => {
    const est: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '82',
        spread: { kind: 'plus_minus', delta: '0.5' },
        basis: 'tolerance',
      },
      unit: 'kg',
    }
    const r = aggregate([{ amount: est }, { amount: pt('3', 'kg') }], 'sum')
    expect(r).toMatchObject({
      status: 'ok',
      count: 2,
      value: { magnitude: { kind: 'range', min: '84.5', max: '85.5' }, unit: 'kg' },
    })
  })
})

describe('[metior-hard-cases] sameZone and formatInstant shortest exact form', () => {
  // "an IANA zone whose UTC offset never changes ... is the same zone as the fixed offset it always has"
  test('sameZone equates fixed-offset-only IANA zones with their fixed offset and keeps transition zones apart', () => {
    expect(sameZone('UTC', '+00:00')).toBe(true)
    expect(sameZone('Etc/UTC', '+00:00')).toBe(true)
    expect(sameZone('Etc/GMT', '+00:00')).toBe(true)
    expect(sameZone('Etc/GMT+2', '-02:00')).toBe(true)
    expect(sameZone('Etc/GMT+2', '+02:00')).toBe(false)
    expect(sameZone('Etc/GMT-5', '+05:00')).toBe(true)
    expect(sameZone('Etc/GMT-5', '-05:00')).toBe(false)
    expect(sameZone('UTC', 'Etc/UTC')).toBe(true)
    expect(sameZone('US/Eastern', 'America/New_York')).toBe(true)
    expect(sameZone('America/New_York', '-05:00')).toBe(false)
    expect(sameZone('America/New_York', '-04:00')).toBe(false)
    expect(sameZone('Europe/Madrid', '+01:00')).toBe(false)
    expect(sameZone('Asia/Tokyo', '+09:00')).toBe(false)
    expect(sameZone('Not/AZone', '+00:00')).toBe(false)
  })

  // "With no precision, the shortest exact form parseInstant reads back as i"
  test.each([
    ['2026-03-14T09:30:15.042819100Z', 'UTC', '2026-03-14T09:30:15.0428191+00:00'],
    ['2026-03-14T09:30:00.5Z', 'UTC', '2026-03-14T09:30:00.5+00:00'],
    ['2026-03-14T09:30:00.000000001Z', 'UTC', '2026-03-14T09:30:00.000000001+00:00'],
    ['2026-03-14T09:30:00Z', 'UTC', '2026-03-14T09:30+00:00'],
    ['2026-03-14T09:30:05Z', 'UTC', '2026-03-14T09:30:05+00:00'],
    ['2026-03-14T09:30:00.500Z', MADRID, '2026-03-14T10:30:00.5+01:00'],
    ['2026-07-01T09:30:00.120Z', 'Asia/Kolkata', '2026-07-01T15:00:00.12+05:30'],
  ])(
    'formatInstant(%s, %s) with no precision writes %s and round-trips via parseInstant',
    (iso, zone, want) => {
      const i = parseInstant(iso)
      const formatted = formatInstant(i, zone)
      expect(formatted).toBe(want)
      expect(parseInstant(formatted)).toEqual(i)
    },
  )

  test('formatInstant explicit precisions still write fixed formats', () => {
    const i = parseInstant('2026-03-14T09:30:15.5Z')
    expect(formatInstant(i, 'UTC', 'minute')).toBe('2026-03-14T09:30:15+00:00')
    expect(formatInstant(i, 'UTC', 'second')).toBe('2026-03-14T09:30:15+00:00')
    expect(formatInstant(i, 'UTC', 'millisecond')).toBe('2026-03-14T09:30:15.500+00:00')
    expect(formatInstant(i, 'UTC', 'microsecond')).toBe('2026-03-14T09:30:15.500000+00:00')
    expect(formatInstant(i, 'UTC', 'nanosecond')).toBe('2026-03-14T09:30:15.500000000+00:00')
  })
})

describe('[fix-73] [fix-74] [fix-75] [metior-hard-cases] Call 3A: validateTimeExpression', () => {
  test('[fix-73] blames only the wrong end of a range, across English and Catalan', () => {
    const r1 = validateTimeExpression(
      {
        type: 'DATE',
        beginPoint: { type: 'DATE', month: 3, day: 5 },
        endPoint: { type: 'DATE', month: 3, day: 9 },
      },
      'from March 5 to April 9',
      ['en'],
    )
    expect(r1.parts['beginPoint.month']).toBe('matched')
    expect(r1.parts['endPoint.month']).toBe('disagreed')
    expect(r1.parts['beginPoint.day']).toBe('matched')
    expect(r1.parts['endPoint.day']).toBe('matched')

    const r2 = validateTimeExpression(
      {
        type: 'DATE',
        beginPoint: { type: 'DATE', month: 4, day: 5 },
        endPoint: { type: 'DATE', month: 4, day: 9 },
      },
      'from March 5 to April 9',
      ['en'],
    )
    expect(r2.parts['beginPoint.month']).toBe('disagreed')
    expect(r2.parts['endPoint.month']).toBe('matched')

    const ca = validateTimeExpression(
      {
        type: 'DATE',
        beginPoint: { type: 'DATE', month: 3, day: 5 },
        endPoint: { type: 'DATE', month: 3, day: 9 },
      },
      "del 5 de març al 9 d'abril",
      ['ca'],
    )
    expect(ca.parts['beginPoint.month']).toBe('matched')
    expect(ca.parts['endPoint.month']).toBe('disagreed')
  })

  test('[fix-74] 12 am disagrees with hour 12 and matches hour 0; 12 pm disagrees with hour 0 and matches hour 12', () => {
    expect(validateTimeExpression({ type: 'TIME', hour: 12 }, '12 am', ['en']).parts.hour).toBe(
      'disagreed',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 12 }, '12:00 AM', ['en']).parts.hour).toBe(
      'disagreed',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 0 }, '12 am', ['en']).parts.hour).toBe(
      'matched',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 0 }, '12 pm', ['en']).parts.hour).toBe(
      'disagreed',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 12 }, '12 pm', ['en']).parts.hour).toBe(
      'matched',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 19 }, '7am', ['en']).parts.hour).toBe(
      'disagreed',
    )
  })

  test('[metior-hard-cases] Call 3A: bare hour digits follow Intl hourCycle while meridiem-paired hours allow 12h face in any locale', () => {
    // Bare hour digits: h12 (en) allows 12h face, h23 (fr, en-GB, ca, es) does not
    expect(validateTimeExpression({ type: 'TIME', hour: 19 }, 'at 7', ['en']).parts.hour).toBe(
      'matched',
    )
    for (const loc of ['fr', 'en-GB', 'ca', 'es', 'de', 'ja']) {
      expect(validateTimeExpression({ type: 'TIME', hour: 19 }, 'at 7', [loc]).parts.hour).toBe(
        'disagreed',
      )
      expect(validateTimeExpression({ type: 'TIME', hour: 7 }, 'at 7', [loc]).parts.hour).toBe(
        'matched',
      )
    }
    expect(validateTimeExpression({ type: 'TIME', hour: 15 }, '3h', ['fr']).parts.hour).toBe(
      'disagreed',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 3 }, '3h', ['fr']).parts.hour).toBe(
      'matched',
    )
    expect(
      validateTimeExpression({ type: 'TIME', hour: 19 }, 'at 7', ['en-GB', 'en']).parts.hour,
    ).toBe('matched')

    // With adjacent meridiem / dayPeriod, 12-hour face matches even in h23 locales, while contradictions disagree
    expect(
      validateTimeExpression({ type: 'TIME', hour: 7, meridiem: 'pm' }, '7pm', ['en-GB']).parts,
    ).toEqual({ hour: 'matched', meridiem: 'matched' })
    expect(validateTimeExpression({ type: 'TIME', hour: 19 }, '7pm', ['en-GB']).parts).toEqual({
      hour: 'matched',
    })
    expect(validateTimeExpression({ type: 'TIME', hour: 7 }, '7pm', ['en-GB']).parts).toEqual({
      hour: 'disagreed',
    })
    expect(validateTimeExpression({ type: 'TIME', hour: 0 }, '12 am', ['en-GB']).parts.hour).toBe(
      'matched',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 12 }, '12 am', ['en-GB']).parts.hour).toBe(
      'disagreed',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 19 }, '7am', ['en-GB']).parts.hour).toBe(
      'disagreed',
    )

    for (const loc of ['ca', 'es']) {
      expect(validateTimeExpression({ type: 'TIME', hour: 15 }, '3 p. m.', [loc]).parts.hour).toBe(
        'matched',
      )
      expect(validateTimeExpression({ type: 'TIME', hour: 0 }, '12 a. m.', [loc]).parts.hour).toBe(
        'matched',
      )
      expect(validateTimeExpression({ type: 'TIME', hour: 12 }, '12 a. m.', [loc]).parts.hour).toBe(
        'disagreed',
      )
      expect(validateTimeExpression({ type: 'TIME', hour: 19 }, '7 a. m.', [loc]).parts.hour).toBe(
        'disagreed',
      )
    }
    expect(
      validateTimeExpression({ type: 'TIME', hour: 15 }, '3 de la tarde', ['es']).parts.hour,
    ).toBe('matched')
  })

  test('[metior-hard-cases] Call 3A: day periods ground an hour with no digit run by shared minutes', () => {
    expect(readDayPeriod('noon', ['en'])).toEqual([
      { kind: 'period', startMinute: 720, endMinute: 721 },
    ])
    expect(validateTimeExpression({ type: 'TIME', hour: 12 }, 'noon', ['en']).parts.hour).toBe(
      'matched',
    )
    expect(validateTimeExpression({ type: 'TIME', hour: 0 }, 'noon', ['en']).parts.hour).toBe(
      'disagreed',
    )
    expect(
      validateTimeExpression({ type: 'TIME', hour: 12, minute: 0 }, 'noon', ['en']).parts.hour,
    ).toBe('matched')
    expect(
      validateTimeExpression({ type: 'TIME', hour: 12, minute: 30 }, 'noon', ['en']).parts.hour,
    ).toBe('disagreed')

    expect(
      validateTimeExpression({ type: 'TIME', hour: 7 }, 'in the morning', ['en']).parts.hour,
    ).toBe('matched')
    expect(
      validateTimeExpression({ type: 'TIME', hour: 19 }, 'in the morning', ['en']).parts.hour,
    ).toBe('disagreed')

    expect(
      validateTimeExpression({ type: 'TIME', hour: 15 }, 'de la tarde', ['es']).parts.hour,
    ).toBe('matched')
    expect(
      validateTimeExpression({ type: 'TIME', hour: 9 }, 'de la tarde', ['es']).parts.hour,
    ).toBe('disagreed')
    expect(
      validateTimeExpression({ type: 'TIME', hour: 12, minute: 0 }, 'de la tarde', ['es']).parts
        .hour,
    ).toBe('disagreed')
  })

  test('[fix-75] CJK dates and ISO 8601 YYYY-MM-DD bind by position in any locale', () => {
    // CJK
    for (const [text, loc] of [
      ['2026年3月5日', 'ja'],
      ['2026年3月5日', 'zh'],
      ['2026년 3월 5일', 'ko'],
    ] as const) {
      expect(
        validateTimeExpression({ type: 'DATE', year: 2026, month: 3, day: 5 }, text, [loc]).parts,
      ).toEqual({ year: 'matched', month: 'matched', day: 'matched' })
      expect(
        validateTimeExpression({ type: 'DATE', year: 2026, month: 5, day: 3 }, text, [loc]).parts,
      ).toEqual({ year: 'matched', month: 'disagreed', day: 'disagreed' })
    }

    // ISO 8601 YYYY-MM-DD (not confused with offset -03/-04) across locales
    for (const loc of ['en', 'fr', 'es', 'ja']) {
      expect(
        validateTimeExpression({ type: 'DATE', year: 2026, month: 3, day: 4 }, '2026-03-04', [loc])
          .parts,
      ).toEqual({ year: 'matched', month: 'matched', day: 'matched' })
      expect(
        validateTimeExpression({ type: 'DATE', year: 2026, month: 4, day: 3 }, '2026-03-04', [loc])
          .parts,
      ).toEqual({ year: 'matched', month: 'disagreed', day: 'disagreed' })
    }
    expect(
      validateTimeExpression(
        { type: 'TIME', year: 2026, month: 3, day: 4, hour: 15, minute: 9, second: 2 },
        '2026-03-04T15:09:02+02:00',
        ['en'],
      ).matched,
    ).toEqual(['day', 'hour', 'minute', 'month', 'second', 'year'])

    // DD-MM-YYYY does NOT bind as year 5
    expect(
      validateTimeExpression({ type: 'DATE', year: 2027, month: 3, day: 5 }, '05-03-2027', [
        'en-GB',
      ]).parts,
    ).toEqual({ year: 'matched', month: 'matched', day: 'matched' })
    expect(
      validateTimeExpression({ type: 'DATE', year: 5, month: 3, day: 2027 }, '05-03-2027', [
        'en-GB',
      ]).disagreed,
    ).toEqual(expect.arrayContaining(['day', 'year']))
  })
})

describe('[fix-76] [metior-hard-cases] Intl compound units and Bidi_Control stripping', () => {
  test('readUnitName reads ECMA-402 sanctioned compound units across locales', () => {
    expect(readUnitName('km/h', ['en'])).toEqual(['km/h'])
    expect(readUnitName('kilometers per hour', ['en'])).toEqual(['km/h'])
    expect(readUnitName('mph', ['en'])).toEqual(['[mi_i]/h'])
    expect(readUnitName('miles per hour', ['en'])).toEqual(['[mi_i]/h'])
    expect(readUnitName('m/s', ['en'])).toEqual(['m/s'])
    expect(readUnitName('meters per second', ['en'])).toEqual(['m/s'])
    expect(readUnitName('mpg', ['en'])).toEqual(['[mi_i]/[gal_us]'])
    expect(readUnitName('L/km', ['en'])).toEqual(['L/km'])
    expect(readUnitName('kilómetros por hora', ['es'])).toEqual(['km/h'])
    expect(readUnitName('km/h', ['ja'])).toEqual(['km/h'])

    for (const u of [
      'kilometer-per-hour',
      'mile-per-hour',
      'meter-per-second',
      'liter-per-kilometer',
      'mile-per-gallon',
    ]) {
      for (const loc of ['en', 'es', 'fr', 'de', 'ja']) {
        for (const name of intlUnitNames(u, loc)) {
          expect(readUnitName(name, [loc]).length).toBeGreaterThan(0)
        }
      }
    }
  })

  test('readUnitName strips Bidi_Control characters from unit names (ar %, he PB, he B)', () => {
    expect(readUnitName('%', ['ar'])).toEqual(['%'])
    expect(readUnitName('PB', ['he'])).toEqual(['PBy'])
    expect(readUnitName('B', ['he'])).toEqual(['By'])
  })

  test('readMarks round-trips Intl.NumberFormat across host numberLocales (excluding ff-Adlm)', () => {
    for (const loc of numberLocales()) {
      if (loc.startsWith('ff-Adlm')) continue
      const formatted = new Intl.NumberFormat(loc).format(-1234.5)
      const parsed = readMarks(formatted)
      expect(parsed, `${loc}: ${formatted}`).not.toBeNull()
      expect(parsed!.readings).toContain('-1234.5')
    }
  })
})

describe('[fix-77] [metior-hard-cases] compound day units and linear trend', () => {
  test('amountToCalendarDuration rejects 10.d, d/2 and other compound/scaled time units as null; addAmountToTime throws invalid_value', () => {
    for (const [value, unit] of [
      ['1', '10.d'],
      ['2', 'd/2'],
      ['1', '2.wk'],
      ['1', 'mo/2'],
      ['1', '1.a'],
      ['1', '24.h'],
      ['1', 'min/2'],
      ['1', '10.s'],
      ['1', 'd2'],
    ] as const) {
      expect(amountToCalendarDuration(pt(value, unit))).toBeNull()
    }
    expect(codeOf(() => addAmountToTime(point('2026-03-10', 'day'), pt('1', '10.d')))).toBe(
      'invalid_value',
    )
    expect(codeOf(() => addAmountToTime(point('2026-03-10', 'day'), pt('2', 'd/2')))).toBe(
      'invalid_value',
    )
  })

  test('aggregate trend over 10,000 day-precision items runs in linear/near-linear time and returns exact slope', () => {
    const startSec = parseInstant('2026-01-01T00:00:00Z').sec
    const items: TimedAmount[] = Array.from({ length: 10_000 }, (_, i) => {
      const instant: Instant = { sec: startSec + BigInt(i) * 86_400n, ns: 0 }
      const d = new Date(Number(instant.sec) * 1000).toISOString().slice(0, 10)
      return {
        amount: pt(String(i * 0.5), 'kg'),
        at: point(d, 'day', 'UTC'),
      }
    })
    const t0 = performance.now()
    const res = aggregate(items, 'trend', { trendPer: 'd' })
    const elapsed = performance.now() - t0
    expect(elapsed).toBeLessThan(2000)
    expect(res.status).toBe('ok')
    if (res.status !== 'ok') return
    expect(res.count).toBe(10_000)
    expect(res.value.unit).toBe('kg/d')
    expect(cmp(toDec((res.value.magnitude as { value: string }).value), toDec('0.5'))).toBe(0)
  }, 90_000)
})

describe('[fix-78] [metior-hard-cases] Call 4b: EDTF short years refused and Level 2 S truncation', () => {
  test('parseEdtf refuses 1- to 3-digit bare years as invalid_value', () => {
    for (const bad of ['1', '19', '201', '-1', '-19', '-201', '19~', '19/20', '19/2000']) {
      expect(codeOf(() => parseEdtf(bad))).toBe('invalid_value')
    }
    expect(parseEdtf('0001')).toMatchObject({ kind: 'point', at: '0001', precision: 'year' })
    expect(parseEdtf('0019')).toMatchObject({ kind: 'point', at: '0019', precision: 'year' })
    expect(parseEdtf('0201')).toMatchObject({ kind: 'point', at: '0201', precision: 'year' })
  })

  test('EDTF Level 2 S truncates: 1950S2 is 1900..1999; Y-66500000S2 is -66,999,999..-66,000,000', () => {
    const s1950 = effectiveSpan(parseEdtf('1950S2') as TimePoint, Z0)
    const s1999 = effectiveSpan(parseEdtf('1999S2') as TimePoint, Z0)
    expectSpan(s1950, utc(1900, 1, 1), utc(2000, 1, 1))
    expect(s1999).toEqual(s1950)
    expect(sameSpan(parseEdtf('1950S2') as TimePoint, parseEdtf('1999S2') as TimePoint, Z0)).toBe(
      true,
    )

    const y66 = effectiveSpan(parseEdtf('Y-66000000S2') as TimePoint, Z0)
    const y665 = effectiveSpan(parseEdtf('Y-66500000S2') as TimePoint, Z0)
    const exactStart = effectiveSpan(point('Y-66999999', 'year'), Z0).start!
    const exactEnd = effectiveSpan(point('Y-66000000', 'year'), Z0).end!
    expect(y66).toEqual(y665)
    expectSpan(y665, exactStart, exactEnd)

    const y171 = effectiveSpan(parseEdtf('Y171010000S3') as TimePoint, Z0)
    expectSpan(
      y171,
      effectiveSpan(point('Y171000000', 'year'), Z0).start!,
      effectiveSpan(point('Y171999999', 'year'), Z0).end!,
    )

    // 0500S1 covers 500..599, approx widens tenfold to 0..1000
    expectSpan(effectiveSpan(parseEdtf('0500S1') as TimePoint, Z0), utc(500, 1, 1), utc(600, 1, 1))
    expectSpan(
      effectiveSpan({ ...(parseEdtf('0500S1') as TimePoint), approx: true }, Z0),
      utc(0, 1, 1),
      utc(1000, 1, 1),
    )
  })
})

describe('[fix-79] [metior-hard-cases] Call 2A: diffAsAmount smallest-unit rounding and expandRecurrence expansion_limit', () => {
  test('[fix-79] diffAsAmount truncates toward zero with unit as both largest and smallest unit', () => {
    const day = (at: string): TimePoint => ({ kind: 'point', at, precision: 'day' })
    const valueOf = (from: string, to: string, unit: string, zone = Z0): string => {
      const res = diffAsAmount(day(from), day(to), unit, zone)
      expect(res.status).toBe('ok')
      if (res.status !== 'ok') throw new Error('expected ok')
      return (res.value.magnitude as { value: string }).value
    }

    expect(valueOf('2028-02-29', '2029-02-28', 'a', 'UTC')).toBe('1')
    expect(valueOf('2028-02-29', '2029-02-28', 'a', MADRID)).toBe('1')
    expect(valueOf('2028-02-29', '2029-02-27', 'a', 'UTC')).toBe('0')

    expect(valueOf('2026-01-31', '2026-02-28', 'mo', 'UTC')).toBe('1')
    expect(valueOf('2026-01-31', '2026-02-28', 'mo', MADRID)).toBe('1')
    expect(valueOf('2026-01-31', '2026-02-27', 'mo', 'UTC')).toBe('0')

    // Leap year February: 28 Feb 2024 is 0 mo from 31 Jan 2024; 29 Feb 2024 is 1 mo
    expect(valueOf('2024-01-31', '2024-02-28', 'mo', 'UTC')).toBe('0')
    expect(valueOf('2024-01-31', '2024-02-29', 'mo', 'UTC')).toBe('1')
  })

  test('[metior-hard-cases] Call 2A: expandRecurrence throws TimeError expansion_limit past walk limits while short windows and 500-cap succeed', () => {
    // With COUNT=5: walks from 1988-02-29 (#1) and exceeds 10,000 empty daily periods before 2016-02-29 (#2)
    const countedSparseDaily: Recurrence = {
      kind: 'recurrence',
      rule: 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO;COUNT=5',
      start: point('1988-02-29T09:00', 'minute', MADRID),
    }
    expect(
      codeOf(() =>
        expandRecurrence(countedSparseDaily, {
          start: parseInstant('2017-01-01T00:00Z'),
          end: parseInstant('2017-02-01T00:00Z'),
        }),
      ),
    ).toBe('expansion_limit')

    // Without COUNT: walking > 10,000 empty daily periods inside the queried window also throws expansion_limit
    const uncountedSparseDaily: Recurrence = {
      kind: 'recurrence',
      rule: 'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=29;BYDAY=MO',
      start: point('1988-02-29T09:00', 'minute', MADRID),
    }
    expect(
      codeOf(() =>
        expandRecurrence(uncountedSparseDaily, {
          start: parseInstant('1988-03-01T00:00Z'),
          end: parseInstant('2017-01-01T00:00Z'),
        }),
      ),
    ).toBe('expansion_limit')

    // Without COUNT over < 10,000 days (2000..2016 is 5,844 days), it jumps to window.start and returns [] cleanly
    expect(
      expandRecurrence(uncountedSparseDaily, {
        start: parseInstant('2000-01-01T00:00Z'),
        end: parseInstant('2016-01-01T00:00Z'),
      }),
    ).toEqual([])

    // 500-occurrence cap is NOT an error
    const denseMinutely: Recurrence = {
      kind: 'recurrence',
      rule: 'FREQ=MINUTELY;INTERVAL=15',
      start: point('2026-11-30T09:00', 'minute', MADRID),
    }
    const got = expandRecurrence(denseMinutely, {
      start: parseInstant('2026-11-30T00:00Z'),
      end: parseInstant('2026-12-30T00:00Z'),
    })
    expect(got).toHaveLength(500)
  })
})
