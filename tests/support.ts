import { cmp, ratio, toDec } from '@laros/metior/decimal'
import type { Dec, Ratio } from '@laros/metior/decimal'

/** True when an exact decimal or ratio equals the written decimal, compared exactly. */
export const equals = (value: Dec | Ratio, text: string): boolean => cmp(value, toDec(text)) === 0

/** True when an exact decimal or ratio equals n/d, compared exactly. */
export const equalsRatio = (value: Dec | Ratio, n: string, d: string): boolean =>
  cmp(value, ratio(toDec(n), toDec(d))) === 0
