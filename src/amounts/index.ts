import {
  cmp,
  divRatios,
  formatDec,
  mulRatios,
  subRatios,
  toDec,
  toWhole,
  type Ratio,
} from '../decimal/index.ts'
import { shapeOrderRank } from '../metior.rules.canon.ts'
import type { MagnitudeKind } from '../metior.types.canon.ts'
import { toBase, type UnitInfo } from '../units/index.ts'
import { convert, formatResult } from './convert.ts'
import { dimensionKey, sameText, scaleKindOf } from './dimension.ts'
import {
  baseOf,
  comparePlaces,
  finestOf,
  highPlace,
  intervalOf,
  lowPlace,
  meets,
  UNREAD,
  unitOf,
} from './interval.ts'
import { Amount } from './schema.ts'

export { Amount, convert, dimensionKey, finestOf, formatResult, intervalOf, scaleKindOf }
export type { End, Interval } from './interval.ts'

/** The coarsest written resolution of a group and the origin its keys count from, both in base units. */
export type Grid = { step: Ratio; origin: Ratio }

/** The group's grid; null when the group is empty or holds more than one dimension key. */
export function gridOf(group: readonly Amount[]): Grid | null {
  const [first] = group
  if (!first) return null
  const key = dimensionKey(first)
  let best: { step: Ratio; code: string; origin: Ratio } | null = null
  for (const a of group) {
    if (dimensionKey(a) !== key) return null
    const unit = unitOf(a)
    const step = mulRatios(finestOf(a), unit.factor)
    const order = best ? cmp(step, best.step) : 1
    if (best && (order < 0 || (order === 0 && unit.code >= best.code))) continue
    // Only an offset unit's zero is not base zero: a Celsius grid's lines fall on whole degrees.
    best = { step, code: unit.code, origin: toBase(toDec('0'), unit, a.isDelta) }
  }
  return best && { step: best.step, origin: best.origin }
}

/** A code the package no longer reads has no grid and compares only exactly: its key is the exact value. */
const isUnread = (unit: UnitInfo): boolean => unit.dimension.startsWith(UNREAD)

const keyOfBase = (base: Ratio, grid: Grid, exact: boolean): string =>
  exact
    ? `${formatDec(base.n)}/${formatDec(base.d)}`
    : String(toWhole(divRatios(subRatios(base, grid.origin), grid.step)))

/**
 * The amount's key on the grid: equal keys are the same value on it. A point's key is its whole
 * number of steps; an unread code's is its exact value, whatever the grid.
 */
export function keyOf(a: Amount, grid: Grid): string {
  const m = a.magnitude
  const unit = unitOf(a)
  const exact = isUnread(unit)
  const key = (text: string): string => keyOfBase(baseOf(text, a, unit), grid, exact)
  if (m.kind === 'point') return key(m.value)
  const { low, high } = intervalOf(a)
  const end = (e: { value: Ratio } | null): string => (e ? keyOfBase(e.value, grid, exact) : '')
  if (m.kind === 'estimate') {
    const level = m.level === undefined ? '' : sameText(m.level)
    return `estimate ${key(m.value)} ${end(low)} ${end(high)} ${m.basis ?? ''} ${level}`
  }
  const flags = `${m.minExclusive ? '(' : '['}${m.maxExclusive ? ')' : ']'}`
  return `range ${end(low)} ${end(high)} ${flags}`
}

/** One rule for every pair: equal dimension keys, the same shape, and equal keys on the grid, `gridOf([a, b])` when none is given. `approx` is never compared. */
export function sameValue(a: Amount, b: Amount, grid?: Grid): boolean {
  if (dimensionKey(a) !== dimensionKey(b) || a.magnitude.kind !== b.magnitude.kind) return false
  const on = grid ?? gridOf([a, b])
  return on !== null && keyOf(a, on) === keyOf(b, on)
}

function specShapeOf(m: Amount['magnitude']): MagnitudeKind {
  if (m.kind === 'point') return 'point'
  if (m.kind === 'range') return 'range'
  return m.spread.kind === 'plus_minus' ? 'estimate_pm' : 'estimate_bounds'
}

const compareText = (a: string | undefined, b: string | undefined): number =>
  a === b ? 0 : a === undefined ? -1 : b === undefined ? 1 : a < b ? -1 : 1

const compareLevel = (a: string | undefined, b: string | undefined): number =>
  a === undefined || b === undefined ? compareText(a, b) : cmp(toDec(a), toDec(b))

/** Exact and with no grid: centre, low end, high end, then shape, basis, level and the exclusive flags; null across dimension keys. */
export function compareOrder(a: Amount, b: Amount): -1 | 0 | 1 | null {
  if (dimensionKey(a) !== dimensionKey(b)) return null
  const x = intervalOf(a)
  const y = intervalOf(b)
  const ma = a.magnitude
  const mb = b.magnitude
  const order =
    cmp(x.centre, y.centre) ||
    comparePlaces(lowPlace(x.low), lowPlace(y.low)) ||
    comparePlaces(highPlace(x.high), highPlace(y.high)) ||
    shapeOrderRank(specShapeOf(ma)) - shapeOrderRank(specShapeOf(mb)) ||
    compareText(
      ma.kind === 'estimate' ? ma.basis : undefined,
      mb.kind === 'estimate' ? mb.basis : undefined,
    ) ||
    compareLevel(
      ma.kind === 'estimate' ? ma.level : undefined,
      mb.kind === 'estimate' ? mb.level : undefined,
    ) ||
    Number(ma.kind === 'range' && ma.minExclusive === true) -
      Number(mb.kind === 'range' && mb.minExclusive === true) ||
    Number(ma.kind === 'range' && ma.maxExclusive === true) -
      Number(mb.kind === 'range' && mb.maxExclusive === true)
  return Math.sign(order) as -1 | 0 | 1
}

/** The two exact intervals share a point, open ends honoured; false across dimension keys. */
export function overlaps(a: Amount, b: Amount): boolean {
  if (dimensionKey(a) !== dimensionKey(b)) return false
  const x = intervalOf(a)
  const y = intervalOf(b)
  return meets(x.low, y.high) && meets(y.low, x.high)
}

/** `a`'s exact interval contains `b`'s; false across dimension keys. */
export function covers(a: Amount, b: Amount): boolean {
  if (dimensionKey(a) !== dimensionKey(b)) return false
  const x = intervalOf(a)
  const y = intervalOf(b)
  return (
    comparePlaces(lowPlace(x.low), lowPlace(y.low)) <= 0 &&
    comparePlaces(highPlace(x.high), highPlace(y.high)) >= 0
  )
}
