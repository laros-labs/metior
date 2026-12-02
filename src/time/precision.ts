import { z } from 'zod'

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

export const rankOf = (p: Precision): number => PRECISIONS.indexOf(p)

const SIBLINGS: ReadonlySet<Precision> = new Set(['quarter', 'season', 'quadrimester', 'semester'])
const areSiblings = (a: Precision, b: Precision): boolean =>
  a !== b && SIBLINGS.has(a) && SIBLINGS.has(b)

/** Finer than a day: such a time always names its zone. */
export const isClockPrecision = (p: Precision): boolean => rankOf(p) < rankOf('day')

/** Whether `a` is `b` or holds it: no two of quarter, season, quadrimester and semester hold each other. */
export const holdsPrecision = (a: Precision, b: Precision): boolean =>
  !areSiblings(a, b) && rankOf(a) >= rankOf(b)

/** Two different ones of quarter, season, quadrimester and semester: 'year'. */
export function coarserOf(a: Precision, b: Precision): Precision {
  if (areSiblings(a, b)) return 'year'
  return rankOf(a) >= rankOf(b) ? a : b
}

/** Two different ones of quarter, season, quadrimester and semester: 'month'. */
export function finerOf(a: Precision, b: Precision): Precision {
  if (areSiblings(a, b)) return 'month'
  return rankOf(a) <= rankOf(b) ? a : b
}

const AROUND: Readonly<Record<Precision, Precision>> = {
  nanosecond: 'microsecond',
  microsecond: 'millisecond',
  millisecond: 'second',
  second: 'minute',
  minute: 'hour',
  hour: 'daypart',
  daypart: 'day',
  day: 'week',
  week: 'month',
  month: 'season',
  quarter: 'year',
  season: 'year',
  quadrimester: 'year',
  semester: 'year',
  year: 'decade',
  decade: 'century',
  century: 'millennium',
  millennium: 'millennium',
}

/** The "around" ladder: a month widens to its season, each of quarter, season, quadrimester and semester to its year; millennium stays. */
export const nextCoarser = (p: Precision): Precision => AROUND[p]
