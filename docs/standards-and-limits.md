# Standards, errors, and limits

## Standards

| Module | Follows | Where metior differs |
| --- | --- | --- |
| `units` | [UCUM](https://ucum.org/ucum) 2.2: the grammar, the table and the rules for special units | A special unit in any other algebra (`Cel/h`) is `null`, as UCUM § 22 says special units take part in no algebra. A unit whose function has no offset (`[pH]`, `ln`) never converts |
| `decimal`, `amounts` | Decimal arithmetic by [decimal.js](https://mikemcl.github.io/decimal.js/) | 1,000 significant digits are kept. A written number is limited to 100 significant digits and an exponent of ±400 |
| `time` | [ISO 8601](https://www.iso.org/iso-8601-date-and-time-format.html) for instants, durations, weeks and the proleptic Gregorian calendar; [EDTF](https://www.loc.gov/standards/datetime/) for dates, intervals, seasons and sub-year groupings; [IANA](https://www.iana.org/time-zones) zones through `Temporal` | See the list below |
| `time` | [RFC 5545](https://www.rfc-editor.org/rfc/rfc5545) for repeating rules | A time that does not exist on a clock-change night moves to the same time after the gap and is that day's occurrence; a time that occurs twice takes its first pass (RFC 5545 § 3.3.10, second sentence). `COUNT` and `UNTIL` are applied to each occurrence once it is placed in the zone. A plan's start is a point at `day`, `hour` or `minute` with an IANA zone. `RDATE` and `EXDATE` are not read |
| `time` (`TimeExpression`) | [ISO 24617-1](https://www.iso.org/standard/37331.html) (TIMEX3) | (1) Structured fields replace TIMEX3's packed `value` string, and an omitted field is TIMEX3's `X`. (2) `anchorTimeID` is replaced by the `anchor` argument of `toTimes` plus `relation` and `offset`. (3) `beginPoint` and `endPoint` are nested expressions, not pointers. (4) ISO 8601 weekday numbers, EDTF `quadrimester`, `semester` and `hemisphere`, and `meridiem` and `clock24` keep a 12-hour ambiguity open |
| `grounding` | [CLDR](https://cldr.unicode.org/) names and number formats through [ECMA-402](https://tc39.es/ecma402/) `Intl`; [ISO 4217](https://www.iso.org/iso-4217-currency-codes.html) currency codes | Names come from the host's `Intl` and nowhere else; a name `Intl` does not write is not read (see [Limits](#limits)) |

Where `time` follows EDTF with a change:

- EDTF's seasons 21 to 24 are "independent of location"; they are read as the northern ones. 25 to 28 are also
  northern and are written as 21 to 24, so `2026-21` and `2026-25` are one value. 29 to 32 are the southern
  seasons and keep their codes. Seasons are meteorological.
- Offsets are read as `Z`, `±hh`, `±hh:mm` and `±hhmm`, up to ±14:00. EDTF does not permit the basic form
  `±hhmm`; metior reads it and writes `±hh:mm`.
- A time finer than a day with no offset and no zone (EDTF's "local time") is refused with `missing_zone`. Write
  the zone after the time.
- EDTF's `?` (uncertain) is refused with `invalid_value`; `~` (approximate) is read as `approx`.
- Quarters are `2026-33` to `2026-36`, quadrimesters `2026-37` to `2026-39` and semesters `2026-40` and
  `2026-41`.

## Errors

Catch a `TimeError` and inspect its `code` (typed as `TimeErrorCode`) when parsing dates or resolving time expressions.

| Class | Thrown by | Code |
| --- | --- | --- |
| `RangeError` | `decimal` | `invalid_decimal`, `invalid_places`, `invalid_exponent`, `zero_denominator`. The message is the code; there is no `code` property |
| `TimeError` | `time`, and `bridge` where it takes a time | `invalid_value`, `invalid_instant`, `invalid_calendar_date`, `invalid_zone`, `missing_zone`, `year_out_of_range`, `invalid_sig_digits`, `inverted_interval`, `precision_mismatch`, `invalid_rrule`, `expansion_limit`. The message is the code, and so is the `code` property |
| Zod issue | The `Amount`, `TimePoint`, `TimeInterval`, `CalendarPartial` and `Recurrence` schemas | `invalid_value` for an `Amount`; the `TimeError` code for a time shape |

The error codes omit the input text. Lookup functions such as `readUnit` and `parseZone` return `null` for an unknown value. Grounding word readers return an empty array when they find no reading.

## Limits

- The calendar is Gregorian, proleptic, with year 0 as 1 BCE. Month and weekday names are the Gregorian
  calendar's in every locale: a month name of another calendar (Persian `فروردین`) is no month.
- A year up to 270,000 in either direction works on `Temporal`'s calendar. A farther one is counted by whole days at
  `day` or coarser only, and a finer precision on it is `precision_mismatch`. Past about 290 billion years is
  `year_out_of_range`. In EDTF's `Y` form, past six digits, a time is at `year` or coarser.
- `expandRecurrence` answers at most 500 occurrences for a window.
- A repeating plan has no `RDATE` or `EXDATE`.
- `Intl` does not write "midnight" for 00:00 in `en`, `es`, `ca` or `fr`, and writes "de la mañana" in `es`, not
  the bare "mañana", so `readDayPeriod` does not read those. `Intl` writes "BC" and "AD" in `en`, not "BCE" and
  "CE", so `readEraName` reads what `Intl` writes.
- A special unit takes part in no other algebra, and a unit with an arbitrary scale converts to nothing.
- Names, currencies and units are as complete as the host's `Intl`; another engine can know fewer.

[← Back to README](https://github.com/laros-labs/metior#readme)
