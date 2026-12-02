import { z } from 'zod'
import { codeOf } from './errors.ts'
import { checkPartial } from './partial.ts'
import { readPoint } from './point.ts'
import { Precision } from './precision.ts'
import { checkRecurrence } from './recurrence.ts'
import { checkInterval } from './span.ts'

export const Daypart = z.enum(['night', 'morning', 'afternoon', 'evening'])
export type Daypart = z.infer<typeof Daypart>

/** A refinement that adds the code a check refuses with as the issue's message, never the value. */
const issueFrom =
  <T>(check: (value: T) => unknown) =>
  (value: T, ctx: z.RefinementCtx): void => {
    const code = codeOf(() => check(value))
    if (code) ctx.addIssue({ code: 'custom', message: code })
  }

/** A time at a precision: `at` is the wall clock at that precision, never an offset. */
export const TimePoint = z
  .strictObject({
    kind: z.literal('point'),
    at: z.string(),
    precision: Precision,
    daypart: Daypart.optional(),
    /** An IANA zone or a fixed offset ("+02:00"); required finer than a day, else the time is floating. */
    zone: z.string().optional(),
    approx: z.literal(true).optional(),
    /** How many leading digits of a year are known, on precision 'year' only. */
    sigDigits: z.number().optional(),
  })
  .superRefine(issueFrom(readPoint))
export type TimePoint = z.infer<typeof TimePoint>

const End = z.union([TimePoint, z.literal('open')])

/** Two ends, the end inclusive at its precision, or a start and an ISO 8601 duration. */
export const TimeInterval = z
  .union([
    z.strictObject({ kind: z.literal('interval'), start: End, end: End }),
    z.strictObject({ kind: z.literal('interval'), start: TimePoint, duration: z.string() }),
  ])
  .superRefine(issueFrom(checkInterval))
export type TimeInterval = z.infer<typeof TimeInterval>

/** A day or a month of every year: "--03-14", "--02-29", "--03". */
export const CalendarPartial = z
  .strictObject({
    kind: z.literal('partial'),
    value: z.string(),
    precision: z.enum(['day', 'month']),
  })
  .superRefine(issueFrom(checkPartial))
export type CalendarPartial = z.infer<typeof CalendarPartial>

export const LocatedTime = z.union([TimePoint, TimeInterval])
export type LocatedTime = z.infer<typeof LocatedTime>

export const TimeValue = z.union([LocatedTime, CalendarPartial])
export type TimeValue = z.infer<typeof TimeValue>

/** A repeating plan: RFC 5545's RRULE with no "RRULE:" prefix, its first occurrence, and its length. */
export const Recurrence = z
  .strictObject({
    kind: z.literal('recurrence'),
    rule: z.string(),
    /** Checked whole by the plan's own rule, so every start it does not take is `invalid_value`. */
    start: z.strictObject(TimePoint.shape),
    duration: z.string().optional(),
  })
  .superRefine(issueFrom(checkRecurrence))
export type Recurrence = z.infer<typeof Recurrence>
