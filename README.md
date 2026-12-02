# @laros/metior

[laros.systems/metior](https://laros.systems/metior/) · [GitHub](https://github.com/laros-labs/metior) · [npm](https://www.npmjs.com/package/@laros/metior)

Metior helps JavaScript and TypeScript apps compare, search, and calculate with measurements and dates as people wrote them. Use it when your input comes from a spreadsheet, a document, or a form and the way a value was written affects what you can do with it.

Suppose a thermometer rounds its display to whole degrees. Could its `20 °C` and another instrument’s `20.4 °C` describe the same reading? Yes. The second reading rounds to `20`. If the first instrument displays tenths and says `20.0 °C`, the readings disagree at that precision.

```sh
npm install @laros/metior
```

```js
import { sameValue } from '@laros/metior/amounts'

const celsius = value => ({ unit: 'Cel', magnitude: { kind: 'point', value } })
const agree = (a, b) => sameValue(celsius(a), celsius(b))
const withinHalfDegree = (a, b) => Math.abs(Number(a) - Number(b)) <= 0.5

console.log(withinHalfDegree('20',   '20.4'), agree('20',   '20.4')) // true  true
console.log(withinHalfDegree('20.0', '20.4'), agree('20.0', '20.4')) // true  false
```

Both pairs have the same numeric gap, so **every fixed tolerance gives the same answer for both rows**. If your requirement is “within half a degree,” the one-line JavaScript check is enough. Use `sameValue` when the last digit supplied by the source matters. A trailing zero added by your UI is just formatting, so pass the original reading.

## Why use Metior?

If your checkout receives prices in one known currency and needs to total and display them, `decimal.js` and `Intl.NumberFormat` already do the job. Metior builds on decimal arithmetic and the host’s locale data for apps that also need to decide **what the input means, which values can be compared, and what precision the answer supports**. [decimal.js API](https://mikemcl.github.io/decimal.js/) · [Intl.NumberFormat](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Global_Objects/Intl/NumberFormat)

| If you need to… | A focused option | What Metior gives your application |
| --- | --- | --- |
| Parse a localized number | Globalize parses numbers using a chosen locale. [Globalize number parser](https://github.com/globalizejs/globalize#number-module) | Import `1,234` with an unknown source locale and get both possible values. Your app can use context or ask the user before committing to one. |
| Convert measurements | math.js supports unit arithmetic and fractional conversion. [math.js units](https://mathjs.org/docs/datatypes/units.html) | Carry written precision, ranges, and estimates through comparison. Ask whether two intervals overlap, or average compatible readings into a requested unit. |
| Search dates of varying precision | Temporal represents year-months and zoned instants. edtf.js parses extended date notation. [Temporal types](https://tc39.es/proposal-temporal/docs/strings.html) · [edtf.js](https://github.com/inukshuk/edtf.js) | Store “March 2026” as a month and find it in a search for March 18. The same overlap operation works when the next entry specifies a day or an interval. |
| Check dates extracted from prose | Microsoft Recognizers-Text finds numbers, units, and dates in free text. [Recognizers-Text](https://github.com/microsoft/Recognizers-Text) | Give Metior a proposed date and the source words. It tells you which fields the text supports, contradicts, or leaves unresolved. |

## Working examples

### Import a spreadsheet with an unknown locale

```js
import { readMarks } from '@laros/metior/grounding'

console.log(readMarks('1.234,50')?.readings) // ['1234.50']
console.log(readMarks('1,234')?.readings) // ['1.234', '1234']
```

The first cell has one reading and retains its two decimal places. For the second, guessing the separator could change the value by a factor of a thousand.

### Catch a plausible date that an extractor got wrong

```js
import { validateTimeExpression } from '@laros/metior/grounding'

const extracted = { type: 'DATE', day: 5, month: 4 }
const check = validateTimeExpression(extracted, '5 de març', ['ca'])
console.log(check.parts) // { day: 'matched', month: 'disagreed' }
```

April 5 is a valid date, so a schema check alone would pass it. The Catalan source says March 5. Your review UI can flag just the month. When the source gives no evidence for a field, the result is `ungrounded`.

### Search a month as a month

```js
import { overlaps, parseEdtf } from '@laros/metior/time'

const entry = parseEdtf('2026-03')
console.log(entry.precision) // 'month'
console.log(overlaps(entry, parseEdtf('2026-03-18'), 'Europe/Madrid')) // true
console.log(overlaps(entry, parseEdtf('2026-04-01'), 'Europe/Madrid')) // false
```

The entry can stay at month precision in storage. The search supplies a time zone when it needs to compare the period’s boundaries.

## API guide

Import the subpath you need. The package ships ES modules and TypeScript declarations for Node, Bun, and browsers. The time module can be used on its own. The grounding module loads the units table and uses the host’s `Intl` for localized names.

| Task | Import |
| --- | --- |
| [Compare and convert measurements](https://github.com/laros-labs/metior/blob/main/docs/amounts.md) | `@laros/metior/amounts` |
| [Read localized text and check extracted dates](https://github.com/laros-labs/metior/blob/main/docs/grounding.md) | `@laros/metior/grounding` |
| [Work with dates, intervals, and schedules](https://github.com/laros-labs/metior/blob/main/docs/time.md) | `@laros/metior/time` |
| [Combine measurements and time](https://github.com/laros-labs/metior/blob/main/docs/bridge.md) | `@laros/metior/bridge` |
| [Handle aggregate results](https://github.com/laros-labs/metior/blob/main/docs/protocol.md) | `@laros/metior/protocol` (types only) |
| [Calculate with decimals and exact ratios](https://github.com/laros-labs/metior/blob/main/docs/decimal.md) | `@laros/metior/decimal` |
| [Inspect unit codes and conversion factors](https://github.com/laros-labs/metior/blob/main/docs/units.md) | `@laros/metior/units` |

See [Standards, errors, and limits](https://github.com/laros-labs/metior/blob/main/docs/standards-and-limits.md) for UCUM, ISO 8601/EDTF/RFC 5545 differences, error codes, and limits.

## Licence and credits

MIT. See `LICENSE` and `NOTICE`.

`ucum-essence.xml` and the data module made from it are the table of the Unified Code for Units of Measure
(UCUM), held unchanged. Copyright 1999-2024 Regenstrief Institute, Inc. and the UCUM Organization, under the
[UCUM licence](https://ucum.org/license), version 1.1. The package's own source holds UCUM codes too. The
Regenstrief Institute and the UCUM Organization do not endorse this package.

The package declares four MIT-licensed dependencies on npm, namely `decimal.js`, `temporal-polyfill`, `rrule-temporal`, and `zod`.
