import {
  compareOrder,
  convert,
  dimensionKey,
  finestOf,
  formatResult,
  intervalOf,
  scaleKindOf,
  type Amount,
  type End,
  type Interval,
} from '../amounts/index.ts'
import {
  addRatios,
  cmp,
  divRatios,
  mulRatios,
  subRatios,
  toDec,
  toRatio,
  type Ratio,
} from '../decimal/index.ts'
import { aggregateScaleAllowed } from '../metior.rules.canon.ts'
import type { AmountScaleKind } from '../metior.types.canon.ts'
import type { AggregateBasis, AggregateResult, IncompleteReason } from '../protocol/index.ts'
import { compareOrder as compareTimes, rawSpan, toNs, type TimePoint } from '../time/index.ts'
import { fromBase, readUnit, type UnitInfo } from '../units/index.ts'
import { secondsBetween } from './diff.ts'

export type AggregateOp = 'count' | 'sum' | 'min' | 'max' | 'mean' | 'latest' | 'trend'
/** An amount, and the time it holds at, which `latest` and `trend` read. */
export interface TimedAmount {
  amount: Amount
  at?: TimePoint
}
/** The unit to answer in, and trend's time unit, a UCUM code of dimension s (`a` when left out). */
export interface AggregateOptions {
  unit?: string
  trendPer?: string
}

type Result = AggregateResult<Amount>

const ZERO = toRatio(toDec('0'))
const incomplete = (reason: IncompleteReason, count: number): Result => ({
  status: 'incomplete',
  reason,
  count,
})

const unitInfoOf = (a: Amount): UnitInfo | null => readUnit(a.unit ?? '1')

function basisOf(items: readonly TimedAmount[], coarsest?: string): AggregateBasis {
  return {
    hasApprox: items.some((i) => i.amount.approx === true),
    hasRanges: items.some((i) => i.amount.magnitude.kind !== 'point'),
    ...(coarsest !== undefined && { coarsestResolution: coarsest }),
  }
}

/** The result as one amount, `approx` when any input is. */
const ok = (items: readonly TimedAmount[], value: Amount, coarsest?: string): Result => ({
  status: 'ok',
  value: items.some((i) => i.amount.approx) ? { ...value, approx: true } : value,
  count: items.length,
  basis: basisOf(items, coarsest),
})

/** The amount in the asked unit, as written when it is already in it; null when it does not convert. */
function inUnit(a: Amount, unit: string | undefined): Amount | null {
  if (unit === undefined || unit === (a.unit ?? '1')) return a
  return convert(a, unit)
}

/** Why a group of several dimension keys is incomplete: only currencies differ, only scales, or more. */
function mixedReason(amounts: readonly Amount[]): IncompleteReason {
  const keysWithout = (strip: (a: Amount) => Amount): number =>
    new Set(amounts.map((a) => dimensionKey(strip(a)))).size
  const noCurrency = (a: Amount): Amount => ({
    ...a,
    currency: undefined,
    currencyPower: undefined,
  })
  if (keysWithout(noCurrency) === 1) return 'mixed_currencies'
  if (keysWithout((a) => ({ ...a, scale: undefined })) === 1) return 'mixed_scales'
  return 'mixed_dimensions'
}

function byKey(items: readonly TimedAmount[]): Map<string, TimedAmount[]> {
  const groups = new Map<string, TimedAmount[]>()
  for (const item of items) {
    const key = dimensionKey(item.amount)
    const list = groups.get(key)
    if (list) list.push(item)
    else groups.set(key, [item])
  }
  return groups
}

/** Several dimension keys: incomplete, with each group's own value when every group has one. */
function acrossKeys(
  items: readonly TimedAmount[],
  groups: Map<string, TimedAmount[]>,
  op: AggregateOp,
  options: AggregateOptions,
): Result {
  const reason = mixedReason(items.map((i) => i.amount))
  const values = [...groups].map(([key, group]) => {
    const unit = options.unit !== undefined && group[0] && convert(group[0].amount, options.unit)
    const result = aggregateKey(group, op, unit ? options : { ...options, unit: undefined })
    return result.status === 'ok' ? { key, value: result.value, count: group.length } : null
  })
  const complete = values.every((v) => v !== null)
  return {
    ...incomplete(reason, items.length),
    ...(complete && { groups: values.filter((v) => v !== null) }),
  }
}

/** The latest item by its time, the later in the list on a tie; any item with no time is `inexact_time`. */
function latest(items: readonly TimedAmount[], options: AggregateOptions): Result {
  let last: TimedAmount | undefined
  for (const item of items) {
    if (item.at === undefined) return incomplete('inexact_time', items.length)
    // A floating time is `missing_zone` even alone, as everywhere in time.
    rawSpan(item.at)
    if (!last?.at || compareTimes(item.at, last.at) >= 0) last = item
  }
  const value = last && inUnit(last.amount, options.unit)
  return value ? ok(items, value) : incomplete('mixed_dimensions', items.length)
}

/** `min` or `max` by the amounts' own order, given whole; an open end on the side it needs is `unbounded_range`. */
function extreme(items: readonly TimedAmount[], op: 'min' | 'max', unit?: string): Result {
  if (items.length === 1 && items[0]) {
    const value = inUnit(items[0].amount, unit)
    return value ? ok(items, value) : incomplete('mixed_dimensions', 1)
  }
  const open = items.some(({ amount: { magnitude: m } }) =>
    m.kind === 'range' ? (op === 'min' ? m.min : m.max) === undefined : false,
  )
  if (open) return incomplete('unbounded_range', items.length)
  const sign = op === 'min' ? -1 : 1
  let pick: Amount | undefined
  for (const { amount } of items)
    if (!pick || (compareOrder(amount, pick) ?? 0) * sign > 0) pick = amount
  const value = pick && inUnit(pick, unit)
  return value ? ok(items, value) : incomplete('mixed_dimensions', items.length)
}

/** The units of one group: each item's, and the result's, which `options.unit` names, else the first item's. */
interface Units {
  infos: UnitInfo[]
  to: UnitInfo
  code: string
  /** The finest written resolution among the items, in base units. */
  finest: Ratio
  coarsest: Ratio
}

function unitsOf(items: readonly TimedAmount[], unit: string | undefined): Units | null {
  const infos = items.map((i) => unitInfoOf(i.amount))
  const [first] = items
  const code = unit ?? first?.amount.unit ?? '1'
  const to = readUnit(code)
  if (!first || !to || infos.some((i) => i === null)) return null
  if (dimensionKey({ ...first.amount, unit: code }) !== dimensionKey(first.amount)) return null
  const known = infos as UnitInfo[]
  const steps = items.map((i, at) => mulRatios(finestOf(i.amount), (known[at] as UnitInfo).factor))
  const finest = steps.reduce((x, y) => (cmp(y, x) < 0 ? y : x))
  const coarsest = steps.reduce((x, y) => (cmp(y, x) > 0 ? y : x))
  return { infos: known, to, code, finest, coarsest }
}

function coarsestOf(units: Units): string | undefined {
  const step = divRatios(units.coarsest, units.to.factor)
  return formatResult(step, step) ?? undefined
}

/** A sum or a mean (`over` the count) worked out in base units, converted once into the result's unit. */
function total(items: readonly TimedAmount[], units: Units, over?: number): Result {
  const first = items[0]?.amount
  const ends = items.map((i) => intervalOf(i.amount))
  if (!first || ends.some((e) => e.low === null || e.high === null))
    return incomplete('unbounded_range', items.length)
  const sum = (pick: (e: Interval) => End | null): Ratio =>
    ends.reduce<Ratio>((s, e) => addRatios(s, pick(e)?.value ?? ZERO), ZERO)
  const extra = over === undefined ? 0 : 2
  const isDelta = first.isDelta === true
  const finest = divRatios(units.finest, units.to.factor)
  const write = (
    base: Ratio,
    mode: 'halfAway' | 'floor' | 'ceiling' = 'halfAway',
  ): string | null => {
    const shared = over === undefined ? base : divRatios(base, toDec(String(over)))
    return formatResult(fromBase(shared, units.to, isDelta), finest, extra, mode)
  }
  const coarsest = coarsestOf(units)
  const allPoints = items.every((i) => i.amount.magnitude.kind === 'point')
  const { magnitude: _m, approx: _a, ...rest } = first
  let shape: Amount['magnitude']
  if (allPoints) {
    const value = write(
      sum((e) => e.low),
      'halfAway',
    )
    if (value === null) return incomplete('unbounded_range', items.length)
    shape = { kind: 'point', value }
  } else {
    const low = write(
      sum((e) => e.low),
      'floor',
    )
    const high = write(
      sum((e) => e.high),
      'ceiling',
    )
    if (low === null || high === null) return incomplete('unbounded_range', items.length)
    shape = {
      kind: 'range',
      min: low,
      max: high,
      ...(ends.some((e) => e.low?.open) && { minExclusive: true }),
      ...(ends.some((e) => e.high?.open) && { maxExclusive: true }),
    }
  }
  // A plain number names no unit, as written.
  const unit = first.unit === undefined && units.code === '1' ? {} : { unit: units.code }
  return ok(items, { ...rest, ...unit, magnitude: shape }, coarsest)
}

/** A trend's numerator: the result's unit, or for an offset unit its step's base unit, since a change of degrees has no offset. */
const trendNumerator = (units: Units): string =>
  units.to.kind === 'offset' ? units.to.dimension : units.code

/** A UCUM term as one factor of a quotient: a compound in parentheses. */
const asFactor = (code: string): string => (/^[^./()]+$/.test(code) ? code : `(${code})`)

/** A trend's unit, built as a UCUM term: its numerator over `per`. */
function trendUnit(a: Amount, numerator: string, per: string): string {
  return `${a.scale === undefined ? asFactor(numerator) : '1'}/${asFactor(per)}`
}

/** A time whose start is known: neither `approx` (its period widens) nor `sigDigits` (only some digits of its year are known). */
const isExact = (t: TimePoint | undefined): t is TimePoint =>
  t !== undefined && t.approx !== true && t.sigDigits === undefined

/** The least-squares slope of `ys` over `xs`: (nΣxy − ΣxΣy) / (nΣx² − (Σx)²). */
function slopeOf(xs: readonly Ratio[], ys: readonly Ratio[]): Ratio {
  const n = toDec(String(xs.length))
  const sum = (values: readonly Ratio[]): Ratio => values.reduce<Ratio>(addRatios, ZERO)
  const sx = sum(xs)
  const sy = sum(ys)
  const sxy = sum(xs.map((x, at) => mulRatios(x, ys[at] ?? ZERO)))
  const sxx = sum(xs.map((x) => mulRatios(x, x)))
  return divRatios(
    subRatios(mulRatios(n, sxy), mulRatios(sx, sy)),
    subRatios(mulRatios(n, sxx), mulRatios(sx, sx)),
  )
}

/**
 * The least-squares slope of the centres over exact seconds from the first time, in the items' unit
 * per `trendPer` (`a` when left out), each time counted from the start of its period at any precision.
 * Fewer than two distinct times is `insufficient_points`; no time, `approx` or `sigDigits` is
 * `inexact_time`; a floating time, which the caller places in its context zone, is `missing_zone`.
 */
function trend(items: readonly TimedAmount[], units: Units, options: AggregateOptions): Result {
  const per = options.trendPer ?? 'a'
  const perInfo = readUnit(per)
  const first = items[0]?.amount
  if (!first || !perInfo || perInfo.dimension !== 's')
    return incomplete('mixed_dimensions', items.length)
  const times = items.map((i) => i.at)
  if (!times.every(isExact)) return incomplete('inexact_time', items.length)
  const starts = (times as TimePoint[]).map((t) => rawSpan(t).start)
  const [origin] = starts
  if (!origin) return incomplete('insufficient_points', items.length)
  const firstStart = toNs(origin)
  let hasDistinct = false
  const xs = starts.map((start) => {
    if (!hasDistinct && toNs(start) !== firstStart) hasDistinct = true
    return secondsBetween(origin, start)
  })
  if (!hasDistinct) return incomplete('insufficient_points', items.length)
  const ys = items.map((i) => intervalOf(i.amount).centre)
  // Base units per second, then the numerator's unit per `per`, both read by the unit module.
  const numerator = trendNumerator(units)
  const factor = readUnit(numerator)?.factor
  if (!factor) return incomplete('mixed_dimensions', items.length)
  const slope = mulRatios(divRatios(slopeOf(xs, ys), factor), perInfo.factor)
  const value = formatResult(slope, divRatios(units.finest, factor), 2)
  if (value === null) return incomplete('inexact_time', items.length)
  const { magnitude: _m, approx: _a, scale: _s, isDelta: _d, ...rest } = first
  const unit = trendUnit(first, numerator, per)
  return ok(items, { ...rest, unit, magnitude: { kind: 'point', value } })
}

const STATISTICAL_BASES = new Set(['sd', 'se', 'ci', 'iqr'])

const hasStatisticalSpread = (items: readonly TimedAmount[]): boolean =>
  items.some(
    (i) =>
      i.amount.magnitude.kind === 'estimate' &&
      i.amount.magnitude.basis !== undefined &&
      STATISTICAL_BASES.has(i.amount.magnitude.basis),
  )

const isUnboundedRange = (a: Amount): boolean =>
  a.magnitude.kind === 'range' && (a.magnitude.min === undefined || a.magnitude.max === undefined)

function meanSingle(
  first: Amount,
  items: readonly TimedAmount[],
  options: AggregateOptions,
): Result {
  const info = unitInfoOf(first)
  if (info === null || info.kind === 'oneUnit') {
    const value = inUnit(first, options.unit)
    return value ? ok(items, value) : incomplete('mixed_dimensions', 1)
  }
  const units = unitsOf(items, options.unit)
  if (!units) return incomplete('mixed_dimensions', 1)
  const unscaled = first.scale !== undefined ? { ...first, scale: undefined } : first
  const converted = convert(unscaled, units.code, 2)
  if (!converted) return incomplete('unbounded_range', 1)
  const withScale = first.scale !== undefined ? { ...converted, scale: first.scale } : converted
  const { unit: _u, ...plain } = withScale
  const value = first.unit === undefined && options.unit === undefined ? plain : withScale
  return ok(items, value, coarsestOf(units))
}

function scaleAllowed(op: AggregateOp, kind: ReturnType<typeof scaleKindOf>): boolean {
  const sk: AmountScaleKind = kind === 'oneUnit' ? 'one_unit' : kind
  return aggregateScaleAllowed(op, sk, true)
}

/** Every op but `count` and `latest` over one dimension key: kinds of scale, ranges and the result's unit. */
function aggregateKey(
  items: readonly TimedAmount[],
  op: AggregateOp,
  options: AggregateOptions,
): Result {
  const first = items[0]?.amount
  if (!first) return { status: 'empty', count: 0 }
  const kind = scaleKindOf(first)
  if (op === 'min' || op === 'max') return extreme(items, op, options.unit)
  if (op === 'trend' && items.length < 2) return incomplete('insufficient_points', items.length)
  if (items.length === 1) {
    if (
      op === 'sum' ||
      kind === 'oneUnit' ||
      hasStatisticalSpread(items) ||
      isUnboundedRange(first)
    ) {
      const value = inUnit(first, options.unit)
      return value ? ok(items, value) : incomplete('mixed_dimensions', 1)
    }
    return meanSingle(first, items, options)
  }
  if (items.length >= 2) {
    if (!scaleAllowed(op, kind)) return incomplete('unsupported_for_scale_kind', items.length)
    if ((op === 'sum' || op === 'mean' || op === 'trend') && hasStatisticalSpread(items))
      return incomplete('statistical_spread', items.length)
  }
  const units = unitsOf(items, options.unit)
  if (!units) return incomplete('mixed_dimensions', items.length)
  if (op === 'trend') {
    if (items.some((i) => isUnboundedRange(i.amount)))
      return incomplete('unbounded_range', items.length)
    return trend(items, units, options)
  }
  return total(items, units, op === 'mean' ? items.length : undefined)
}

/**
 * Every aggregate of amounts, worked out exactly in base units and rounded once: none, one, one
 * dimension key in many units, several keys (incomplete, in groups), kinds of scale, ranges and
 * estimates by interval arithmetic, `latest` by time and `trend` over exact seconds. No item is ever
 * left out: the answer uses every item or says why it is incomplete.
 */
export function aggregate(
  items: readonly TimedAmount[],
  op: AggregateOp,
  options: AggregateOptions = {},
): Result {
  if (op === 'count') {
    const value: Amount = { magnitude: { kind: 'point', value: String(items.length) } }
    return { status: 'ok', value, count: items.length, basis: basisOf(items) }
  }
  if (items.length === 0) return { status: 'empty', count: 0 }
  if (op === 'latest') return latest(items, options)
  const groups = byKey(items)
  if (groups.size > 1) return acrossKeys(items, groups, op, options)
  return aggregateKey(items, op, options)
}
