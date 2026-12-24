import {
  addRatios,
  cmp,
  divRatios,
  formatDec,
  isDecimal,
  mulRatios,
  powerOfTen,
  round,
  subRatios,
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

type RoundMode = 'halfAway' | 'up' | 'floor' | 'ceiling'

/**
 * A converted decimal as text: in full when it ends, every factor being exact, else rounded in `mode`
 * at `places`; null when the result is outside the written grammar.
 */
function writeResult(r: Ratio, places: number, mode: RoundMode = 'halfAway'): string | null {
  const full = round(r, FULL_PLACES, 'halfAway')
  const whole = formatDec(full)
  if (cmp(full, r) === 0 && isDecimal(whole)) return whole
  return writeAt(r, places, mode)
}

const writeAt = (r: Ratio, places: number, mode: RoundMode = 'halfAway'): string | null => {
  const text = formatDec(round(r, places, mode), places)
  return isDecimal(text) ? text : null
}

/**
 * A computed result as text, rounded once: in full when it ends, else rounded in `mode` at the
 * fewest places whose last place is no coarser than `finest`, the finest written resolution in the
 * result's unit. With `extraPlaces`, as a mean or a trend, always at those places more (82.50).
 * Null when the result is outside the written grammar.
 */
export function formatResult(
  r: Ratio,
  finest: Dec | Ratio,
  extraPlaces = 0,
  mode: RoundMode = 'halfAway',
): string | null {
  const places = placesFor(finest)
  return extraPlaces === 0 ? writeResult(r, places, mode) : writeAt(r, places + extraPlaces, mode)
}

interface Conversion {
  from: UnitInfo
  to: UnitInfo
  isDelta: boolean
  places: number
  fixedPlaces: boolean
}

const writeConverted = (r: Ratio, c: Conversion, mode: RoundMode = 'halfAway'): string | null =>
  c.fixedPlaces ? writeAt(r, c.places, mode) : writeResult(r, c.places, mode)

/** One written decimal of the amount in the target unit; a spread's width converts as a change. */
function convertText(
  text: string,
  c: Conversion,
  isChange = false,
  mode: RoundMode = 'halfAway',
): string | null {
  const change = c.isDelta || isChange
  return writeConverted(fromBase(toBase(toDec(text), c.from, change), c.to, change), c, mode)
}

type Magnitude = Amount['magnitude']

function convertMagnitude(m: Magnitude, c: Conversion): Magnitude | null {
  if (m.kind === 'point') {
    const value = convertText(m.value, c)
    return value === null ? null : { ...m, value }
  }
  if (m.kind === 'range') {
    const min = m.min === undefined ? undefined : convertText(m.min, c, false, 'floor')
    const max = m.max === undefined ? undefined : convertText(m.max, c, false, 'ceiling')
    if (min === null || max === null) return null
    return { ...m, ...(min !== undefined && { min }), ...(max !== undefined && { max }) }
  }
  const trueCenter = fromBase(toBase(toDec(m.value), c.from, c.isDelta), c.to, c.isDelta)
  const value = writeConverted(trueCenter, c)
  if (value === null) return null
  if (m.spread.kind === 'plus_minus') {
    const center = toDec(value)
    const trueDelta = fromBase(toBase(toDec(m.spread.delta), c.from, true), c.to, true)
    const lowDiff = subRatios(center, subRatios(trueCenter, trueDelta))
    const highDiff = subRatios(addRatios(trueCenter, trueDelta), center)
    const needed = cmp(highDiff, lowDiff) >= 0 ? highDiff : lowDiff
    const delta = writeConverted(needed, c, 'up')
    return delta === null ? null : { ...m, value, spread: { ...m.spread, delta } }
  }
  const min = convertText(m.spread.min, c, false, 'floor')
  const max = convertText(m.spread.max, c, false, 'ceiling')
  if (min === null || max === null) return null
  return { ...m, value, spread: { kind: 'bounds', min, max } }
}

/**
 * The amount exactly in another unit of its dimension key, each decimal rounded once: in full when
 * it ends, else at the fewest places no coarser than its finest written resolution. With
 * `extraPlaces` (such as a single-item mean), always writes that many places more; null across
 * dimension keys, for a scale or a one-unit kind, or an unread code.
 */
export function convert(a: Amount, unit: string, extraPlaces = 0): Amount | null {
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
    places: placesFor(finest) + extraPlaces,
    fixedPlaces: extraPlaces > 0,
  }
  const magnitude = convertMagnitude(a.magnitude, conversion)
  return magnitude === null ? null : { ...target, magnitude }
}
