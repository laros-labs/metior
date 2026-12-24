import { formatDec, toDec } from '../decimal/index.ts'
import { unitOf } from './interval.ts'
import type { Amount } from './schema.ts'

/** A written decimal by its value, so `10` and `10.0` are one. */
export const sameText = (d: string): string => formatDec(toDec(d))

/**
 * What decides whether two amounts may compare: the currency and its power, the UCUM dimension or
 * the code of a unit that never converts, the labels on each side, the scale, and `isDelta`.
 */
export function dimensionKey(a: Amount): string {
  const unit = unitOf(a)
  return JSON.stringify([
    a.currency ?? null,
    a.currency === undefined ? null : (a.currencyPower ?? 1),
    unit.dimension,
    unit.labels.over,
    unit.labels.under,
    a.scale
      ? [a.scale.min === undefined ? '?' : sameText(a.scale.min), sameText(a.scale.max)]
      : null,
    a.isDelta === true,
  ])
}

export function scaleKindOf(a: Amount): 'ratio' | 'offset' | 'scale' | 'oneUnit' {
  const kind = unitOf(a).kind
  if (kind === 'oneUnit') return 'oneUnit'
  if (a.scale) return 'scale'
  if (a.isDelta) return 'ratio'
  return kind
}
