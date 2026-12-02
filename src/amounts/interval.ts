import {
  add,
  addRatios,
  cmp,
  mulRatios,
  resolution,
  sub,
  toDec,
  toRatio,
  type Dec,
  type Ratio,
} from '../decimal/index.ts'
import { readUnit, toBase, toUnlabelledCode, unitLabels, type UnitInfo } from '../units/index.ts'
import type { Amount } from './schema.ts'

/** The start of an unread code's dimension: `unknown:[°]`. */
export const UNREAD = 'unknown:'

/**
 * The unit an amount is in, `1` when it names none; a code the package stopped reading converts never
 * and compares only with itself, its labels keyed apart when UCUM's grammar parses it.
 */
export function unitOf(a: Amount): UnitInfo {
  const code = a.unit ?? '1'
  const read = readUnit(code)
  if (read) return read
  return {
    code,
    dimension: `${UNREAD}${toUnlabelledCode(code) ?? code}`,
    labels: unitLabels(code) ?? { over: [], under: [] },
    factor: toRatio(toDec('1')),
    offset: toRatio(toDec('0')),
    kind: 'oneUnit',
  }
}

/** One end of an exact interval in base units; `open` leaves the number out. */
export interface End {
  value: Ratio
  open: boolean
}

/** An amount's exact interval in base units, an absent end infinite, and its centre. */
export interface Interval {
  low: End | null
  high: End | null
  centre: Ratio
}

const HALF = toDec('0.5')

/** The base value of a written decimal of the amount. */
export const baseOf = (text: string | Dec, a: Amount, unit: UnitInfo): Ratio =>
  toBase(typeof text === 'string' ? toDec(text) : text, unit, a.isDelta)

const closed = (value: Ratio): End => ({ value, open: false })

export function intervalOf(a: Amount): Interval {
  const unit = unitOf(a)
  const base = (text: string | Dec): Ratio => baseOf(text, a, unit)
  const m = a.magnitude
  if (m.kind === 'point')
    return { low: closed(base(m.value)), high: closed(base(m.value)), centre: base(m.value) }
  if (m.kind === 'estimate') {
    const value = toDec(m.value)
    const [low, high] =
      m.spread.kind === 'plus_minus'
        ? [sub(value, toDec(m.spread.delta)), add(value, toDec(m.spread.delta))]
        : [toDec(m.spread.min), toDec(m.spread.max)]
    return { low: closed(base(low)), high: closed(base(high)), centre: base(value) }
  }
  const low = m.min === undefined ? null : { value: base(m.min), open: m.minExclusive === true }
  const high = m.max === undefined ? null : { value: base(m.max), open: m.maxExclusive === true }
  const centre =
    low && high ? mulRatios(addRatios(low.value, high.value), HALF) : (low ?? high)?.value
  // The schema refuses a range with no bound.
  return { low, high, centre: centre ?? toRatio(toDec('0')) }
}

/** The written decimals of a magnitude whose resolution counts: never `level`. */
function decimalsOf(a: Amount): string[] {
  const m = a.magnitude
  if (m.kind === 'point') return [m.value]
  if (m.kind === 'range') return [m.min, m.max].filter((d): d is string => d !== undefined)
  const spread = m.spread.kind === 'plus_minus' ? [m.spread.delta] : [m.spread.min, m.spread.max]
  return [m.value, ...spread]
}

/** One unit of the finest place the amount is written to, in its own unit. */
export const finestOf = (a: Amount): Dec =>
  decimalsOf(a)
    .map(resolution)
    .reduce((x, y) => (cmp(y, x) < 0 ? y : x))

/** Where an end stands: below, at or above its number, an infinite end beyond every number. */
type Place = { infinite: -1 | 1 } | { value: Ratio; nudge: -1 | 0 | 1 }

/** A low end: an open one just above its number. */
export const lowPlace = (end: End | null): Place =>
  end ? { value: end.value, nudge: end.open ? 1 : 0 } : { infinite: -1 }

/** A high end: an open one just below its number. */
export const highPlace = (end: End | null): Place =>
  end ? { value: end.value, nudge: end.open ? -1 : 0 } : { infinite: 1 }

export function comparePlaces(a: Place, b: Place): -1 | 0 | 1 {
  const rankA = 'infinite' in a ? a.infinite : 0
  const rankB = 'infinite' in b ? b.infinite : 0
  if (rankA !== rankB || 'infinite' in a || 'infinite' in b)
    return Math.sign(rankA - rankB) as -1 | 0 | 1
  return cmp(a.value, b.value) || (Math.sign(a.nudge - b.nudge) as -1 | 0 | 1)
}

/** Whether a low end lies at or below a high end, so the two share a point; open ends leave their number out. */
export function meets(low: End | null, high: End | null): boolean {
  if (!low || !high) return true
  const order = cmp(low.value, high.value)
  return low.open || high.open ? order < 0 : order <= 0
}
