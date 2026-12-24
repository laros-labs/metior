# `@laros/metior/grounding`

Readers that turn text into values, using only `Intl` and the locales passed in. Pass a list of locales to the word readers. A reader returns every distinct supported reading in any of the locales, sorted and without repeats, and returns `[]` or `null` when there is none. No reader picks one. Names are compared after stripping Unicode bidirectional control characters (`\p{Bidi_Control}`), Unicode normalisation (NFC), and lower-casing in the locale, with the curly apostrophe folded and whitespace collapsed. Host locale data determines which spellings are available. No reader throws on text.

```ts
import { readDayPeriod, readMarks, readRelativeTime, readZone, validateTimeExpression } from '@laros/metior/grounding'

console.log(JSON.stringify(readMarks('1.234'))) // {"readings":["1.234","1234"]}
console.log(JSON.stringify(readRelativeTime('कल', ['hi']))) // [{"unit":"day","count":-1,"named":true},{"unit":"day","count":1,"named":true}]
console.log(JSON.stringify(readDayPeriod('noon', ['en']))) // [{"kind":"period","startMinute":720,"endMinute":721}]
console.log(JSON.stringify(readDayPeriod('p. m.', ['es']))) // [{"kind":"meridiem","startMinute":720,"endMinute":1440}]
console.log(readZone('europe/madrid'), readZone('New York'), readZone('UTC+2')) // Europe/Madrid America/New_York +02:00
console.log(JSON.stringify(validateTimeExpression({ type: 'DATE', day: 5, month: 4 }, '5 de març', ['ca'])))
// {"parts":{"day":"matched","month":"disagreed"},"matched":["day"],"ungrounded":[],"disagreed":["month"]}
```

## Read numbers, units, and currencies

| Export | Meaning |
| --- | --- |
| `readMarks(text)` | Digits written with marks, as candidate decimals (`1,5` is `["1.5"]`, `1.234,5` is `["1234.5"]`, `1,234` and `1.234` are `["1.234", "1234"]`). Reads every number `Intl.NumberFormat` writes in any locale, its digits, marks and signs included. Answers `{ readings }`, or `null` when the text is not a single number. Takes no locale |
| `readUnitName(text, locales)` | Candidate UCUM codes of the units ECMA-402 names (`kilómetros` in `es` is `km`) |
| `readCurrencyName(text, locales)` | Candidate ISO 4217 codes whose code, symbol or name the text is (`euros` is `EUR`). A bare `dollars` names no one currency and gives `[]` |

## Read calendar words and zone names

| Export | Meaning |
| --- | --- |
| `readMonthName(text, locales)` | Month numbers (January = 1 to 12) by long or short name (`març` in `ca` is `3`) |
| `readWeekdayName(text, locales)` | ISO 8601 weekday numbers (Monday = 1 to 7; `lunes` in `es` is `1`) |
| `readRelativeTime(text, locales)` | `{ unit, count, named }` readings: "in 3 weeks" is `week`, 3, `named: false`; Hindi `कल` yields both `-1` (yesterday) and `1` (tomorrow) |
| `readDayPeriod(text, locales)` | `{ kind, startMinute, endMinute }` for a meridiem (`kind: 'meridiem'`) or a part of the day (`kind: 'period'`). The start is inclusive, the end exclusive; a start after the end wraps past midnight |
| `readEraName(text, locales)` | `'bce'` or `'ce'` (`a. C.` in `es` is `bce`) |
| `readZone(text)` | An IANA name in any case, an offset (`UTC+2`, `GMT-5`) as `±hh:mm`, or a city that is the last part of an IANA name (`New York` is `America/New_York`, `Zürich` is `Europe/Zurich`); `null` otherwise. Takes no locale. It says which zone a name would be, never that the text means a zone |

## Check a proposed time expression

`validateTimeExpression(expr, text, locales)` returns a `TimeGrounding` with a `PartStatus` (`matched`, `ungrounded`, or `disagreed`) per field set on `TimeExpression`, plus lists of `matched`, `ungrounded` (no reader for the field, or the text says nothing), and `disagreed` fields. Supply the expression from your form, parser, or model. The [extraction example](https://github.com/laros-labs/metior#catch-a-plausible-date-that-an-extractor-got-wrong) shows how to inspect a disagreement.

| Export | Meaning |
| --- | --- |
| `validateTimeExpression(expr, text, locales)` | Checks each field a `TimeExpression` sets against the text; answers `{ parts, matched, ungrounded, disagreed }` |
| `Era`, `RelativeTimeUnit`, `Weekday` | Re-exported from [time](./time.md) |
| `RelativeTimeReading`, `DayPeriodReading`, `DayPeriodKind`, `PartStatus`, `TimeGrounding` | The types of the readers' answers |

`grounding` imports [units](./units.md) for currency codes, so it loads the UCUM table. Names come from the host's `Intl` and nowhere else (see [Limits](./standards-and-limits.md#limits)).

[← Back to README](https://github.com/laros-labs/metior#readme)
