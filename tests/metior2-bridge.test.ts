import { describe, expect, test } from 'bun:test'
import { dimensionKey, sameValue } from '@laros/metior/amounts'
import type { Amount } from '@laros/metior/amounts'
import { cmp, toDec } from '@laros/metior/decimal'
import {
  addAmountToTime,
  aggregate,
  amountToCalendarDuration,
  calendarDurationToAmount,
  diffAsAmount,
} from '@laros/metior/bridge'
import type { AggregateResult } from '@laros/metior/protocol'
import type { TimePoint, TimeValue } from '@laros/metior/time'
import { codeOf, point } from './time-helpers.ts'

const A = (value: string, unit?: string, extra: Partial<Amount> = {}): Amount => ({
  magnitude: { kind: 'point', value },
  ...(unit === undefined ? {} : { unit }),
  ...extra,
})
const MADRID = 'Europe/Madrid'
const NY = 'America/New_York'
const text = (a: Amount | null): string => {
  if (!a || a.magnitude.kind !== 'point') throw new Error('expected a point amount')
  return a.magnitude.value
}
const okValue = (r: AggregateResult<Amount>): Amount => {
  if (r.status !== 'ok') throw new Error(`expected ok, got ${JSON.stringify(r)}`)
  return r.value
}
/** A decimal text equals a written decimal, by value. */
const same = (got: string, want: string): boolean => cmp(toDec(got), toDec(want)) === 0

describe('amountToCalendarDuration', () => {
  test.each([
    ['2', 'wk', 'P2W'],
    ['1.5', 'h', 'PT1H30M'],
    ['5400', 's', 'PT1H30M'],
    ['0', 's', 'PT0S'],
    ['-3', 'd', '-P3D'],
    ['-90', 's', '-PT1M30S'],
    ['3', 'mo', 'P3M'],
    ['2', 'a', 'P2Y'],
    ['1', 'd', 'P1D'],
    ['-2', 'wk', '-P2W'],
    ['90', 'min', 'PT1H30M'],
    ['86400', 's', 'PT24H'],
    ['1.5', 'ks', 'PT25M'],
    ['1500', 'ms', 'PT1.5S'],
    ['1', 'ns', 'PT0.000000001S'],
  ])('%s %s is %s', (value, unit, want) => {
    expect(amountToCalendarDuration(A(value, unit))).toBe(want)
  })

  test('1 as (past nine places), 1.5 d, 2 {dog}, 1 kg, an approx amount and a range are null', () => {
    expect(amountToCalendarDuration(A('1', 'as'))).toBeNull()
    expect(amountToCalendarDuration(A('1.5', 'd'))).toBeNull()
    expect(amountToCalendarDuration(A('1.5', 'wk'))).toBeNull()
    expect(amountToCalendarDuration(A('2', '{dog}'))).toBeNull()
    expect(amountToCalendarDuration(A('1', 'kg'))).toBeNull()
    expect(amountToCalendarDuration(A('5', 's', { approx: true }))).toBeNull()
    expect(
      amountToCalendarDuration({ magnitude: { kind: 'range', min: '1', max: '2' }, unit: 'h' }),
    ).toBeNull()
    expect(
      amountToCalendarDuration({
        magnitude: { kind: 'estimate', value: '2', spread: { kind: 'plus_minus', delta: '1' } },
        unit: 'h',
      }),
    ).toBeNull()
    expect(amountToCalendarDuration(A('1', 'h', { scale: { max: '10' } }))).toBeNull()
    expect(amountToCalendarDuration(A('1', 'h', { currency: 'EUR' }))).toBeNull()
    expect(amountToCalendarDuration(A('1', 's{beat}'))).toBeNull()
  })

  test.each([
    ['P2W', '2', 'wk'],
    ['P1Y6M', '18', 'mo'],
    ['P1W2D', '9', 'd'],
    ['PT1H30M', '5400', 's'],
    ['-P3D', '-3', 'd'],
    ['-PT1M30S', '-90', 's'],
    ['P1Y', '1', 'a'],
    ['P3M', '3', 'mo'],
    ['P5D', '5', 'd'],
    ['PT0S', '0', 's'],
    ['PT1.5S', '1.5', 's'],
    ['PT25M', '1500', 's'],
  ])('%s is %s %s', (duration, value, unit) => {
    const a = calendarDurationToAmount(duration)
    expect(a).not.toBeNull()
    expect(a!.unit).toBe(unit)
    expect(same(text(a), value)).toBe(true)
  })

  test.each(['P1DT2H', 'P1M2D', 'P-1D', 'abc', '', 'P', 'PT', '3 days', 'P1.5D'])(
    '%p is null',
    (d) => {
      expect(calendarDurationToAmount(d)).toBeNull()
    },
  )

  test('a round trip of each non-null answer is sameValue with its input', () => {
    for (const a of [
      A('2', 'wk'),
      A('1.5', 'h'),
      A('5400', 's'),
      A('0', 's'),
      A('-3', 'd'),
      A('-90', 's'),
      A('18', 'mo'),
      A('2', 'a'),
    ]) {
      const d = amountToCalendarDuration(a)!
      expect(sameValue(calendarDurationToAmount(d)!, a)).toBe(true)
    }
  })
})

const at = (value: string, precision: TimePoint['precision'], zone?: string): TimePoint =>
  point(value, precision, zone)

describe('diffAsAmount', () => {
  test('28 and 30 March 2026 in Madrid, in d: the spec’s own example', () => {
    expect(diffAsAmount(at('2026-03-28', 'day'), at('2026-03-30', 'day'), 'd', MADRID)).toEqual({
      status: 'ok',
      value: { magnitude: { kind: 'point', value: '2' }, unit: 'd' },
      count: 2,
      basis: { hasApprox: false, hasRanges: false },
    })
  })

  test('the 23-hour day is 1 d', () => {
    const r = diffAsAmount(
      at('2026-03-29T00:00', 'minute', MADRID),
      at('2026-03-30T00:00', 'minute', MADRID),
      'd',
    )
    expect(text(okValue(r))).toBe('1')
  })

  test('[fix-79] 31 January to 28 February is 1 mo (to 27 February is 0 mo); 1 January 2025 to 1 January 2026 is 1 a; wk and mo count whole', () => {
    expect(
      text(okValue(diffAsAmount(at('2026-01-31', 'day'), at('2026-02-28', 'day'), 'mo', MADRID))),
    ).toBe('1')
    expect(
      text(okValue(diffAsAmount(at('2026-01-31', 'day'), at('2026-02-27', 'day'), 'mo', MADRID))),
    ).toBe('0')
    expect(
      text(okValue(diffAsAmount(at('2025-01-01', 'day'), at('2026-01-01', 'day'), 'a', MADRID))),
    ).toBe('1')
    expect(
      text(okValue(diffAsAmount(at('2026-03-01', 'day'), at('2026-03-22', 'day'), 'wk', MADRID))),
    ).toBe('3')
    expect(
      text(okValue(diffAsAmount(at('2026-01-31', 'day'), at('2026-03-31', 'day'), 'mo', MADRID))),
    ).toBe('2')
  })

  test('10:00 and 10:20 at minute, in h, reads 0.33; in min it is 20, and in s (a precision coarser than the unit) it is incomplete', () => {
    const a = at('2026-11-24T10:00', 'minute', MADRID)
    const b = at('2026-11-24T10:20', 'minute', MADRID)
    expect(text(okValue(diffAsAmount(a, b, 'h')))).toBe('0.33')
    expect(same(text(okValue(diffAsAmount(a, b, 'min'))), '20')).toBe(true)
    expect(diffAsAmount(a, b, 's')).toMatchObject({
      status: 'incomplete',
      reason: 'inexact_time',
      count: 2,
    })
  })

  test('an exact result is shown in full: 90 minutes in h is 1.5', () => {
    const r = diffAsAmount(
      at('2026-11-24T10:00', 'minute', MADRID),
      at('2026-11-24T11:30', 'minute', MADRID),
      'h',
    )
    expect(text(okValue(r))).toBe('1.5')
  })

  test('to before from is negative', () => {
    expect(
      same(
        text(okValue(diffAsAmount(at('2026-03-30', 'day'), at('2026-03-28', 'day'), 'd', MADRID))),
        '-2',
      ),
    ).toBe(true)
    expect(
      same(
        text(
          okValue(
            diffAsAmount(
              at('2026-11-24T10:20', 'minute', MADRID),
              at('2026-11-24T10:00', 'minute', MADRID),
              'min',
            ),
          ),
        ),
        '-20',
      ),
    ).toBe(true)
  })

  test('an interval and a partial (both TimeValues) are incomplete, inexact_time, count 2', () => {
    const interval: TimeValue = {
      kind: 'interval',
      start: at('2026-03-01', 'day'),
      end: at('2026-03-05', 'day'),
    }
    const partial: TimeValue = { kind: 'partial', value: '--03-14', precision: 'day' }
    for (const t of [interval, partial]) {
      expect(diffAsAmount(t, at('2026-03-30', 'day'), 'd', MADRID)).toEqual({
        status: 'incomplete',
        reason: 'inexact_time',
        count: 2,
      })
      expect(diffAsAmount(at('2026-03-30', 'day'), t, 'd', MADRID)).toEqual({
        status: 'incomplete',
        reason: 'inexact_time',
        count: 2,
      })
    }
  })

  test('approx, a far year in a calendar unit, and two days in h are incomplete, inexact_time, count 2', () => {
    expect(
      diffAsAmount(
        at('2026-03-28', 'day', undefined),
        { ...at('2026-03-30', 'day'), approx: true },
        'd',
        MADRID,
      ),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time', count: 2 })
    expect(
      diffAsAmount(at('Y-66000000', 'year'), at('Y-65000000', 'year'), 'd', MADRID),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time', count: 2 })
    expect(
      diffAsAmount(at('2026-03-28', 'day'), at('2026-03-30', 'day'), 'h', MADRID),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time', count: 2 })
  })

  test('across two zones: 1 d with no context zone (counted in the first time’s zone), 0 with context zone America/New_York', () => {
    const from = at('2026-03-28T23:30', 'minute', MADRID)
    const to = at('2026-03-29T18:00', 'minute', NY)
    expect(text(okValue(diffAsAmount(from, to, 'd')))).toBe('1')
    expect(text(okValue(diffAsAmount(from, to, 'd', NY)))).toBe('0')
  })

  test('a unit that is not of dimension s is incomplete, mixed_dimensions, count 2', () => {
    expect(
      diffAsAmount(at('2026-03-28', 'day'), at('2026-03-30', 'day'), 'kg', MADRID),
    ).toMatchObject({ status: 'incomplete', reason: 'mixed_dimensions', count: 2 })
    expect(
      diffAsAmount(at('2026-03-28', 'day'), at('2026-03-30', 'day'), 'm', MADRID),
    ).toMatchObject({ status: 'incomplete', reason: 'mixed_dimensions' })
  })

  test('a floating day with no context zone is TimeError missing_zone', () => {
    expect(codeOf(() => diffAsAmount(at('2026-03-28', 'day'), at('2026-03-30', 'day'), 'd'))).toBe(
      'missing_zone',
    )
  })

  test('the coding caller: the first and last of 24 hourly runs on a spring-forward night are 24 h apart', () => {
    const first = at('2026-03-08T05', 'hour', '+00:00')
    const last = at('2026-03-09T04', 'hour', '+00:00')
    expect(same(text(okValue(diffAsAmount(first, last, 'h'))), '23')).toBe(true)
    const nyFirst = at('2026-03-08T00:00', 'minute', NY)
    const nyLast = at('2026-03-09T00:00', 'minute', NY)
    expect(same(text(okValue(diffAsAmount(nyFirst, nyLast, 'h'))), '23')).toBe(true)
    expect(text(okValue(diffAsAmount(nyFirst, nyLast, 'd')))).toBe('1')
  })
})

describe('addAmountToTime', () => {
  test('2026-01-31 plus 1 mo is 2026-02-28; 2026-03-10 plus -3 d is 2026-03-07', () => {
    expect(addAmountToTime(at('2026-01-31', 'day'), A('1', 'mo'))).toMatchObject({
      at: '2026-02-28',
      precision: 'day',
    })
    expect(addAmountToTime(at('2026-03-10', 'day'), A('-3', 'd'))).toMatchObject({
      at: '2026-03-07',
      precision: 'day',
    })
  })

  test('the first 02:30 of 25 October 2026 plus 60 min is the second 02:30 (+01:00)', () => {
    const got = addAmountToTime(at('2026-10-25T02:30', 'minute', MADRID), A('60', 'min'))
    expect(got).toEqual({
      kind: 'point',
      at: '2026-10-25T02:30',
      precision: 'minute',
      zone: '+01:00',
    })
  })

  test('1 kg is TimeError invalid_value; 30 s added to a day is precision_mismatch', () => {
    expect(codeOf(() => addAmountToTime(at('2026-03-10', 'day'), A('1', 'kg')))).toBe(
      'invalid_value',
    )
    expect(codeOf(() => addAmountToTime(at('2026-03-10', 'day'), A('30', 's')))).toBe(
      'precision_mismatch',
    )
  })

  test('a context zone places a floating time: 1 d added across the spring change keeps the wall clock', () => {
    expect(addAmountToTime(at('2026-03-28T09:00', 'minute', MADRID), A('1', 'd'))).toMatchObject({
      at: '2026-03-29T09:00',
    })
    expect(addAmountToTime(at('2026-03-28T09:00', 'minute', MADRID), A('24', 'h'))).toMatchObject({
      at: '2026-03-29T10:00',
    })
  })

  test('adding a negative duration undoes adding the positive: -2 wk and 2 wk', () => {
    const t = at('2026-06-15', 'day')
    expect(addAmountToTime(addAmountToTime(t, A('2', 'wk')), A('-2', 'wk'))).toMatchObject({
      at: '2026-06-15',
    })
  })
})

const timed = (amount: Amount, atText?: string, precision: TimePoint['precision'] = 'minute') => ({
  amount,
  ...(atText ? { at: at(atText, precision, 'UTC') } : {}),
})

describe('aggregate (count, sum, mean, min, max, span, sumPer, rate, latest, trend)', () => {
  test('None: count of none is ok 0; every other op of none is empty', () => {
    const c = aggregate([], 'count')
    expect(c).toMatchObject({ status: 'ok', count: 0 })
    expect(same(text((c as { value: Amount }).value), '0')).toBe(true)
    for (const op of ['sum', 'min', 'max', 'mean', 'latest', 'trend'] as const)
      expect(aggregate([], op)).toEqual({ status: 'empty', count: 0 })
  })

  test('One: sum, min, max, mean and latest of one amount give it, in the asked unit; trend of one is insufficient_points', () => {
    for (const op of ['sum', 'min', 'max', 'mean', 'latest'] as const) {
      const r = aggregate([timed(A('2', 'kg'), '2026-01-01T00:00')], op, { unit: 'g' })
      expect(r).toMatchObject({ status: 'ok', count: 1 })
      expect(same(text(okValue(r)), '2000')).toBe(true)
      expect(okValue(r).unit).toBe('g')
    }
    expect(aggregate([timed(A('2', 'kg'), '2026-01-01T00:00')], 'trend')).toMatchObject({
      status: 'incomplete',
      reason: 'insufficient_points',
      count: 1,
    })
  })

  test('One dimension, many units: 100 Cel in [degF] is 212; 1 kcal/h in kJ/h is 4.184; 180.8 [lb_av] in kg is 82.009500496', () => {
    expect(text(okValue(aggregate([{ amount: A('100', 'Cel') }], 'max', { unit: '[degF]' })))).toBe(
      '212',
    )
    expect(text(okValue(aggregate([{ amount: A('1', 'kcal/h') }], 'sum', { unit: 'kJ/h' })))).toBe(
      '4.184',
    )
    expect(
      text(okValue(aggregate([{ amount: A('180.8', '[lb_av]') }], 'sum', { unit: 'kg' }))),
    ).toBe('82.009500496')
    expect(
      text(okValue(aggregate([{ amount: A('1', '[lb_av]/h') }], 'sum', { unit: 'g/h' }))),
    ).toBe('453.59237')
  })

  test('a result that does not end is rounded at the finest written resolution: 1 [degF] in Cel is -17.2, 82 kg in [lb_av] is 181', () => {
    expect(text(okValue(aggregate([{ amount: A('1', '[degF]') }], 'min', { unit: 'Cel' })))).toBe(
      '-17.2',
    )
    expect(text(okValue(aggregate([{ amount: A('82', 'kg') }], 'sum', { unit: '[lb_av]' })))).toBe(
      '181',
    )
  })

  test('the unit is options.unit, else the first item’s', () => {
    const r = aggregate([{ amount: A('1', 'kg') }, { amount: A('500', 'g') }], 'sum')
    expect(okValue(r).unit).toBe('kg')
    expect(same(text(okValue(r)), '1.5')).toBe(true)
  })

  // `mean` writes two extra decimal places (including one item: `mean` of 100 `Cel` in `[degF]` reads `212.00`)
  test('mean of one item still writes its two extra decimal places: 100 Cel in [degF] is 212.00', () => {
    expect(
      text(okValue(aggregate([{ amount: A('100', 'Cel') }], 'mean', { unit: '[degF]' }))),
    ).toBe('212.00')
  })

  test('mean: 82 and 83 kg is 82.50, with two more places than the finest resolution', () => {
    expect(
      text(okValue(aggregate([{ amount: A('82', 'kg') }, { amount: A('83', 'kg') }], 'mean'))),
    ).toBe('82.50')
  })

  test('the research second caller: readings in mCel and a protocol in [degRe] have one mean, answered in Cel', () => {
    const r = aggregate([{ amount: A('20000', 'mCel') }, { amount: A('16', '[degRe]') }], 'mean', {
      unit: 'Cel',
    })
    expect(okValue(r).unit).toBe('Cel')
    expect(same(text(okValue(r)), '20')).toBe(true)
    expect(sameValue(A('20000', 'mCel'), A('16', '[degRe]'))).toBe(true)
    expect(sameValue(A('20000', 'mCel'), A('20', 'Cel'))).toBe(true)
  })

  test('Many dimensions: 40 EUR and 25 USD sum to incomplete, mixed_currencies, groups 40 EUR and 25 USD', () => {
    const eur = A('40', undefined, { currency: 'EUR' })
    const usd = A('25', undefined, { currency: 'USD' })
    const r = aggregate([{ amount: eur }, { amount: usd }], 'sum')
    expect(r).toMatchObject({ status: 'incomplete', reason: 'mixed_currencies', count: 2 })
    const groups = (r as { groups: { key: string; value: Amount; count: number }[] }).groups
    expect(groups).toHaveLength(2)
    expect(groups.map((g) => g.key).sort()).toEqual([dimensionKey(eur), dimensionKey(usd)].sort())
    expect(groups.find((g) => g.key === dimensionKey(eur))).toMatchObject({ value: eur, count: 1 })
    expect(groups.find((g) => g.key === dimensionKey(usd))).toMatchObject({ value: usd, count: 1 })
  })

  test('mixed_scales when only the scale differs, mixed_dimensions otherwise; count and latest work across dimensions', () => {
    expect(
      aggregate(
        [
          { amount: A('7', undefined, { scale: { max: '10' } }) },
          { amount: A('3', undefined, { scale: { max: '5' } }) },
        ],
        'max',
      ),
    ).toMatchObject({ status: 'incomplete', reason: 'mixed_scales' })
    expect(aggregate([{ amount: A('3', 'kg') }, { amount: A('2', 'm') }], 'sum')).toMatchObject({
      status: 'incomplete',
      reason: 'mixed_dimensions',
      count: 2,
    })
    expect(aggregate([{ amount: A('3', 'kg') }, { amount: A('2', 'm') }], 'mean')).toMatchObject({
      status: 'incomplete',
      reason: 'mixed_dimensions',
    })
    const c = aggregate([{ amount: A('3', 'kg') }, { amount: A('2', 'm') }], 'count')
    expect(c).toMatchObject({ status: 'ok', count: 2 })
    const l = aggregate(
      [timed(A('3', 'kg'), '2026-01-01T00:00'), timed(A('2', 'm'), '2026-02-01T00:00')],
      'latest',
    )
    expect(okValue(l).unit).toBe('m')
  })

  test('[metior-hard-cases] Kinds of scale: 1-item sum/mean return x cleanly; 2+ Cel sum, [pH] mean/trend and scale sum are unsupported_for_scale_kind', () => {
    // 1-item sum/mean return x cleanly (Call 4a)
    expect(aggregate([{ amount: A('20', 'Cel') }], 'sum')).toMatchObject({
      status: 'ok',
      value: A('20', 'Cel'),
      count: 1,
    })
    expect(aggregate([{ amount: A('7.2', '[pH]') }], 'sum')).toMatchObject({
      status: 'ok',
      value: A('7.2', '[pH]'),
      count: 1,
    })
    expect(aggregate([{ amount: A('7.2', '[pH]') }], 'mean')).toMatchObject({
      status: 'ok',
      value: A('7.2', '[pH]'),
      count: 1,
    })
    expect(
      aggregate([{ amount: A('7', undefined, { scale: { max: '10' } }) }], 'sum'),
    ).toMatchObject({
      status: 'ok',
      value: A('7', undefined, { scale: { max: '10' } }),
      count: 1,
    })
    // 2+ items enforce scale-kind limits
    expect(
      aggregate([{ amount: A('20', 'Cel') }, { amount: A('22', 'Cel') }], 'sum'),
    ).toMatchObject({ status: 'incomplete', reason: 'unsupported_for_scale_kind' })
    expect(
      same(
        text(
          okValue(
            aggregate(
              [
                { amount: A('1.5', 'Cel', { isDelta: true }) },
                { amount: A('2.0', 'Cel', { isDelta: true }) },
              ],
              'sum',
            ),
          ),
        ),
        '3.5',
      ),
    ).toBe(true)
    expect(
      same(
        text(okValue(aggregate([{ amount: A('20', 'Cel') }, { amount: A('22', 'Cel') }], 'mean'))),
        '21',
      ),
    ).toBe(true)
    const ph = okValue(
      aggregate([{ amount: A('7.2', '[pH]') }, { amount: A('6.8', '[pH]') }], 'max'),
    )
    expect(ph.unit).toBe('[pH]')
    expect(text(ph)).toBe('7.2')
    expect(
      text(okValue(aggregate([{ amount: A('7.2', '[pH]') }, { amount: A('6.8', '[pH]') }], 'min'))),
    ).toBe('6.8')
    for (const op of ['mean', 'trend'] as const) {
      expect(
        aggregate(
          [
            timed(A('7.2', '[pH]'), '2026-01-01T00:00'),
            timed(A('6.8', '[pH]'), '2026-01-02T00:00'),
          ],
          op,
        ),
      ).toMatchObject({ status: 'incomplete', reason: 'unsupported_for_scale_kind' })
    }
    expect(
      aggregate(
        [
          { amount: A('7', undefined, { scale: { max: '10' } }) },
          { amount: A('8', undefined, { scale: { max: '10' } }) },
        ],
        'sum',
      ),
    ).toMatchObject({ status: 'incomplete', reason: 'unsupported_for_scale_kind' })
  })

  test('[metior-hard-cases] Call 4a Option A: 1-item scale mean writes 2 extra decimal places while preserving scale', () => {
    const twoOnFive = A('2', undefined, { scale: { min: '1', max: '5' } })
    expect(aggregate([{ amount: twoOnFive }], 'mean')).toMatchObject({
      status: 'ok',
      value: {
        magnitude: { kind: 'point', value: '2.00' },
        scale: { min: '1', max: '5' },
      },
      count: 1,
    })
    expect(aggregate([{ amount: twoOnFive }], 'mean', { unit: 'kg' })).toMatchObject({
      status: 'incomplete',
      reason: 'mixed_dimensions',
      count: 1,
    })
    expect(
      aggregate(
        [{ amount: twoOnFive }, { amount: A('4', undefined, { scale: { min: '1', max: '5' } }) }],
        'mean',
      ),
    ).toMatchObject({
      status: 'ok',
      value: {
        magnitude: { kind: 'point', value: '3.00' },
        scale: { min: '1', max: '5' },
      },
      count: 2,
    })
    const tolScale: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '7',
        spread: { kind: 'plus_minus', delta: '1' },
        basis: 'tolerance',
      },
      scale: { max: '10' },
    }
    const tolScaleMean = aggregate([{ amount: tolScale }], 'mean')
    expect(tolScaleMean).toMatchObject({ status: 'ok', count: 1 })
    if (tolScaleMean.status === 'ok') {
      expect(tolScaleMean.value).toEqual({
        magnitude: {
          kind: 'estimate',
          value: '7.00',
          spread: { kind: 'plus_minus', delta: '1.00' },
          basis: 'tolerance',
        },
        scale: { max: '10' },
      })
    }
    const unbasedScale: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '7',
        spread: { kind: 'bounds', min: '6', max: '8' },
      },
      scale: { max: '10' },
    }
    const unbasedScaleMean = aggregate([{ amount: unbasedScale }], 'mean')
    expect(unbasedScaleMean).toMatchObject({ status: 'ok', count: 1 })
    if (unbasedScaleMean.status === 'ok') {
      expect(unbasedScaleMean.value).toEqual({
        magnitude: {
          kind: 'estimate',
          value: '7.00',
          spread: { kind: 'bounds', min: '6.00', max: '8.00' },
        },
        scale: { max: '10' },
      })
      expect('basis' in unbasedScaleMean.value.magnitude).toBe(false)
    }
  })

  test('[metior-hard-cases] Ranges and estimates: (3, 4] plus [1, 2] is (4, 6]; tolerance estimate adds as range; 1-item sd succeeds while 2+ sd returns statistical_spread', () => {
    const open: Amount = {
      magnitude: { kind: 'range', min: '3', minExclusive: true, max: '4' },
      unit: 'kg',
    }
    const closed: Amount = { magnitude: { kind: 'range', min: '1', max: '2' }, unit: 'kg' }
    const sum = okValue(aggregate([{ amount: open }, { amount: closed }], 'sum'))
    expect(sum.magnitude).toMatchObject({ kind: 'range', minExclusive: true })
    const m = sum.magnitude as { min: string; max: string; maxExclusive?: true }
    expect(same(m.min, '4')).toBe(true)
    expect(same(m.max, '6')).toBe(true)
    expect(m.maxExclusive).toBeUndefined()
    const mean = okValue(aggregate([{ amount: open }, { amount: closed }], 'mean')).magnitude as {
      min: string
      max: string
    }
    expect(same(mean.min, '2')).toBe(true)
    expect(same(mean.max, '3')).toBe(true)
    const tol: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '82',
        spread: { kind: 'plus_minus', delta: '0.5' },
        basis: 'tolerance',
      },
      unit: 'kg',
    }
    const withTol = okValue(aggregate([{ amount: tol }, { amount: A('3', 'kg') }], 'sum'))
      .magnitude as { kind: string; min: string; max: string; basis?: string }
    expect(withTol.kind).toBe('range')
    expect(same(withTol.min, '84.5')).toBe(true)
    expect(same(withTol.max, '85.5')).toBe(true)
    expect(withTol.basis).toBeUndefined()
    const sdEst: Amount = {
      magnitude: {
        kind: 'estimate',
        value: '82',
        spread: { kind: 'plus_minus', delta: '0.5' },
        basis: 'sd',
      },
      unit: 'kg',
    }
    expect(aggregate([{ amount: sdEst }], 'sum')).toMatchObject({
      status: 'ok',
      value: sdEst,
      count: 1,
    })
    expect(aggregate([{ amount: sdEst }], 'mean')).toMatchObject({
      status: 'ok',
      value: sdEst,
      count: 1,
    })
    expect(aggregate([{ amount: sdEst }, { amount: A('3', 'kg') }], 'sum')).toMatchObject({
      status: 'incomplete',
      reason: 'statistical_spread',
      count: 2,
    })
    const points = okValue(aggregate([{ amount: A('1', 'kg') }, { amount: A('2', 'kg') }], 'sum'))
    expect(points.magnitude.kind).toBe('point')
  })

  test('an open end: sum or mean of "at least 5 kg", min with "< 200 ms" among "150 ms", max with "≥ 5 kg" among "10 kg" are unbounded_range', () => {
    const atLeast: Amount = { magnitude: { kind: 'range', min: '5' }, unit: 'kg' }
    expect(aggregate([{ amount: atLeast }, { amount: A('3', 'kg') }], 'sum')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
    })
    expect(aggregate([{ amount: atLeast }, { amount: A('3', 'kg') }], 'mean')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
    })
    const under: Amount = {
      magnitude: { kind: 'range', max: '200', maxExclusive: true },
      unit: 'ms',
    }
    expect(aggregate([{ amount: under }, { amount: A('150', 'ms') }], 'min')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
    })
    expect(aggregate([{ amount: atLeast }, { amount: A('10', 'kg') }], 'max')).toMatchObject({
      status: 'incomplete',
      reason: 'unbounded_range',
    })
  })

  test('otherwise min and max pick an item by the order of § 3.1.1 and give it whole', () => {
    const range: Amount = { magnitude: { kind: 'range', min: '1', max: '2' }, unit: 'kg' }
    expect(okValue(aggregate([{ amount: A('3', 'kg') }, { amount: range }], 'min'))).toEqual(range)
    expect(okValue(aggregate([{ amount: A('3', 'kg') }, { amount: range }], 'max'))).toEqual(
      A('3', 'kg'),
    )
    const underOk: Amount = {
      magnitude: { kind: 'range', max: '200', maxExclusive: true },
      unit: 'ms',
    }
    expect(okValue(aggregate([{ amount: underOk }, { amount: A('150', 'ms') }], 'max'))).toEqual(
      underOk,
    )
  })

  test('latest is the item with the latest at, the later item in the list on a tie; an item with no at is incomplete, inexact_time', () => {
    const items = [
      timed(A('1', 'kg'), '2026-03-01T10:00'),
      timed(A('2', 'kg'), '2026-03-05T10:00'),
      timed(A('3', 'kg'), '2026-03-02T10:00'),
    ]
    expect(text(okValue(aggregate(items, 'latest')))).toBe('2')
    const tie = [timed(A('1', 'kg'), '2026-03-05T10:00'), timed(A('2', 'kg'), '2026-03-05T10:00')]
    expect(text(okValue(aggregate(tie, 'latest')))).toBe('2')
    expect(
      aggregate([timed(A('1', 'kg'), '2026-03-01T10:00'), { amount: A('2', 'kg') }], 'latest'),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time' })
  })

  test('trend: 82.0 kg on 1 January 2025 and 82.4 kg on 1 January 2026 is 0.400 kg/a', () => {
    const r = aggregate(
      [
        { amount: A('82.0', 'kg'), at: at('2025-01-01', 'day', 'UTC') },
        { amount: A('82.4', 'kg'), at: at('2026-01-01', 'day', 'UTC') },
      ],
      'trend',
    )
    const v = okValue(r)
    expect(v.unit).toBe('kg/a')
    expect(text(v)).toBe('0.400')
  })

  test('trend: 1 m and 2 m on consecutive UTC days, in cm per day, is 100.00 cm/d (slope in asked unit over trendPer, finest resolution plus two places)', () => {
    const r = aggregate(
      [
        { amount: A('1', 'm'), at: at('2026-03-01', 'day', 'UTC') },
        { amount: A('2', 'm'), at: at('2026-03-02', 'day', 'UTC') },
      ],
      'trend',
      { unit: 'cm', trendPer: 'd' },
    )
    const v = okValue(r)
    expect(v.unit).toBe('cm/d')
    expect(text(v)).toBe('100.00')
  })

  test('trend: 32 degF to 33.8 degF over one UTC day, per day, is 1.000 K/d (offset unit trends in base unit; 0.1 degF is 0.0556 K -> 2 places plus 2 = 4 places)', () => {
    const v = okValue(
      aggregate(
        [
          { amount: A('32', '[degF]'), at: at('2026-03-01', 'day', 'UTC') },
          { amount: A('33.8', '[degF]'), at: at('2026-03-02', 'day', 'UTC') },
        ],
        'trend',
        { trendPer: 'd' },
      ),
    )
    expect(v.unit).toBe('K/d')
    expect(text(v)).toBe('1.0000')
  })

  test('trend with trendPer 60.s is the UCUM term m/(60.s), dimension m.s-1 (parsed as a UCUM term)', () => {
    const v = okValue(
      aggregate(
        [
          { amount: A('1', 'm'), at: at('2026-03-01', 'day', 'UTC') },
          { amount: A('2', 'm'), at: at('2026-03-02', 'day', 'UTC') },
        ],
        'trend',
        { trendPer: '60.s' },
      ),
    )
    expect(v.unit).toBe('m/(60.s)')
  })

  test('latest of one amount at a floating day is missing_zone (missing_zone in latest and trend alike)', () => {
    expect(
      codeOf(() => aggregate([{ amount: A('1', 'm'), at: at('2026-03-01', 'day') }], 'latest')),
    ).toBe('missing_zone')
  })

  test('trend of Cel is in K per day: 20 Cel and 22 Cel two days apart is 1 K/d', () => {
    const r = aggregate(
      [timed(A('20', 'Cel'), '2026-03-01T00:00'), timed(A('22', 'Cel'), '2026-03-03T00:00')],
      'trend',
      { trendPer: 'd' },
    )
    const v = okValue(r)
    expect(v.unit).toBe('K/d')
    expect(same(text(v), '1')).toBe(true)
  })

  test('trend needs two distinct at; a coarse or missing time makes it inexact_time, never a trend of the rest', () => {
    expect(
      aggregate(
        [timed(A('1', 'kg'), '2026-03-01T00:00'), timed(A('2', 'kg'), '2026-03-01T00:00')],
        'trend',
      ),
    ).toMatchObject({ status: 'incomplete', reason: 'insufficient_points' })
    expect(
      aggregate(
        [
          timed(A('1', 'kg'), '2026-03-01T00:00'),
          timed(A('2', 'kg'), '2026-04-01T00:00'),
          { amount: A('3', 'kg') },
        ],
        'trend',
      ),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time' })
    // trend: a coarse time has unknown start (`approx` or `sigDigits`)
    const series = (first: TimePoint) => [
      { amount: A('1', 'kg'), at: first },
      { amount: A('2', 'kg'), at: at('2026-04-01T00:00', 'minute', 'UTC') },
      { amount: A('3', 'kg'), at: at('2026-05-01T00:00', 'minute', 'UTC') },
    ]
    expect(
      aggregate(series({ ...at('2026-03-01T00:00', 'minute', 'UTC'), approx: true }), 'trend'),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time' })
    expect(
      aggregate(series({ ...at('2020', 'year', 'UTC'), sigDigits: 2 }), 'trend'),
    ).toMatchObject({ status: 'incomplete', reason: 'inexact_time' })
    // trend: a floating at is missing_zone
    expect(codeOf(() => aggregate(series(at('2026-03-01', 'day')), 'trend'))).toBe('missing_zone')
  })

  test('trend counts each at from the start of its period in exact seconds at any precision: a month-precision series has a trend', () => {
    const r = aggregate(
      [
        { amount: A('1', 'kg'), at: at('2026-03', 'month', 'UTC') },
        { amount: A('2', 'kg'), at: at('2026-04', 'month', 'UTC') },
        { amount: A('3', 'kg'), at: at('2026-05', 'month', 'UTC') },
      ],
      'trend',
      { trendPer: 'd' },
    )
    expect(r).toMatchObject({ status: 'ok', count: 3 })
    const v = okValue(r)
    expect(v.unit).toBe('kg/d')
    // 0, 31 and 61 days from 1 March: the least-squares slope is 61/1860.67 = 0.0328 kg/d
    expect(Number(text(v))).toBeCloseTo(0.0328, 2)
  })

  test('approx carries: the result has approx and basis.hasApprox when any input does; hasRanges when any is a range or estimate', () => {
    const r = aggregate(
      [{ amount: A('1', 'kg', { approx: true }) }, { amount: A('2', 'kg') }],
      'sum',
    )
    expect(okValue(r).approx).toBe(true)
    expect(r).toMatchObject({ basis: { hasApprox: true, hasRanges: false } })
    const range: Amount = { magnitude: { kind: 'range', min: '1', max: '2' }, unit: 'kg' }
    expect(aggregate([{ amount: range }, { amount: A('2', 'kg') }], 'sum')).toMatchObject({
      basis: { hasApprox: false, hasRanges: true },
    })
    expect(aggregate([{ amount: A('1', 'kg') }, { amount: A('2', 'kg') }], 'sum')).toMatchObject({
      basis: { hasApprox: false, hasRanges: false },
    })
  })

  test('count of many counts every item, across units', () => {
    expect(
      aggregate(
        [{ amount: A('1', 'kg') }, { amount: A('2', 'g') }, { amount: A('3', 'kg') }],
        'count',
      ),
    ).toMatchObject({ status: 'ok', count: 3 })
  })
})
