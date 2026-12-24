/** Why an aggregate is not worked out over every item it was given. */
export type IncompleteReason =
  | 'mixed_currencies'
  | 'mixed_dimensions'
  | 'mixed_scales'
  | 'unbounded_range'
  | 'unsupported_for_scale_kind'
  | 'insufficient_points'
  | 'inexact_time'
  | 'statistical_spread'

export interface AggregateBasis {
  hasApprox: boolean
  hasRanges: boolean
  /** A written decimal, as `isDecimal` from `@laros/metior/decimal` accepts it. */
  coarsestResolution?: string
}

/** An aggregate of amounts or times: worked out over every item, empty, or incomplete with its reason. */
export type AggregateResult<T> =
  | { status: 'ok'; value: T; count: number; basis: AggregateBasis }
  | { status: 'empty'; count: 0 }
  | {
      status: 'incomplete'
      reason: IncompleteReason
      count: number
      groups?: { key: string; value: T; count: number }[]
    }
