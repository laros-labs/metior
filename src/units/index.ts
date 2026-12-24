import {
  addRatios,
  cmp,
  divRatios,
  mulRatios,
  pow,
  subRatios,
  toDec,
  toRatio,
  type Dec,
  type Ratio,
} from '../decimal/index.ts'
import { ucumToBaseUsesOffset } from '../metior.rules.canon.ts'
import type { UnitScaleKind } from '../metior.types.canon.ts'
import { freezeDeep } from './freeze.ts'
import { parseCode, type ParsedCode } from './grammar.ts'
import { findSymbol, tableOf } from './table.ts'

/** What a unit code is: its dimension, labels, exact factor and offset to base units, and kind of scale. Every answer is cached and frozen. */
export interface UnitInfo {
  /** As given. */
  readonly code: string
  /** Base-unit exponents in code-point order (`m.s-1`, `` for none), or, for a unit that never converts, the code without its `{…}` labels (`[pH]`; `[IU]{Dog}` is `[IU]`). */
  readonly dimension: string
  readonly labels: { readonly over: readonly string[]; readonly under: readonly string[] }
  /** Base units per unit, exact, from UCUM's table. */
  readonly factor: Ratio
  /** In the unit itself, before the factor: 273.15 for `Cel`, 459.67 for `[degF]`, 273.15/7 for `7.Cel`. */
  readonly offset: Ratio
  readonly kind: 'ratio' | 'offset' | 'oneUnit'
}

const ONE = toRatio(toDec('1'))
const ZERO = toRatio(toDec('0'))

/**
 * The function pair of each special unit the table names (UCUM § 21 ■2), as the offset its inverse
 * adds in the unit the table gives the function, f⁻¹(x) = x + offset; null for a pair that is no offset,
 * so the unit never converts. A function the table names and this does not is not read.
 */
const SPECIAL_FUNCTIONS: Readonly<Record<string, string | null>> = {
  // § 30 ■4: "fC(x) = x - 273.15 to convert from kelvin to degree Celsius, and fC⁻¹(x) = x + 273.15", on 1 K.
  Cel: '273.15',
  // § 43 ■4: "fF(x) = 9/5 x - 459.67 … fF⁻¹(x) = 5/9 (x + 459.67)", on 5 K/9.
  degF: '459.67',
  // § 43 ■5: "fRé(x) = 4/5 x - 218.52 … fRé⁻¹(x) = 5/4 (x + 218.52)", on 5 K/4.
  degRe: '218.52',
  // § 45 ■3: "fpH(x) = - lg x … fpH⁻¹(x) = 10^-x".
  pH: null,
  // § 46 ■3: "the natural logarithm, the decadic logarithm, and the decadic logarithm times two".
  ln: null,
  lg: null,
  lgTimes2: null,
  // § 48 ■3: "the dual logarithm with its respective inverse function f⁻¹(x) = 2^x".
  ld: null,
  // § 47 ■4: "the square root with its respective inverse function, the square".
  sqrt: null,
  // § 44 ■4: "fPD(α) = tan(α) × 100 … fPD⁻¹(x) = arctan(x / 100)", for prism diopters and slope percent.
  tanTimes100: null,
  '100tan': null,
  // § 44 ■3: "fhpX(x) = - lg x", "fhpC(x) = - ln(x) / ln(100)", and the same with basis 1,000 (M) and 50,000 (Q).
  hpX: null,
  hpC: null,
  hpM: null,
  hpQ: null,
}

type Exponents = Map<string, number>

/** What an atom or a term comes to: a proper unit's exact factor and base-unit exponents, a special unit's function on one, or an arbitrary unit. */
type Value =
  | { kind: 'proper'; factor: Ratio; exponents: Exponents }
  | { kind: 'special'; fn: string; factor: Ratio; exponents: Exponents }
  | { kind: 'arbitrary' }

const atoms = new Map<string, Value | null>()
const resolving = new Set<string>()

/** An atom's value from its own definition, the term it names already followed down. */
function fromDefinition(code: string): Value | null {
  const definition = tableOf().atoms.get(code)
  if (!definition) return null
  if (definition.kind === 'base')
    return { kind: 'proper', factor: ONE, exponents: new Map([[code, 1]]) }
  if (definition.isArbitrary) return { kind: 'arbitrary' }
  const term = valueOfTerm(definition.unit)
  if (term?.kind !== 'proper') return term
  const factor = mulRatios(toDec(definition.value), term.factor)
  return definition.fn === undefined
    ? { ...term, factor }
    : { kind: 'special', fn: definition.fn, factor, exponents: term.exponents }
}

/** An atom of the table, followed down its definitions to the base units, once. */
function valueOfAtom(code: string): Value | null {
  const known = atoms.get(code)
  if (known !== undefined) return known
  if (resolving.has(code)) return null
  resolving.add(code)
  const value = fromDefinition(code)
  resolving.delete(code)
  atoms.set(code, value)
  return value
}

/** A definition's term: proper, or arbitrary when any atom in it is; null when an atom is unread or special. */
function valueOfTerm(text: string): Value | null {
  const parsed = parseCode(text)
  if (!parsed) return null
  const symbols = readSymbols(parsed)
  if (!symbols || symbols.some((s) => s.value.kind === 'special')) return null
  if (symbols.some((s) => s.value.kind === 'arbitrary')) return { kind: 'arbitrary' }
  return composeProper(parsed, symbols)
}

const scaled = (factor: Ratio, prefix: Dec | undefined): Ratio =>
  prefix === undefined ? factor : mulRatios(factor, prefix)

const raise = (r: Ratio, exponent: number): Ratio => {
  const power = Math.abs(exponent)
  const up = { n: pow(r.n, power), d: pow(r.d, power) }
  return exponent > 0 ? up : divRatios(ONE, up)
}

/** The product of a code's number factors, each over or under the `/`. */
const factorsOf = (parsed: ParsedCode): Ratio =>
  parsed.factors.reduce<Ratio>(
    (product, { value, exponent }) =>
      exponent > 0 ? mulRatios(product, toDec(value)) : divRatios(product, toDec(value)),
    ONE,
  )

/** A unit symbol of a code with what its atom comes to and its prefix's power of ten. */
interface Symbol {
  exponent: number
  prefix?: Dec
  value: Value
}

/** Each unit symbol of a code, read by the table; null when one is no atom, prefixed or not. */
function readSymbols(parsed: ParsedCode): Symbol[] | null {
  const symbols: Symbol[] = []
  for (const { symbol, exponent } of parsed.units) {
    const found = findSymbol(symbol)
    const value = found && valueOfAtom(found.code)
    if (!found || !value) return null
    symbols.push({ exponent, value, ...(found.prefix !== undefined && { prefix: found.prefix }) })
  }
  return symbols
}

/** The exact factor and exponents of a code of proper units: each symbol's factor, prefixed, to its exponent, with the number factors. */
function composeProper(parsed: ParsedCode, symbols: readonly Symbol[]): Value {
  let factor = factorsOf(parsed)
  const exponents: Exponents = new Map()
  for (const { exponent, prefix, value } of symbols) {
    if (value.kind !== 'proper') continue
    factor = mulRatios(factor, raise(scaled(value.factor, prefix), exponent))
    for (const [base, power] of value.exponents)
      exponents.set(base, (exponents.get(base) ?? 0) + power * exponent)
  }
  return { kind: 'proper', factor, exponents }
}

/** Base-unit exponents in code-point order of the base symbols: `m.s-1`. */
const toDimension = (exponents: Exponents): string =>
  [...exponents]
    .filter(([, exponent]) => exponent !== 0)
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([symbol, exponent]) => (exponent === 1 ? symbol : `${symbol}${exponent}`))
    .join('.')

/** Each side's labels, once per unit of their term's exponent, in code-point order. */
function labelsOf(parsed: ParsedCode): { over: string[]; under: string[] } {
  const over: string[] = []
  const under: string[] = []
  for (const { label, exponent } of parsed.labels) {
    const side = exponent > 0 ? over : under
    for (let i = 0; i < Math.abs(exponent); i++) side.push(label)
  }
  return { over: over.sort(), under: under.sort() }
}

/** A longer code is refused, as `unitLabels` refuses it, so a hostile code of 100,000 characters costs nothing. */
const MAX_CODE_LENGTH = 1000

/** A label standing as its own component, with any exponent written after it: it is the unit 1. */
const LONE_LABEL = /(^|[./(])\{[^{}]*\}[+-]?\d*(?=$|[./)])/g
const LABEL = /\{[^{}]*\}/g

/**
 * The code without its `{…}` labels, a label standing alone becoming 1 (`[IU]{Dog}` is `[IU]`,
 * `{dog}/[IU]` is `1/[IU]`): what a unit that never converts, or an unread code, keys by. Null when
 * UCUM's grammar does not parse the code.
 */
export function toUnlabelledCode(code: string): string | null {
  if (code.length > MAX_CODE_LENGTH || parseCode(code) === null) return null
  return code.replace(LONE_LABEL, '$11').replace(LABEL, '')
}

/** A unit that never converts: its own dimension, compared only with itself. */
const oneUnit = (code: string, labels: UnitInfo['labels']): UnitInfo => ({
  code,
  dimension: toUnlabelledCode(code) ?? code,
  labels,
  factor: ONE,
  offset: ZERO,
  kind: 'oneUnit',
})

/** A symbol that only scales a special unit: dimensionless, proper and multiplied, as `%` in `%.Cel`. */
const isScalar = (s: Symbol): boolean =>
  s.exponent === 1 && s.value.kind === 'proper' && toDimension(s.value.exponents) === ''

/**
 * A code holding a special unit: the unit alone, scaled by its prefix, number factors and
 * dimensionless units multiplied in (UCUM § 22 ■3–■5: 100 %.Cel is 1 Cel), keeping its dimension and
 * kind; any other algebra is null, as "special units cannot take part in any algebraic operations" (§ 22 ■1).
 */
function toSpecialInfo(
  code: string,
  parsed: ParsedCode,
  symbols: readonly Symbol[],
  labels: UnitInfo['labels'],
): UnitInfo | null {
  const special = symbols.filter((s) => s.value.kind === 'special')
  const others = symbols.filter((s) => s.value.kind !== 'special')
  const [unit] = special
  const alone =
    special.length === 1 &&
    unit?.exponent === 1 &&
    others.every(isScalar) &&
    parsed.factors.every((f) => f.exponent === 1) &&
    parsed.labels.every((l) => l.exponent === 1)
  if (!alone || unit.value.kind !== 'special' || !(unit.value.fn in SPECIAL_FUNCTIONS)) return null
  const offset = SPECIAL_FUNCTIONS[unit.value.fn]
  if (offset === null || offset === undefined) return oneUnit(code, labels)
  const scalars = composeProper(parsed, others)
  const alpha = scaled(scalars.kind === 'proper' ? scalars.factor : ONE, unit.prefix)
  if (cmp(alpha, ZERO) === 0) return null
  return {
    code,
    dimension: toDimension(unit.value.exponents),
    labels,
    factor: mulRatios(unit.value.factor, alpha),
    offset: divRatios(toDec(offset), alpha),
    kind: 'offset',
  }
}

function toUnitInfo(code: string): UnitInfo | null {
  if (code.length > MAX_CODE_LENGTH) return null
  const parsed = parseCode(code)
  // UCUM's grammar gives an annotation no exponent of its own: `{a}2` holds labels, and is no unit.
  if (parsed === null || parsed.labels.some((l) => l.ownExponent)) return null
  // A factor of 0 (`m/0`, `0/s`) gives no unit.
  if (parsed.factors.some((f) => f.value === '0')) return null
  const labels = labelsOf(parsed)
  const symbols = readSymbols(parsed)
  if (!symbols) return null
  if (symbols.some((s) => s.value.kind === 'special'))
    return toSpecialInfo(code, parsed, symbols, labels)
  if (symbols.some((s) => s.value.kind === 'arbitrary')) return oneUnit(code, labels)
  const value = composeProper(parsed, symbols)
  if (value.kind !== 'proper') return null
  const dimension = toDimension(value.exponents)
  return { code, dimension, labels, factor: value.factor, offset: ZERO, kind: 'ratio' }
}

const units = new Map<string, UnitInfo | null>()

/** What a UCUM code is; null when it is not a code the package reads. The answer is cached and deeply frozen. */
export function readUnit(code: string): UnitInfo | null {
  const known = units.get(code)
  if (known !== undefined) return known
  const info = toUnitInfo(code)
  const kept = info && freezeDeep(info)
  units.set(code, kept)
  return kept
}

/**
 * The `{…}` labels of any code UCUM's grammar parses, each in its normal form, once per unit of its
 * term's exponent, on the side of `/` that exponent's sign puts it, each side in code-point order;
 * null when the grammar does not parse the code.
 */
export function unitLabels(code: string): { over: string[]; under: string[] } | null {
  const parsed = code.length > MAX_CODE_LENGTH ? null : parseCode(code)
  return parsed === null ? null : labelsOf(parsed)
}

const UNIT_SCALE_KIND: Readonly<Record<UnitInfo['kind'], UnitScaleKind>> = {
  ratio: 'ratio',
  offset: 'offset',
  oneUnit: 'one_unit',
}

/** `(value + offset) × factor`; a change of value (`isDelta`) takes the factor alone. */
export function toBase(value: Dec, unit: UnitInfo, isDelta?: boolean): Ratio {
  const shifted = ucumToBaseUsesOffset(UNIT_SCALE_KIND[unit.kind], isDelta === true)
    ? addRatios(value, unit.offset)
    : value
  return mulRatios(shifted, unit.factor)
}

/** `base ÷ factor − offset`; a change of value (`isDelta`) takes the factor alone. */
export function fromBase(base: Dec | Ratio, unit: UnitInfo, isDelta?: boolean): Ratio {
  const inUnit = divRatios(base, unit.factor)
  return ucumToBaseUsesOffset(UNIT_SCALE_KIND[unit.kind], isDelta === true)
    ? subRatios(inUnit, unit.offset)
    : inUnit
}

let currencies: ReadonlySet<string> | undefined

/** A code `Intl.supportedValuesOf('currency')` lists. */
export function isCurrency(code: string): boolean {
  currencies ??= new Set(Intl.supportedValuesOf('currency'))
  return currencies.has(code)
}
