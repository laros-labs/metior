# `@laros/metior/decimal`

## Read and write decimal strings

`isDecimal(text)` checks the input grammar: `-?(0|[1-9]\d*)(\.\d+)?(e-?[1-9]\d*)?` (no minus zero). `toDec(text)` creates an opaque `Dec`. `formatDec(value, places?)` writes it back, optionally rounding to a fixed number of decimal places. `placesOf(text)` counts written decimal places and `resolution(text)` gives the increment of the last written digit. For `82.40`, those are `2` and `0.01`.

Input accepts up to 100 significant digits and exponents from −400 to 400. Computation uses `decimal.js` at 1,000 significant digits. A quotient is kept as a `Ratio` and rounded once, when a caller says where. A result is never minus zero. See [Errors](./standards-and-limits.md#errors) for invalid inputs and rounding parameters.

## Calculate and round

- `add`, `sub`, `mul`, `neg`, `abs`, `pow`, and `powerOfTen` work on decimals. `cmp(a, b)` orders decimals and ratios and returns `-1`, `0`, or `1`.
- `ratio(n, d)` represents an exact quotient as a `Ratio`. `toRatio`, `addRatios`, `subRatios`, `mulRatios`, and `divRatios` let you carry quotients through a calculation.
- `round(value, places, mode)` rounds at the requested decimal place. Use `'halfAway'` for ties away from zero, `'up'` for any remainder away from zero, `'floor'` toward minus infinity, or `'ceiling'` toward plus infinity. `toWhole` returns a `bigint`, rounding halves away from zero.

```ts
import { add, formatDec, ratio, round, toDec, toWhole } from '@laros/metior/decimal'

console.log(formatDec(add(toDec('0.1'), toDec('0.2')))) // 0.3
console.log(formatDec(round(ratio(toDec('2'), toDec('3')), 3, 'halfAway'))) // 0.667
console.log(toWhole(ratio(toDec('7'), toDec('2')))) // 4n
console.log(toWhole(ratio(toDec('-7'), toDec('2')))) // -4n
```

| Export | Meaning | Throws (`RangeError`, the message is the code) |
| --- | --- | --- |
| `Dec` | An exact decimal. Opaque: open it only with this module | |
| `Ratio` | `{ n: Dec; d: Dec }`, an exact quotient, `d` not 0 | |
| `isDecimal(text)` | True when `text` is a string in the written grammar | |
| `toDec(text)` | A written decimal as a `Dec` | `invalid_decimal` |
| `formatDec(d, places?)` | Text in the written grammar. With `places`, exactly that many, rounded half away from zero; without, plain whenever the plain text fits the written grammar (up to 100 significant digits and exponent -400 to 400), else with `e` | `invalid_places` |
| `placesOf(text)` | Written decimal places in `text` (`"82.40"` is `2`, `"6.022e23"` is `0`) | `invalid_decimal` |
| `add`, `sub`, `mul`, `neg`, `abs` | Exact arithmetic on `Dec` | |
| `pow(d, n)` | `d` to a whole power from 0, exact while the digits fit in 1,000 | `invalid_exponent` |
| `powerOfTen(n)` | Ten to a whole power: `powerOfTen(-3)` is 0.001 | `invalid_exponent` |
| `ratio(n, d)` | A quotient, with its sign on `n` | `zero_denominator` |
| `toRatio(x)` | A `Dec` as `x/1`; a `Ratio` with its sign on `n` | `zero_denominator` |
| `addRatios`, `subRatios`, `mulRatios`, `divRatios` | Exact arithmetic on `Dec \| Ratio`, kept unrounded | `zero_denominator` |
| `cmp(a, b)` | -1, 0 or 1, exact at any length, a ratio included | `zero_denominator` |
| `round(x, places, mode)` | Rounded at `places` decimal places, negative for tens. `'halfAway'` rounds half away from zero, `'up'` rounds any remainder away from zero, `'floor'` toward minus infinity, and `'ceiling'` toward plus infinity | `invalid_places` |
| `toWhole(x)` | The whole number as a `bigint`, half away from zero | `zero_denominator` |
| `resolution(text)` | One unit of the last written place: `"82.0"` is 0.1, `"6.022e23"` is 1e20 | `invalid_decimal` |

[← Back to README](https://github.com/laros-labs/metior#readme)
