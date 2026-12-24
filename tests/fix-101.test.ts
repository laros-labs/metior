import { describe, expect, test } from 'bun:test'
import { Amount, scaleKindOf } from '@laros/metior/amounts'
import { aggregate } from '@laros/metior/bridge'
import { parseInstant, Recurrence, toTimes, type TimeExpression } from '@laros/metior/time'
import { codeOf, point } from './time-helpers.ts'

const MADRID = 'Europe/Madrid'
const ANCHOR = parseInstant('2026-11-24T10:00:00+01:00')

describe('[fix-101] Amount schema validation', () => {
  test('rejects scale with min >= max and returns failure without throwing on non-decimal bounds', () => {
    const equalBounds = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      scale: { min: '10', max: '10' },
    })
    expect(equalBounds.success).toBe(false)

    const invertedBounds = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      scale: { min: '11', max: '10' },
    })
    expect(invertedBounds.success).toBe(false)

    const badMin = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      scale: { min: 'bad', max: '10' },
    })
    expect(badMin.success).toBe(false)

    const badMax = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      scale: { min: '1', max: 'bad' },
    })
    expect(badMax.success).toBe(false)

    const valid = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      scale: { min: '1', max: '10' },
    })
    expect(valid.success).toBe(true)
  })

  test('rejects non-delta currency paired with offset temperature units, accepts delta', () => {
    const badCel = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      unit: 'Cel',
      currency: 'EUR',
    })
    expect(badCel.success).toBe(false)

    const badDegF = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      unit: '[degF]',
      currency: 'USD',
    })
    expect(badDegF.success).toBe(false)

    const deltaCel = Amount.safeParse({
      magnitude: { kind: 'point', value: '5' },
      unit: 'Cel',
      currency: 'EUR',
      isDelta: true,
    })
    expect(deltaCel.success).toBe(true)
  })
})

describe('[fix-101] aggregate trend refusals', () => {
  test('refuses trend over statistical_spread and unbounded_range', () => {
    const spreadResult = aggregate(
      [
        {
          amount: {
            magnitude: {
              kind: 'estimate',
              value: '10',
              spread: { kind: 'plus_minus', delta: '1' },
              basis: 'sd',
            },
            unit: 'm',
          },
          at: point('2026-01-01', 'day', 'Etc/UTC'),
        },
        {
          amount: { magnitude: { kind: 'point', value: '12' }, unit: 'm' },
          at: point('2026-01-02', 'day', 'Etc/UTC'),
        },
      ],
      'trend',
    )
    expect(spreadResult).toEqual({
      status: 'incomplete',
      reason: 'statistical_spread',
      count: 2,
    })

    const unboundedResult = aggregate(
      [
        {
          amount: { magnitude: { kind: 'range', min: '10' }, unit: 'm' },
          at: point('2026-01-01', 'day', 'Etc/UTC'),
        },
        {
          amount: { magnitude: { kind: 'point', value: '12' }, unit: 'm' },
          at: point('2026-01-02', 'day', 'Etc/UTC'),
        },
      ],
      'trend',
    )
    expect(unboundedResult).toEqual({
      status: 'incomplete',
      reason: 'unbounded_range',
      count: 2,
    })
  })
})

describe('[fix-101] daypart modifiers', () => {
  test.each(['START', 'MID', 'END'] as const)('rejects %s on daypart', (mod) => {
    const expr: TimeExpression = {
      type: 'TIME',
      year: 2026,
      month: 11,
      day: 24,
      daypart: 'morning',
      mod,
    }
    expect(codeOf(() => toTimes(expr, ANCHOR, MADRID))).toBe('invalid_value')
  })
})

describe('[fix-101] unread and retired unit scaleKindOf and aggregate', () => {
  test('resolves unread unit with isDelta or scale to oneUnit and refuses aggregate', () => {
    const retiredDelta: Amount = {
      magnitude: { kind: 'point', value: '5' },
      unit: 'qretired_unit',
      isDelta: true,
    }
    const retiredScale: Amount = {
      magnitude: { kind: 'point', value: '5' },
      unit: 'qretired_unit',
      scale: { min: '1', max: '10' },
    }
    expect(scaleKindOf(retiredDelta)).toBe('oneUnit')
    expect(scaleKindOf(retiredScale)).toBe('oneUnit')

    expect(aggregate([{ amount: retiredDelta }], 'mean').status).toBe('ok')
    expect(aggregate([{ amount: retiredDelta }], 'sum').status).toBe('ok')
    expect(aggregate([{ amount: retiredScale }], 'mean').status).toBe('ok')
    expect(aggregate([{ amount: retiredScale }], 'sum').status).toBe('ok')

    for (const op of ['mean', 'sum'] as const) {
      expect(aggregate([{ amount: retiredDelta }, { amount: retiredDelta }], op)).toEqual({
        status: 'incomplete',
        reason: 'unsupported_for_scale_kind',
        count: 2,
      })
      expect(aggregate([{ amount: retiredScale }, { amount: retiredScale }], op)).toEqual({
        status: 'incomplete',
        reason: 'unsupported_for_scale_kind',
        count: 2,
      })
    }
  })
})

describe('[fix-101] Recurrence zone-vs-value precedence', () => {
  test('returns invalid_zone when both zone and precision are invalid', () => {
    const parsed = Recurrence.safeParse({
      kind: 'recurrence',
      rule: 'FREQ=DAILY',
      start: {
        kind: 'point',
        at: '2026-01-01T00:00:00',
        precision: 'second',
        zone: 'Mars/Phobos',
      },
    })
    expect(parsed.success).toBe(false)
    if (!parsed.success) {
      expect(parsed.error.issues[0]?.message).toBe('invalid_zone')
    }
  })
})
