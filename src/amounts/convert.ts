import {
  cmp,
  divRatios,
  formatDec,
  isDecimal,
  mulRatios,
  powerOfTen,
  round,
  toDec,
  type Dec,
  type Ratio,
} from '../decimal/index.ts'
import { fromBase, readUnit, toBase, type UnitInfo } from '../units/index.ts'
import { dimensionKey, scaleKindOf } from './dimension.ts'
import { finestOf, unitOf } from './interval.ts'
import type { Amount } from './schema.ts'

/** A result that ends is checked to this many places, past the last place any written decimal reaches. */
const FULL_PLACES = 500
const MAX_PLACES = 1000

/** The fewest decimal places, from none, whose last place is no coarser than `finest`. */
function placesFor(finest: Dec | Ratio): number {
  let places = 0
  while (places < MAX_PLACES && cmp(finest, powerOfTen(-places)) < 0) places++
  return places
}

/**
 * A converted decimal as text: in full when it ends, every factor being exact, else rounded half away
 * from zero at `places`; null when the result is outside the written grammar.
 */
function writeResult(r: Ratio, places: number): string | null {
  const full = round(r, FULL_PLACES, 'halfAway')
  const whole = formatDec(full)
  if (cmp(full, r) === 0 && isDecimal(whole)) return whole
  return writeAt(r, places)
}

const writeAt = (r: Ratio, places: number): string | null => {
  const text = formatDec(round(r, places, 'halfAway'), places)
  return isDecimal(text) ? text : null
}

/**
 * A computed result as text, rounded once: in full when it ends, else half away from zero at the
 * fewest places whose last place is no coarser than `finest`, the finest written resolution in the
 * result's unit. With `extraPlaces`, as a mean or a trend, always at those places more (82.50).
 * Null when the result is outside the written grammar.
 */
export function formatResult(r: Ratio, finest: Dec | Ratio, extraPlaces = 0): string | null {
  const places = placesFor(finest)
  return extraPlaces === 0 ? writeResult(r, places) : writeAt(r, places + extraPlaces)
}

interface Conversion {
  from: UnitInfo
  to: UnitInfo
  isDelta: boolean
  places: number
}

/** One written decimal of the amount in the target unit; a spread's width converts as a change. */
function convertText(text: string, c: Conversion, isChange = false): string | null {
  const change = c.isDelta || isChange
  return writeResult(fromBase(toBase(toDec(text), c.from, change), c.to, change), c.places)
}

type Magnitude = Amount['magnitude']

function convertMagnitude(m: Magnitude, c: Conversion): Magnitude | null {
  const at = (text: string): string | null => convertText(text, c)
  if (m.kind === 'point') {
    const value = at(m.value)
    return value === null ? null : { ...m, value }
  }
  if (m.kind === 'range') {
    const min = m.min === undefined ? undefined : at(m.min)
    const max = m.max === undefined ? undefined : at(m.max)
    if (min === null || max === null) return null
    return { ...m, ...(min && { min }), ...(max && { max }) }
  }
  const value = at(m.value)
  if (m.spread.kind === 'plus_minus') {
    const delta = convertText(m.spread.delta, c, true)
    return value === null || delta === null ? null : { ...m, value, spread: { ...m.spread, delta } }
  }
  const min = at(m.spread.min)
  const max = at(m.spread.max)
  if (value === null || min === null || max === null) return null
  return { ...m, value, spread: { kind: 'bounds', min, max } }
}

/**
 * The amount exactly in another unit of its dimension key, each decimal rounded once: in full when
 * it ends, else at the fewest places no coarser than its finest
 * written resolution; null across dimension keys, for a scale or a one-unit kind, or an unread code.
 */
export function convert(a: Amount, unit: string): Amount | null {
  const kind = scaleKindOf(a)
  const to = readUnit(unit)
  if (kind === 'scale' || kind === 'oneUnit' || to === null) return null
  const target: Amount = { ...a, unit }
  if (dimensionKey(target) !== dimensionKey(a)) return null
  const from = unitOf(a)
  const finest = divRatios(mulRatios(finestOf(a), from.factor), to.factor)
  const conversion: Conversion = {
    from,
    to,
    isDelta: a.isDelta === true,
    places: placesFor(finest),
  }
  const magnitude = convertMagnitude(a.magnitude, conversion)
  return magnitude === null ? null : { ...target, magnitude }
}
