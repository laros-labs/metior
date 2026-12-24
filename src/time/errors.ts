import { z } from 'zod'

/** Why a time is refused. A code never carries the input's text. */
export const TimeErrorCode = z.enum([
  'invalid_value',
  'invalid_instant',
  'invalid_calendar_date',
  'invalid_zone',
  'missing_zone',
  'year_out_of_range',
  'invalid_sig_digits',
  'inverted_interval',
  'precision_mismatch',
  'invalid_rrule',
  'expansion_limit',
])
export type TimeErrorCode = z.infer<typeof TimeErrorCode>

/** The one error of this module: its message is its code, never the input. */
export class TimeError extends Error {
  readonly code: TimeErrorCode

  constructor(code: TimeErrorCode) {
    super(code)
    this.name = 'TimeError'
    this.code = code
  }
}

export const refuse = (code: TimeErrorCode): never => {
  throw new TimeError(code)
}

/** The code a TimeError carries, or null when the call answers. Any other error is rethrown. */
export function codeOf(read: () => unknown): TimeErrorCode | null {
  try {
    read()
    return null
  } catch (error) {
    if (error instanceof TimeError) return error.code
    throw error
  }
}
