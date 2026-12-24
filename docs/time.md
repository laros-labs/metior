# `@laros/metior/time`

## Parse dates and choose a precision

`parseEdtf(text)` and `formatEdtf(value)` read and write dates, approximate dates (`2026-11~`), intervals, and calendar partials (`--03-14`, a day or month of every year). A `TimePoint` has an `at` and a `precision`. A `TimeInterval` has bounds. A `CalendarPartial` describes a recurring calendar fragment. `LocatedTime` covers points and intervals, and `TimeValue` also includes partials.

`Precision` and `PRECISIONS` cover nanoseconds through millennia, finest first (`nanosecond`, `microsecond`, `millisecond`, `second`, `minute`, `hour`, `daypart`, `day`, `week`, `month`, `quarter`, `season`, `quadrimester`, `semester`, `year`, `decade`, `century`, `millennium`), including `Daypart`. Years follow ISO 8601's proleptic Gregorian calendar, year 0 being 1 BCE. Use `toPoint` to express an instant or wall-clock time at a precision, `coarsen` to reduce precision, and `coarserOf`, `finerOf`, or `nextCoarser` to compare precision levels.

```ts
import { effectiveSpan, formatEdtf, formatInstant, parseEdtf, type TimePoint } from '@laros/metior/time'

const month = parseEdtf('2026-11~')
console.log(JSON.stringify(month)) // {"kind":"point","at":"2026-11","precision":"month","approx":true}
console.log(formatEdtf(month)) // 2026-11~
const day: TimePoint = { kind: 'point', at: '2026-03-29', precision: 'day' }
const span = effectiveSpan(day, 'Europe/Madrid')
console.log(formatInstant(span.start!, 'Europe/Madrid')) // 2026-03-29T00:00+01:00
console.log(formatInstant(span.end!, 'Europe/Madrid')) // 2026-03-30T00:00+02:00
```

## Search, compare, and sort periods

A time counts as its whole period at its precision on its zone's wall clock, worked out when read and never stored: 29 March 2026 in Madrid runs from `2026-03-29T00:00+01:00` to `2026-03-30T00:00+02:00`, 23 elapsed hours because clocks move forward. A time finer than a day names its zone. A day or coarser may leave it out and is then floating, placed on the timeline only with a context zone. Nothing defaults to UTC.

| Function | Question it answers |
| --- | --- |
| `rawSpan`, `effectiveSpan` | Which instants does this value cover? The effective `Span` widens approximate values. Spans include the start and exclude the end; open ends are `null` |
| `sameValue`, `sameSpan` | Do these values express the same date at the same precision? Do they cover the same period? |
| `overlaps`, `covers`, `before` | Do the periods intersect? Does the first contain the second, or end by the time the second starts? |
| `compareOrder` | Total order by period boundaries (`start`, `end`) and then by form |

## Convert instants and time zones

- `parseInstant(text, zone?)` and `formatInstant(instant, zone, precision?)` read and write ISO 8601 instants (to nine fractional digits). `Instant` stores `{ sec: bigint; ns: number }` since `1970-01-01T00:00Z`. An offset-free input needs a zone.
- `toEpochMs` and `fromEpochMs` convert milliseconds since the Unix epoch. `toEpochMs` floors submillisecond precision. `toNs` and `fromNs` convert exact epoch nanoseconds as `bigint`.
- `toCivil` gives the local calendar fields and UTC offset in minutes. `CivilDate`, `CivilTime`, and `CivilClock` describe calendar and clock fields.
- `isZone`, `parseZone`, and `sameZone` validate, normalize (to Temporal casing or `±hh:mm`), and compare IANA names and fixed offsets up to `±14:00`.

## Add durations and navigate the calendar

- `parseDuration` and `formatDuration` convert between ISO 8601 text and `DurationParts`. `PT90M` formats as `PT1H30M`. `CALENDAR_DESIGNATORS` maps calendar unit codes to their ISO duration letters.
- `addCalendarDuration` adds calendar parts on the wall clock (31 January plus `P1M` is 28 February) and time parts (`H`, `M`, `S`) as elapsed time. `countCalendarUnits` counts whole days, weeks, months, or years between instants in a zone.
- `isDate`, `compareDays`, and `addDays` operate on calendar dates. `weekdayOf` gives the ISO 8601 weekday (Monday 1 to Sunday 7). `toWeekday` finds the `count`-th strictly following or preceding day with that weekday.

## Resolve relative expressions

A time expression is words read into fields, modelled on ISO 24617-1 (TIMEX3). `toTimes(expression, anchor, zone, policy?)` resolves structured fields such as “next” and “Friday”, exact across clock changes, year ends, and leap days. Each candidate includes the `choices` and `assumed` entries behind it (`TimeCandidate`, `TimeChoiceKey`, `Assumption`, `AssumedKey`). Your app can show alternatives or settle choices with a `TimePolicy` (`TimeDirection`).

```js
import { parseInstant, toTimes } from '@laros/metior/time'

const tuesday = parseInstant('2026-11-24T12:00Z')
const friday = { type: 'DATE', weekday: 5, relation: 'next' }
const result = toTimes(friday, tuesday, 'Europe/Madrid')
if (result.status === 'ok') {
  console.log(result.candidates.map((c) => c.value.at)) // ['2026-11-27', '2026-12-04']
}
```

`TimeExpression` is the input schema; `TimeExpressionType`, `TimeMod`, `Era`, `Hemisphere`, `OffsetUnit`, and `RelativeTimeUnit` describe its fields. `inheritRangeEnd` fills eligible missing fields of one endpoint from its partner. A `TimeResolution` has status `ok`, `duration` (with `mod`), `recurrence`, or `unlocated_set` (for example, “twice a week” without named days). With "5 o'clock" and no meridiem, `toTimes` returns `05:00` (`hour_half: 'am'`) and `17:00` (`'pm'`).

## Expand repeating schedules

`expandRecurrence(plan, window)` returns up to 500 `Occurrence` entries whose starts fall inside the half-open window (`start` inclusive, `end` exclusive), earliest first. A `Recurrence` contains an RFC 5545 rule, a zoned start, and an optional length. `sameRecurrence` compares normalized plans, and `ruleUnitOf` finds the finest precision a rule names.

A time a clock change skips moves to the same time after the gap and is that day's occurrence; a time that occurs twice takes its first pass. Here 02:30 does not exist on 29 March 2026 in Madrid:

```ts
import { expandRecurrence, formatInstant, parseInstant, type Recurrence } from '@laros/metior/time'

const plan: Recurrence = {
  kind: 'recurrence',
  rule: 'FREQ=DAILY',
  start: { kind: 'point', at: '2026-03-27T02:30', precision: 'minute', zone: 'Europe/Madrid' },
}
const window = { start: parseInstant('2026-03-27T00:00:00+01:00'), end: parseInstant('2026-03-31T00:00:00+02:00') }
console.log(expandRecurrence(plan, window).map((o) => formatInstant(o.start, 'Europe/Madrid')))
// [ "2026-03-27T02:30+01:00", "2026-03-28T02:30+01:00", "2026-03-29T03:30+02:00", "2026-03-30T02:30+02:00" ]
```

See [Standards, errors, and limits](./standards-and-limits.md#standards) for recurrence behavior and supported rule features.

## Reference

| Export | Meaning | Throws (`TimeError` code) |
| --- | --- | --- |
| `TimePoint`, `TimeInterval`, `CalendarPartial`, `Recurrence` | Zod schemas and types of the shapes. A failed parse carries the `TimeError` code as the issue message | [Errors](./standards-and-limits.md#errors) |
| `LocatedTime`, `TimeValue` | A point or an interval; those or a partial | |
| `Daypart` | `night` (00:00 to 06:00), `morning`, `afternoon`, `evening`, on the zone's wall clock | |
| `Precision`, `PRECISIONS` | The Zod enum, and the list of precisions, finest first | |
| `coarserOf(a, b)`, `finerOf(a, b)`, `nextCoarser(p)` | Compare precisions (`quarter`/`season`/`quadrimester`/`semester` -> coarser `year`, finer `month`); next step of the "around" ladder | |
| `Instant` | `{ sec: bigint; ns: number }`, an exact instant since `1970-01-01T00:00Z` | |
| `parseInstant(text, zone?)` | An ISO 8601 instant, a fraction to nine digits; date/time without offset uses `zone`'s wall clock | `invalid_instant`, `invalid_calendar_date`, `invalid_zone`, `missing_zone`, `year_out_of_range` |
| `formatInstant(i, zone, precision?)` | ISO 8601 with the zone's offset at that instant | `invalid_zone`, `year_out_of_range` |
| `toEpochMs(i)`, `fromEpochMs(ms)`, `toNs(i)`, `fromNs(ns)` | Convert between `Instant`, floored milliseconds, and exact nanoseconds (`bigint`) | `year_out_of_range`; `invalid_instant` |
| `toCivil(i, zone)`, `CivilDate`, `CivilTime`, `CivilClock` | Wall clock of an instant in a zone with UTC offset in minutes | `invalid_zone`, `year_out_of_range` |
| `toPoint(t, precision, zone?)` | Point at a precision holding an instant or wall clock in a zone | `missing_zone`, `invalid_zone`, `invalid_calendar_date` |
| `coarsen(p, target, contextZone?)` | Coarser-precision point holding the time, `approx` dropped | `precision_mismatch` |
| `addCalendarDuration(p, duration, contextZone?)`, `countCalendarUnits` | Add ISO 8601 durations (calendar on wall clock, clock as elapsed time); count whole calendar units in a zone | `precision_mismatch`, `invalid_value` |
| `parseEdtf(text)`, `formatEdtf(t)` | EDTF text to a time and back (`2026-03-29T02:30 Europe/Madrid`) | `invalid_value`, `invalid_calendar_date`, `missing_zone`, and [the other codes](./standards-and-limits.md#errors) |
| `parseDuration(text)`, `formatDuration(parts)`, `DurationParts`, `CALENDAR_DESIGNATORS` | ISO 8601 duration parsing/normalization (`PT90M` -> `PT1H30M`) and calendar unit letter map | `invalid_value` |
| `rawSpan(p, contextZone?)`, `effectiveSpan(t, contextZone?)`, `Span` | Period of a point or time in exact instants, half-open (`null` for open end) | `missing_zone`, `invalid_zone` |
| `sameValue`, `sameSpan`, `overlaps`, `before`, `covers`, `compareOrder` | Value equality, span comparisons, and total boundary/form ordering | `missing_zone` |
| `expandRecurrence(plan, window)`, `Occurrence`, `sameRecurrence`, `ruleUnitOf` | Expand up to 500 occurrences in a half-open window, compare normalized plans, inspect finest rule unit | `invalid_rrule`, `invalid_value`, `expansion_limit` |
| `isZone(zone)`, `parseZone(zone)`, `sameZone(a, b)` | Validate, normalize, and compare IANA zones and fixed offsets (`±14:00`) | none: `false` or `null` |
| `weekdayOf(d)`, `Weekday`, `toWeekday`, `isDate`, `compareDays`, `addDays` | Calendar date arithmetic and ISO 8601 weekdays (Monday 1 to Sunday 7) | `invalid_value`, `invalid_calendar_date`, `missing_zone`, `invalid_zone`, `year_out_of_range` |
| `TimeExpression`, `TimeExpressionType`, `TimeMod`, `Era`, `Hemisphere`, `RelativeTimeUnit`, `OffsetUnit`, `inheritRangeEnd`, `settleByDaypart` | Time expression Zod schemas, enums, and helpers | |
| `toTimes(expr, anchor, zone, policy?)`, `TimePolicy`, `TimeDirection`, `TimeResolution`, `TimeCandidate`, `TimeChoiceKey`, `Assumption`, `AssumedKey` | Resolve relative time expressions and inspect candidate choices/assumptions | `invalid_zone`, `invalid_calendar_date`, `inverted_interval`, `invalid_value`, `year_out_of_range` |
| `TimeError`, `TimeErrorCode` | The error class and Zod enum of its codes | |

See [Standards, errors, and limits](./standards-and-limits.md) for EDTF rules, error codes, and range limits.

[← Back to README](https://github.com/laros-labs/metior#readme)
