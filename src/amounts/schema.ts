import { z } from 'zod'
import { cmp, isDecimal, toDec } from '../decimal/index.ts'
import { readUnit, type UnitInfo } from '../units/index.ts'

/** Every refusal of the schema is this code, never the input's text. */
const INVALID = 'invalid_value'
const issue = { error: INVALID } as const

const decimalText = z.string(issue).refine(isDecimal, issue)

const point = z.strictObject({ kind: z.literal('point'), value: decimalText }, issue)

const spread = z.discriminatedUnion(
  'kind',
  [
    z.strictObject({ kind: z.literal('plus_minus'), delta: decimalText }, issue),
    z.strictObject({ kind: z.literal('bounds'), min: decimalText, max: decimalText }, issue),
  ],
  issue,
)

const estimate = z.strictObject(
  {
    kind: z.literal('estimate'),
    value: decimalText,
    spread,
    basis: z.enum(['tolerance', 'sd', 'se', 'ci', 'iqr'], issue).optional(),
    level: decimalText.optional(),
  },
  issue,
)

const range = z.strictObject(
  {
    kind: z.literal('range'),
    min: decimalText.optional(),
    max: decimalText.optional(),
    minExclusive: z.literal(true, issue).optional(),
    maxExclusive: z.literal(true, issue).optional(),
  },
  issue,
)

const magnitude = z.discriminatedUnion('kind', [point, estimate, range], issue)

type Magnitude = z.infer<typeof magnitude>

const ZERO = toDec('0')
const ONE = toDec('1')
const order = (a: string, b: string): number => cmp(toDec(a), toDec(b))

/** Whether a magnitude breaks one of its shape's rules: a range with no bound or with crossed or empty bounds, an estimate with no width or a centre outside its bounds, a level outside (0, 1). */
function isBadMagnitude(m: Magnitude): boolean {
  if (m.kind === 'point') return false
  if (m.kind === 'range') {
    if (m.min === undefined && m.max === undefined) return true
    if (m.min === undefined || m.max === undefined) return false
    const gap = order(m.min, m.max)
    return gap > 0 || (gap === 0 && (m.minExclusive === true || m.maxExclusive === true))
  }
  if (m.level !== undefined && (cmp(toDec(m.level), ZERO) <= 0 || cmp(toDec(m.level), ONE) >= 0))
    return true
  if (m.spread.kind === 'plus_minus') return cmp(toDec(m.spread.delta), ZERO) <= 0
  return order(m.value, m.spread.min) < 0 || order(m.value, m.spread.max) > 0
}

/** Unit 1 or labels alone: no dimension and a factor of exactly 1, so `%`, `[ppm]` and `10*3` are not. */
const isPlain = (unit: UnitInfo): boolean =>
  unit.dimension === '' && cmp(unit.factor.n, unit.factor.d) === 0

interface Pairing {
  unit?: string | undefined
  currency?: string | undefined
  currencyPower?: -1 | undefined
  scale?: { min?: string | undefined; max: string } | undefined
  isDelta?: true | undefined
}

/**
 * Whether the parts pair as they may: `currencyPower` only with a currency; a scale only with unit 1
 * or labels alone, and never with a currency; `isDelta` only on a temperature. A unit the package
 * does not read is the caller's refusal (`unknown_unit`), not this one.
 */
function isBadPairing(a: Pairing): boolean {
  if (a.currencyPower !== undefined && a.currency === undefined) return true
  if (
    a.scale?.min !== undefined &&
    isDecimal(a.scale.min) &&
    isDecimal(a.scale.max) &&
    order(a.scale.min, a.scale.max) >= 0
  )
    return true
  const unit = readUnit(a.unit ?? '1')
  if (a.scale !== undefined && (a.currency !== undefined || (unit !== null && !isPlain(unit))))
    return true
  if (a.currency !== undefined && unit !== null && unit.kind === 'offset' && a.isDelta !== true)
    return true
  return a.isDelta === true && unit !== null && unit.dimension !== 'K'
}

/** Anything someone can count, measure, price or rate, every number a decimal as written. */
export const Amount = z
  .strictObject(
    {
      magnitude,
      unit: z.string(issue).optional(),
      currency: z.string(issue).optional(),
      currencyPower: z.literal(-1, issue).optional(),
      scale: z.strictObject({ min: decimalText.optional(), max: decimalText }, issue).optional(),
      approx: z.literal(true, issue).optional(),
      isDelta: z.literal(true, issue).optional(),
    },
    issue,
  )
  .refine((a) => !isBadMagnitude(a.magnitude) && !isBadPairing(a), issue)

export type Amount = z.infer<typeof Amount>
