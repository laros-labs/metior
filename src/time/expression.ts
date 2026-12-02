import { z } from 'zod'
import type { Weekday } from './calendar.ts'
import { Daypart, type LocatedTime, type Recurrence } from './shapes.ts'

export const RelativeTimeUnit = z.enum([
  'second',
  'minute',
  'hour',
  'day',
  'week',
  'month',
  'quarter',
  'year',
])
export type RelativeTimeUnit = z.infer<typeof RelativeTimeUnit>
export const OffsetUnit = z.enum([
  ...RelativeTimeUnit.options,
  'season',
  'quadrimester',
  'semester',
  'decade',
  'century',
])
export type OffsetUnit = z.infer<typeof OffsetUnit>
export const Era = z.enum(['bce', 'ce'])
export type Era = z.infer<typeof Era>
export const Hemisphere = z.enum(['north', 'south'])
export type Hemisphere = z.infer<typeof Hemisphere>
/** ISO 24617-1 (TIMEX3) `type`. */
export const TimeExpressionType = z.enum(['DATE', 'TIME', 'DURATION', 'SET'])
export type TimeExpressionType = z.infer<typeof TimeExpressionType>
/** ISO 24617-1 (TIMEX3) `mod`. */
export const TimeMod = z.enum([
  'BEFORE',
  'AFTER',
  'ON_OR_BEFORE',
  'ON_OR_AFTER',
  'LESS_THAN',
  'MORE_THAN',
  'EQUAL_OR_LESS',
  'EQUAL_OR_MORE',
  'START',
  'MID',
  'END',
  'APPROX',
])
export type TimeMod = z.infer<typeof TimeMod>
/** The mods ISO 24617-1 gives a length. */
const DURATION_MODS = [
  'APPROX',
  'LESS_THAN',
  'MORE_THAN',
  'EQUAL_OR_LESS',
  'EQUAL_OR_MORE',
] as const
export type DurationMod = (typeof DURATION_MODS)[number]
export const isDurationMod = (mod: TimeMod | undefined): mod is DurationMod =>
  (DURATION_MODS as readonly (TimeMod | undefined)[]).includes(mod)
export const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const

/** A time as words say it, modelled on ISO 24617-1 (TIMEX3); an omitted field is TIMEX3's `X`. */
export interface TimeExpression {
  type: TimeExpressionType
  mod?: TimeMod
  /** The year was written with two digits, so `year` 0..99 is read by the century window. */
  yearDigits?: 2
  year?: number
  era?: Era
  century?: number
  decade?: number
  season?: (typeof SEASONS)[number]
  hemisphere?: Hemisphere
  quarter?: 1 | 2 | 3 | 4
  quadrimester?: 1 | 2 | 3
  semester?: 1 | 2
  month?: number
  week?: number
  day?: number
  weekday?: Weekday
  /** Several weekdays of a `SET` (RFC 5545's BYDAY list). */
  weekdays?: Weekday[]
  /** The n-th `weekday` of the located period, -1 the last (RFC 5545's numbered BYDAY). */
  ordinal?: number
  hour?: number
  minute?: number
  second?: number
  clock24?: boolean
  meridiem?: 'am' | 'pm'
  daypart?: Daypart
  zone?: string
  relation?: 'this' | 'next' | 'last'
  offset?: { unit: OffsetUnit; count: number }
  duration?: string
  quant?: 'EVERY' | 'EACH'
  freq?: string
  beginPoint?: TimeExpression
  endPoint?: TimeExpression
  /** On a SET only: each clock of the plan, two or more (RFC 5545's BYHOUR and BYMINUTE). */
  times?: TimeExpression[]
}

const whole = (low: number, high: number) => z.number().int().min(low).max(high)
const literals = <T extends number>(...values: T[]) =>
  z.union(values.map((v) => z.literal(v)) as [z.ZodLiteral<T>, z.ZodLiteral<T>])

/** The rules one field alone cannot hold: a year with an era is 1 or more, 24:00 has no minutes, a length mod needs a length. */
function checkFields(e: TimeExpression, ctx: z.RefinementCtx): void {
  const issue = (message: string) => ctx.addIssue({ code: 'custom', message })
  if (e.era !== undefined && e.year !== undefined && e.year < 1) issue('year')
  if (e.times !== undefined && e.type !== 'SET') issue('times')
  if (e.weekdays !== undefined && (e.type !== 'SET' || e.weekday !== undefined)) issue('weekdays')
  const twoDigits = e.year !== undefined && e.year >= 0 && e.year <= 99
  if (e.yearDigits !== undefined && (e.era !== undefined || !twoDigits)) issue('yearDigits')
  if (
    e.ordinal !== undefined &&
    (e.weekday === undefined || e.day !== undefined || e.week !== undefined)
  )
    issue('ordinal')
  if (e.hour === 24 && ((e.minute ?? 0) !== 0 || (e.second ?? 0) !== 0)) issue('hour')
  if (e.mod !== undefined && e.type === 'DURATION' && !isDurationMod(e.mod)) issue('mod')
  if (e.mod !== 'APPROX' && e.type !== 'DURATION' && isDurationMod(e.mod)) issue('mod')
}

export const TimeExpression: z.ZodType<TimeExpression> = z
  .strictObject({
    type: TimeExpressionType,
    mod: TimeMod.optional(),
    yearDigits: z.literal(2).optional(),
    year: z.number().int().optional(),
    era: Era.optional(),
    century: z.number().int().min(1).optional(),
    decade: z.number().int().optional(),
    season: z.enum(SEASONS).optional(),
    hemisphere: Hemisphere.optional(),
    quarter: literals(1, 2, 3, 4).optional(),
    quadrimester: literals(1, 2, 3).optional(),
    semester: literals(1, 2).optional(),
    month: whole(1, 12).optional(),
    week: whole(1, 53).optional(),
    day: whole(-31, 31)
      .refine((n) => n !== 0)
      .optional(),
    weekday: literals<Weekday>(1, 2, 3, 4, 5, 6, 7).optional(),
    weekdays: z
      .array(literals<Weekday>(1, 2, 3, 4, 5, 6, 7))
      .min(2)
      .max(7)
      .optional(),
    ordinal: z
      .number()
      .int()
      .min(-53)
      .max(53)
      .refine((n) => n !== 0)
      .optional(),
    hour: whole(0, 24).optional(),
    minute: whole(0, 59).optional(),
    second: whole(0, 59).optional(),
    clock24: z.boolean().optional(),
    meridiem: z.enum(['am', 'pm']).optional(),
    daypart: Daypart.optional(),
    zone: z.string().optional(),
    relation: z.enum(['this', 'next', 'last']).optional(),
    offset: z
      .strictObject({
        unit: OffsetUnit,
        count: z.number().int().min(-Number.MAX_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER),
      })
      .optional(),
    duration: z.string().optional(),
    quant: z.enum(['EVERY', 'EACH']).optional(),
    freq: z
      .string()
      .regex(/^[1-9]\d*X$/)
      .optional(),
    get times() {
      return z.array(TimeExpression).min(2).max(24).optional()
    },
    get beginPoint() {
      return TimeExpression.optional()
    },
    get endPoint() {
      return TimeExpression.optional()
    },
  })
  .superRefine(checkFields)

export type TimeDirection = 'ahead' | 'behind' | 'both'

/** How a caller settles what the words leave open; every field defaults to keeping the ambiguity. */
export interface TimePolicy {
  direction?: TimeDirection
  bareWeekdayOnAnchor?: 'today' | 'next' | 'both'
  nextWeekday?: 'coming' | 'following_week' | 'both'
  nextPeriod?: 'this_year' | 'next_year' | 'both'
  hourCycle?: 'ambiguous_12h' | 'prefer_24h'
  hemisphere?: Hemisphere
}

export const TimePolicySchema = z.strictObject({
  direction: z.enum(['ahead', 'behind', 'both']).optional(),
  bareWeekdayOnAnchor: z.enum(['today', 'next', 'both']).optional(),
  nextWeekday: z.enum(['coming', 'following_week', 'both']).optional(),
  nextPeriod: z.enum(['this_year', 'next_year', 'both']).optional(),
  hourCycle: z.enum(['ambiguous_12h', 'prefer_24h']).optional(),
  hemisphere: Hemisphere.optional(),
})

export type TimeChoiceKey = 'hour_half' | 'day_occurrence' | 'next_weekday' | 'next_period'
export type TimeChoices = Partial<Record<TimeChoiceKey, string>>
/** A default `toTimes` took where it could have returned several candidates, so a caller may ask. */
export type AssumedKey =
  | 'day_in_period'
  | 'week_start'
  | 'hemisphere'
  | 'season_bounds'
  | 'part_bounds'
  | 'offset_precision'
  | 'end_half'
  | 'range_date'
  | 'plan_start'
  | 'century'
export type Assumption = { key: AssumedKey; value: string }
/** One way to read the words: the choice made at each ambiguity it met, and the defaults taken for it alone, sorted by key. */
export type TimeCandidate<T = LocatedTime> = {
  value: T
  choices: TimeChoices
  assumed: Assumption[]
}

export type TimeResolution =
  | { status: 'ok'; candidates: TimeCandidate<LocatedTime>[] }
  | { status: 'duration'; duration: string; mod?: DurationMod }
  | { status: 'recurrence'; candidates: TimeCandidate<Recurrence>[] }
  | { status: 'unlocated_set'; period: string; quant?: 'EVERY' | 'EACH'; freq: string }
