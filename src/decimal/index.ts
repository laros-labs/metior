import { Decimal } from 'decimal.js'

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

/** decimal.js's own limit on places and significant digits. */
const MAX_PLACES = 1e9
const checkPlaces = (places: number): void => {
  if (!Number.isInteger(places) || Math.abs(places) > MAX_PLACES) refuse('invalid_places')
}

/** Ten to a whole power, the place `exponent` names (1e-3 for -3), at any exponent decimal.js holds. */
export function powerOfTen(exponent: number): Dec {
  if (!Number.isInteger(exponent) || Math.abs(exponent) > MAX_PLACES) refuse('invalid_exponent')
  return seal(tenTo(exponent))
}

/** `d` to a whole power from 0, exact while the result's digits fit in 1,000. */
export function pow(d: Dec, exponent: number): Dec {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > MAX_PLACES)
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
  checkPlaces(places)
  if (places < 0) return refuse('invalid_places')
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

const sealRatio = (n: Decimal, d: Decimal): Ratio => ratio(seal(n), seal(d))

export function addRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = asRatio(a)
  const y = asRatio(b)
  return sealRatio(x.n.times(y.d).plus(y.n.times(x.d)), x.d.times(y.d))
}

export function subRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = asRatio(a)
  const y = asRatio(b)
  return sealRatio(x.n.times(y.d).minus(y.n.times(x.d)), x.d.times(y.d))
}

export function mulRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = asRatio(a)
  const y = asRatio(b)
  return sealRatio(x.n.times(y.n), x.d.times(y.d))
}

/** `a ÷ b`; a RangeError `zero_denominator` when `b` is zero. */
export function divRatios(a: Dec | Ratio, b: Dec | Ratio): Ratio {
  const x = asRatio(a)
  const y = asRatio(b)
  return sealRatio(x.n.times(y.d), x.d.times(y.n))
}

/** The product of two decimals with every digit it has, past the 1,000 the module keeps. */
function fullProduct(a: Decimal, b: Decimal): Decimal {
  const digits = a.precision() + b.precision()
  if (digits <= PRECISION) return a.times(b)
  // Source: https://mikemcl.github.io/decimal.js/#precision (a product needs the digits of both factors)
  const Wide = Decimal.clone({ precision: digits, rounding: Decimal.ROUND_HALF_UP })
  return new Wide(a).times(new Wide(b))
}

/** Exact, a ratio included, at any length: cross products are compared with all their digits. */
export function cmp(a: Dec | Ratio, b: Dec | Ratio): -1 | 0 | 1 {
  const x = asRatio(a)
  const y = asRatio(b)
  return fullProduct(x.n, y.d).comparedTo(fullProduct(y.n, x.d)) as -1 | 0 | 1
}

/** The whole number of `n / d`, `d` above zero, rounded exactly: no division's last place decides it. */
function wholeOf(n: Decimal, d: Decimal, mode: 'halfAway' | 'up'): Decimal {
  const r = n.abs()
  let k = r.dividedBy(d).toDecimalPlaces(0, Decimal.ROUND_DOWN)
  if (k.times(d).greaterThan(r)) k = k.minus(1)
  if (k.plus(1).times(d).lessThanOrEqualTo(r)) k = k.plus(1)
  const rest = r.minus(k.times(d))
  const away = mode === 'up' ? !rest.isZero() : rest.times(2).greaterThanOrEqualTo(d)
  if (away) k = k.plus(1)
  return n.isNegative() ? k.negated() : k
}

/** At `places` decimal places, negative for tens; `up` is away from zero. */
export function round(r: Dec | Ratio, places: number, mode: 'halfAway' | 'up'): Dec {
  checkPlaces(places)
  const { n, d } = asRatio(r)
  return seal(wholeOf(n.times(tenTo(places)), d, mode).times(tenTo(-places)))
}

/** Half away from zero: a grid key. */
export function toWhole(r: Dec | Ratio): bigint {
  const { n, d } = asRatio(r)
  return BigInt(unsigned(wholeOf(n, d, 'halfAway')).toFixed())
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
