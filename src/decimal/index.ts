import { Decimal } from 'decimal.js'
import { formatDecError, powError, roundError } from '../metior.rules.canon.ts'

// Source: https://mikemcl.github.io/decimal.js/#Dclone (a clone keeps these settings off the shared constructor)
const PRECISION = 1000
const D = Decimal.clone({ precision: PRECISION, rounding: Decimal.ROUND_HALF_UP })

declare const opaque: unique symbol

/** An exact decimal: a decimal.js value at 1,000 significant digits, opened only by this module. */
export type Dec = { readonly [opaque]: 'Dec' }

/** An exact quotient, `d` not 0, kept until it is rounded once. */
export type Ratio = { n: Dec; d: Dec }

const GRAMMAR = /^(-?)(0|[1-9]\d*)(?:\.(\d+))?(?:e(-?[1-9]\d*))?$/
const MAX_DIGITS = 100
const MAX_EXPONENT = 400
/** An exponent written in more characters is past ±400, so it is refused before it is read. */
const MAX_EXPONENT_TEXT = 5

interface Written {
  /** The places written after the point. */
  places: number
  /** The written exponent, 0 when there is none. */
  exponent: number
}

/** The parts of a written decimal, or null when it is not one. */
function readWritten(text: unknown): Written | null {
  if (typeof text !== 'string') return null
  const parts = GRAMMAR.exec(text)
  if (!parts) return null
  const [, minus, whole = '', fraction = '', exponentText = '0'] = parts
  if (exponentText.length > MAX_EXPONENT_TEXT) return null
  const exponent = Number(exponentText)
  if (Math.abs(exponent) > MAX_EXPONENT) return null
  const digits = whole + fraction
  const first = digits.search(/[1-9]/)
  if (first === -1) return minus ? null : { places: fraction.length, exponent }
  if (digits.length - first > MAX_DIGITS) return null
  const leading = exponent + whole.length - 1 - first
  if (Math.abs(leading) > MAX_EXPONENT) return null
  return { places: fraction.length, exponent }
}

const ZERO = new D(0)
const ONE = new D(1)
const tenTo = (exponent: number): Decimal => new D(`1e${exponent}`)

const open = (d: Dec): Decimal => d as unknown as Decimal
const isDec = (x: Dec | Ratio): x is Dec => D.isDecimal(x)

/** decimal.js keeps a minus zero; -0.0 and 0.0 are one number, so none leaves this module. */
const unsigned = (d: Decimal): Decimal => (d.isZero() ? ZERO : d)
/** Every result leaves the module here. */
const seal = (d: Decimal): Dec => unsigned(d) as unknown as Dec

const refuse = (
  code: 'invalid_decimal' | 'zero_denominator' | 'invalid_places' | 'invalid_exponent',
): never => {
  throw new RangeError(code)
}

/** The written grammar -?(0|[1-9]\d*)(\.\d+)?(e-?[1-9]\d*)?: no minus zero, at most 100 significant digits and an exponent from -400 to 400. */
export const isDecimal = (text: unknown): text is string => readWritten(text) !== null

/** A written decimal. Its RangeError says only that the text is not one, never which. */
export function toDec(text: string): Dec {
  if (!isDecimal(text)) return refuse('invalid_decimal')
  return seal(new D(text))
}

const checkPlaces = (places: number): void => {
  if (!Number.isSafeInteger(places) || roundError(places) !== 'ok') refuse('invalid_places')
}

/** Ten to a whole power, the place `exponent` names (1e-3 for -3), at any exponent decimal.js holds. */
export function powerOfTen(exponent: number): Dec {
  if (!Number.isSafeInteger(exponent) || powError(exponent, true) !== 'ok')
    refuse('invalid_exponent')
  return seal(tenTo(exponent))
}

/** `d` to a whole power from 0, exact while the result's digits fit in 1,000. */
export function pow(d: Dec, exponent: number): Dec {
  if (!Number.isSafeInteger(exponent) || powError(exponent, false) !== 'ok')
    refuse('invalid_exponent')
  return seal(open(d).pow(exponent))
}

/** A result's text in the written grammar: with `places`, exactly that many, rounded half away from zero; without, plain whenever the plain text is in the written grammar, else with `e`. */
export function formatDec(d: Dec, places?: number): string {
  const value = unsigned(open(d))
  if (places === undefined) {
    const plain = value.toFixed()
    return isDecimal(plain) ? plain : value.toExponential().replace('e+', 'e')
  }
  if (!Number.isSafeInteger(places) || formatDecError(places) !== 'ok')
    return refuse('invalid_places')
  return unsigned(value.toDecimalPlaces(places, Decimal.ROUND_HALF_UP)).toFixed(places)
}

export const add = (a: Dec, b: Dec): Dec => seal(open(a).plus(open(b)))
export const sub = (a: Dec, b: Dec): Dec => seal(open(a).minus(open(b)))
export const mul = (a: Dec, b: Dec): Dec => seal(open(a).times(open(b)))
export const neg = (a: Dec): Dec => seal(open(a).negated())
export const abs = (a: Dec): Dec => seal(open(a).abs())

/** An exact quotient with its sign on `n`. A zero `d` is a RangeError. */
export function ratio(n: Dec, d: Dec): Ratio {
  const denominator = open(d)
  if (denominator.isZero()) return refuse('zero_denominator')
  return denominator.isNegative() ? { n: neg(n), d: neg(d) } : { n, d }
}

/** Either as a quotient whose `d` is above zero. */
function asRatio(x: Dec | Ratio): { n: Decimal; d: Decimal } {
  if (isDec(x)) return { n: open(x), d: ONE }
  const { n, d } = ratio(x.n, x.d)
  return { n: open(n), d: open(d) }
}

/** Either as a quotient, with its sign on `n`. */
export const toRatio = (x: Dec | Ratio): Ratio =>
  isDec(x) ? { n: x, d: seal(ONE) } : ratio(x.n, x.d)

/** The greatest common divisor of two non-negative integers, not both zero. */
function gcdOf(a: bigint, b: bigint): bigint {
  let x = a < 0n ? -a : a
  let y = b < 0n ? -b : b
  while (y !== 0n) {
    const t = x % y
    x = y
    y = t
  }
  return x
}

/** A decimal as an exact integer without trailing zeros and its base-10 exponent. */
function scaledOf(d: Decimal): { int: bigint; exp: number } {
  if (d.isZero()) return { int: 0n, exp: 0 }
  const [mantissa = '0', exponent = '0'] = d.toString().split('e')
  const [whole = '0', fraction = ''] = mantissa.split('.')
  const minus = whole.startsWith('-')
  const raw = whole.replace('-', '') + fraction
  const first = raw.search(/[1-9]/)
  const trimmed = raw.slice(first).replace(/0+$/, '')
  const tz = raw.length - first - trimmed.length
  return {
    int: (minus ? -1n : 1n) * BigInt(trimmed),
    exp: Number(exponent) - fraction.length + tz,
  }
}

/** A `Dec` built from an exact integer and base-10 exponent, widening past 1,000 digits when needed. */
function buildDec(int: bigint, exp: number): Dec {
  if (int === 0n) return seal(ZERO)
  const neg = int < 0n
  const digits = (neg ? -int : int).toString()
  const sig = digits.replace(/0+$/, '')
  const finalExp = exp + digits.length - sig.length
  const text = `${neg ? '-' : ''}${sig}${finalExp === 0 ? '' : `e${finalExp}`}`
  if (sig.length <= PRECISION) return seal(new D(text))
  // Source: https://mikemcl.github.io/decimal.js/#precision (preserve every reduced digit past module precision)
  const Wide = Decimal.clone({ precision: sig.length, rounding: Decimal.ROUND_HALF_UP })
  return seal(new Wide(text))
}

/** A reduced ratio from `(ni / di) * 10^exp`, exact at any digit count with factors of 2 and 5 cancelled. */
function sealRatioScaled(ni: bigint, di: bigint, exp: number): Ratio {
  let num = di < 0n ? -ni : ni
  let den = di < 0n ? -di : di
  if (num === 0n) return { n: seal(ZERO), d: seal(ONE) }
  const g = gcdOf(num, den)
  num /= g
  den /= g
  let e = exp
  while (e > 0 && den % 10n === 0n) {
    den /= 10n
    e -= 1
  }
  while (e > 0 && den % 2n === 0n) {
    den /= 2n
    num *= 5n
    e -= 1
  }
  while (e > 0 && den % 5n === 0n) {
    den /= 5n
    num *= 2n
    e -= 1
  }
  while (e < 0 && num % 10n === 0n) {
    num /= 10n
    e += 1
  }
  while (e < 0 && num % 2n === 0n) {
    num /= 2n
    den *= 5n
    e += 1
  }
  while (e < 0 && num % 5n === 0n) {
    num /= 5n
    den *= 2n
    e += 1
  }
  return e >= 0
    ? { n: buildDec(num, e), d: buildDec(den, 0) }
    : { n: buildDec(num, 0), d: buildDec(den, -e) }
}

function ratioScaled(x: Dec | Ratio): { ni: bigint; di: bigint; exp: number } {
  const ax = asRatio(x)
  const nx = scaledOf(ax.n)
  const dx = scaledOf(ax.d)
  return { ni: nx.int, di: dx.int, exp: nx.exp - dx.exp }
}

export function addRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = ratioScaled(a)
  const y = ratioScaled(b)
  if (x.ni === 0n) return sealRatioScaled(y.ni, y.di, y.exp)
  if (y.ni === 0n) return sealRatioScaled(x.ni, x.di, x.exp)
  const minE = Math.min(x.exp, y.exp)
  const lhs = x.ni * y.di * 10n ** BigInt(x.exp - minE)
  const rhs = y.ni * x.di * 10n ** BigInt(y.exp - minE)
  return sealRatioScaled(lhs + rhs, x.di * y.di, minE)
}

export function subRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = ratioScaled(a)
  const y = ratioScaled(b)
  if (x.ni === 0n) return sealRatioScaled(-y.ni, y.di, y.exp)
  if (y.ni === 0n) return sealRatioScaled(x.ni, x.di, x.exp)
  const minE = Math.min(x.exp, y.exp)
  const lhs = x.ni * y.di * 10n ** BigInt(x.exp - minE)
  const rhs = y.ni * x.di * 10n ** BigInt(y.exp - minE)
  return sealRatioScaled(lhs - rhs, x.di * y.di, minE)
}

export function mulRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = ratioScaled(a)
  const y = ratioScaled(b)
  return sealRatioScaled(x.ni * y.ni, x.di * y.di, x.exp + y.exp)
}

/** `a ÷ b`; a RangeError `zero_denominator` when `b` is zero. */
export function divRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = ratioScaled(a)
  const y = ratioScaled(b)
  if (y.ni === 0n) return refuse('zero_denominator')
  return sealRatioScaled(x.ni * y.di, x.di * y.ni, x.exp - y.exp)
}

function cmpScaled(lhs: bigint, e1: number, rhs: bigint, e2: number): -1 | 0 | 1 {
  if (lhs === 0n && rhs === 0n) return 0
  if (lhs === 0n) return rhs > 0n ? -1 : 1
  if (rhs === 0n) return lhs > 0n ? 1 : -1
  if (lhs < 0n !== rhs < 0n) return lhs < 0n ? -1 : 1
  const s1 = (lhs < 0n ? -lhs : lhs).toString()
  const s2 = (rhs < 0n ? -rhs : rhs).toString()
  const sci1 = e1 + s1.length
  const sci2 = e2 + s2.length
  let mag: -1 | 0 | 1
  if (sci1 !== sci2) {
    mag = sci1 < sci2 ? -1 : 1
  } else {
    const len = Math.max(s1.length, s2.length)
    const p1 = s1.padEnd(len, '0')
    const p2 = s2.padEnd(len, '0')
    mag = p1 < p2 ? -1 : p1 > p2 ? 1 : 0
  }
  return lhs < 0n ? (-mag as -1 | 0 | 1) : mag
}

/** Exact, a ratio included, at any length: cross products are compared with all their digits. */
export function cmp(a: Dec | Ratio, b: Dec | Ratio): -1 | 0 | 1 {
  const x = ratioScaled(a)
  const y = ratioScaled(b)
  return cmpScaled(x.ni * y.di, x.exp, y.ni * x.di, y.exp)
}

type RoundMode = 'halfAway' | 'up' | 'floor' | 'ceiling'

/** The whole number of `(ni * 10^exp) / di`, `di` above zero, rounded exactly at any length. */
function wholeOfScaled(ni: bigint, di: bigint, exp: number, mode: RoundMode): bigint {
  if (ni === 0n) return 0n
  const neg = ni < 0n
  const nAbs = neg ? -ni : ni
  let k: bigint
  let hasRest: boolean
  let halfUp: boolean
  if (exp >= 0) {
    const num = nAbs * 10n ** BigInt(exp)
    k = num / di
    const rest = num % di
    hasRest = rest !== 0n
    halfUp = 2n * rest >= di
  } else if (cmpScaled(nAbs, exp, di, 0) < 0) {
    k = 0n
    hasRest = true
    halfUp = cmpScaled(2n * nAbs, exp, di, 0) >= 0
  } else {
    const den = di * 10n ** BigInt(-exp)
    k = nAbs / den
    const rest = nAbs % den
    hasRest = rest !== 0n
    halfUp = 2n * rest >= den
  }
  const away =
    mode === 'up'
      ? hasRest
      : mode === 'floor'
        ? neg && hasRest
        : mode === 'ceiling'
          ? !neg && hasRest
          : halfUp
  if (away) k += 1n
  return neg ? -k : k
}

/** At `places` decimal places, negative for tens; `up` is away from zero, `floor` toward −∞, `ceiling` toward +∞. */
export function round(r: Dec | Ratio, places: number, mode: RoundMode): Dec {
  checkPlaces(places)
  const { ni, di, exp } = ratioScaled(r)
  if (di === 1n && exp + places >= 0) return buildDec(ni, exp)
  return buildDec(wholeOfScaled(ni, di, exp + places, mode), -places)
}

/** Half away from zero: a grid key. */
export function toWhole(r: Dec | Ratio): bigint {
  const { ni, di, exp } = ratioScaled(r)
  return wholeOfScaled(ni, di, exp, 'halfAway')
}

/** The decimal places a written decimal shows: "82.40" is 2, "6.022e23" is 0, "1.5e-6" is 7. */
export function placesOf(text: string): number {
  const written = readWritten(text)
  if (!written) return refuse('invalid_decimal')
  return Math.max(0, written.places - written.exponent)
}

/** One unit of the last written place: "82.0" is 0.1, "6.022e23" is 1e20. */
export function resolution(text: string): Dec {
  const written = readWritten(text)
  if (!written) return refuse('invalid_decimal')
  return seal(tenTo(written.exponent - written.places))
}
