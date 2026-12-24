# `@laros/metior/protocol`

Import these types with `import type` (types only, with no import). Branch on `AggregateResult<T>.status` to handle `ok` (value, count, and basis), `empty` (zero items), or `incomplete` (reason, count, and optional groups). `AggregateBasis` describes the inputs’ approximation, ranges, and coarsest resolution. `IncompleteReason` distinguishes mixed currencies, dimensions, or scales, unbounded ranges, statistical spread, unsupported operations, insufficient points, and inexact times.

| Export | Meaning |
| --- | --- |
| `AggregateResult<T>` | `{ status: 'ok', value, count, basis }`, `{ status: 'empty', count: 0 }`, or `{ status: 'incomplete', reason, count, groups? }`. An aggregate uses every item or says why it did not |
| `AggregateBasis` | `hasApprox`, `hasRanges` and the optional `coarsestResolution`, a written decimal |
| `IncompleteReason` | `mixed_currencies`, `mixed_dimensions`, `mixed_scales`, `unbounded_range`, `unsupported_for_scale_kind`, `statistical_spread`, `insufficient_points`, `inexact_time` |

[← Back to README](https://github.com/laros-labs/metior#readme)
