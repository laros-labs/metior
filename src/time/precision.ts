import { z } from 'zod'
import {
  precisionIndex,
  specCoarserOf,
  specFinerOf,
  specHoldsPrecision,
  specIsClockPrecision,
  specNextCoarser,
} from '../metior.rules.canon.ts'

/** Finest first; quarter, season, quadrimester and semester are siblings between month and year, none holding another. */
export const PRECISIONS = [
  'nanosecond',
  'microsecond',
  'millisecond',
  'second',
  'minute',
  'hour',
  'daypart',
  'day',
  'week',
  'month',
  'quarter',
  'season',
  'quadrimester',
  'semester',
  'year',
  'decade',
  'century',
  'millennium',
] as const

export const Precision = z.enum(PRECISIONS)
export type Precision = z.infer<typeof Precision>

export const rankOf = (p: Precision): number => precisionIndex(p)

/** Finer than a day (clock precisions plus daypart): placed in a time zone for comparison and weekday calculation. */
export const isZonedPrecision = (p: Precision): boolean => p === 'daypart' || isClockPrecision(p)

/** Finer than a day: such a time always names its zone. */
export const isClockPrecision = (p: Precision): boolean => specIsClockPrecision(p)

/** Whether `a` is `b` or holds it: no two of quarter, season, quadrimester and semester hold each other; week sits below month by ISO Thursday majority-of-days. */
export const holdsPrecision = (a: Precision, b: Precision): boolean => specHoldsPrecision(a, b)

/** Two different ones of quarter, season, quadrimester and semester: 'year'. */
export const coarserOf = (a: Precision, b: Precision): Precision => specCoarserOf(a, b)

/** Two different ones of quarter, season, quadrimester and semester: 'month'. */
export const finerOf = (a: Precision, b: Precision): Precision => specFinerOf(a, b)

/** The "around" ladder: a week widens to its month, a month to its season, each of the four sub-year siblings to its year; millennium stays. */
export const nextCoarser = (p: Precision): Precision => specNextCoarser(p)
