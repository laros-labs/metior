# `@laros/metior/bridge`

Where amounts and times meet. An amount of time and an ISO 8601 duration convert both ways, the difference
between two times is an amount, and an aggregate works over every item or says why it cannot.

## Aggregate measurements

```js
import { aggregate } from '@laros/metior/bridge'

const sample = (value, unit) => ({ amount: { unit, magnitude: { kind: 'point', value } } })
const result = aggregate([sample('250', 'g'), sample('1', 'kg')], 'sum', { unit: 'g' })
if (result.status === 'ok') console.log(result.value.magnitude.value) // '1250'
```

`aggregate(items, op, options?)` supports `count`, `sum`, `min`, `max`, `mean`, `latest`, and `trend`. A `TimedAmount` can carry the time of a reading. `AggregateOp` and `AggregateOptions` describe the operation, output unit, and time unit for a trend (`a` when left out). If readings have incompatible dimensions or currencies, inspect the `incomplete` result before displaying a total.

```ts
import { aggregate, amountToCalendarDuration, diffAsAmount } from '@laros/metior/bridge'

console.log(amountToCalendarDuration({ magnitude: { kind: 'point', value: '1.5' }, unit: 'h' })) // PT1H30M
const day = (at: string) => ({ kind: 'point', at, precision: 'day' }) as const
console.log(JSON.stringify(diffAsAmount(day('2026-03-28'), day('2026-03-30'), 'd', 'Europe/Madrid').status)) // "ok"
const kg = (value: string) => ({ amount: { magnitude: { kind: 'point', value }, unit: 'kg' } }) as const
console.log(JSON.stringify(aggregate([kg('82'), kg('83')], 'mean')))
// {"status":"ok","value":{"unit":"kg","magnitude":{"kind":"point","value":"82.50"}},"count":2,"basis":{"hasApprox":false,"hasRanges":false,"coarsestResolution":"1"}}
```

## Convert durations and measure elapsed time

| Export | Meaning | Errors |
| --- | --- | --- |
| `amountToCalendarDuration(a)` | `d`, `wk`, `mo` and `a` as whole `PnD`, `PnW`, `PnM`, `PnY`; any other time unit as exact seconds when they end within nine places (`1.5 h` is `PT1H30M`); `null` otherwise | none: `null` |
| `calendarDurationToAmount(d)` | One calendar part alone is that number in `a`, `mo`, `wk` or `d`; years with months are months; weeks with days are days; time parts are seconds. `null` for months or years mixed with days or time, or days with time (`P1DT2H`: a day on the wall clock is not 86,400 s) | none: `null` |
| `diffAsAmount(from, to, unit, contextZone?)` | `to` minus `from`, signed, in `unit`. `d`, `wk`, `mo` and `a` count on the calendar of one zone, whole and truncated toward zero (a 23-hour day is 1 `d`); other time units count exact seconds between the starts of the two periods. `incomplete` for an interval, a partial, `approx`, or a precision coarser than the unit | `missing_zone` for a floating time with no zone |
| `addAmountToTime(p, a, contextZone?)` | A time plus an amount of time | `invalid_value`, and those of `addCalendarDuration` |
| `aggregate(items, op, options?)` | `count`, `sum`, `min`, `max`, `mean`, `latest` or `trend` over every item, worked out exactly in base units and rounded once. Several dimension keys give `incomplete` with each group's own value | `missing_zone` for a floating `at` in `latest` |
| `AggregateOp`, `AggregateOptions`, `TimedAmount` | The operations; `unit` to answer in and `trendPer`, the time unit of a `trend` (`a` when left out); an amount with the time it holds at (`at`, read by `latest` and `trend`) | |

See also [Amounts](./amounts.md), [Time](./time.md), and [Protocol](./protocol.md).

[← Back to README](https://github.com/laros-labs/metior#readme)
