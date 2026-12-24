# `@laros/metior/amounts`

## Describe a measurement

`Amount` is both a TypeScript type and a Zod schema. Use `Amount.safeParse(input)` at an input boundary. Write numbers as decimal strings. The `magnitude` can be a `point`, an `estimate` (a value with a spread, `plus_minus` or `bounds`, and an optional `basis` of `tolerance`, `sd`, `se`, `ci` or `iqr` and `level`), or a `range` (`min` and `max`, either open, either exclusive). Use `isDelta` for a temperature *change*, `scale` (`{ min?, max }`) for a rating out of a bound, `approx` when approximate, `currencyPower` (`-1` for "per currency unit"), and `currency` for a monetary amount. Every number is a decimal as written, so `82.0` and `82` keep their different resolutions.

Two amounts compare only when their dimension keys are equal. The key holds the currency and its power, the UCUM dimension, the labels on each side, the scale, and `isDelta`. Equal values are decided on a grid: its step is the coarsest written resolution of the group, and its origin is the unit's own zero. 20 °C and 20.4 °C are the same value on a grid of whole degrees, and 19.4 °C and 20 °C are not.

## Convert units

```ts
import { convert, sameValue, type Amount } from '@laros/metior/amounts'

const point = (value: string, unit: string): Amount => ({ magnitude: { kind: 'point', value }, unit })
console.log(JSON.stringify(convert(point('80', '[degRe]'), 'Cel'))) // {"magnitude":{"kind":"point","value":"100"},"unit":"Cel"}
console.log(JSON.stringify(convert(point('1', 'kcal/h'), 'kJ/h'))) // {"magnitude":{"kind":"point","value":"4.184"},"unit":"kJ/h"}
console.log(sameValue(point('20', 'Cel'), point('20.4', 'Cel'))) // true
console.log(sameValue(point('19.4', 'Cel'), point('20', 'Cel'))) // false
console.log(convert(point('10', 'm'), 'kg')) // null
```

`convert(amount, unit, extraPlaces?)` converts compatible units and rounds once if the decimal expansion repeats; with `extraPlaces`, always writes that many decimal places more. Incompatible dimensions, unsupported scales, and unknown units return `null`. `formatResult(ratio, finest, extraPlaces?)` applies the result-rounding rule directly. `finestOf(amount)` gives the smallest written increment in the amount’s own unit.

## Compare, sort, and group readings

| Export | Meaning | Errors |
| --- | --- | --- |
| `Amount` | The Zod schema and the type. A failed parse carries the issue message `invalid_value` and never the input | Zod issue `invalid_value` |
| `Grid` | `{ step: Ratio; origin: Ratio }`, both in base units | |
| `Interval`, `End` | Exact centre and bounds returned by `intervalOf(a)` | |
| `finestOf(a)` | The smallest written increment in the amount's own unit | |
| `intervalOf(a)` | Inspect the exact centre and bounds in base units | |
| `dimensionKey(a)` | Group by compatibility: currency and power, UCUM dimension, labels on each side, scale, and `isDelta`. Compare for equality only | |
| `scaleKindOf(a)` | `'ratio'`, `'offset'`, `'scale'` or `'oneUnit'` | |
| `gridOf(group)` | Build one comparison `Grid` for a group; `null` when empty or holding more than one dimension key | none: `null` |
| `keyOf(a, grid)` | The amount's key on the grid; equal keys are the same value on it | |
| `sameValue(a, b, grid?)` | Same dimension key, shape, and equal keys on the grid (`gridOf([a, b])` when omitted). `approx` is never compared | |
| `compareOrder(a, b)` | -1, 0 or 1, exact and with no grid: centre, low end, high end, then shape, basis, level and open ends; `null` across dimension keys | none: `null` |
| `overlaps(a, b)` | The two exact intervals share a point, open ends honoured; `false` across dimension keys | |
| `covers(a, b)` | `a`'s interval contains `b`'s; `false` across dimension keys | |
| `convert(a, unit, extraPlaces?)` | The amount in another unit of its dimension key, each decimal rounded once: in full when it ends, else at the fewest places no coarser than its finest written resolution (or always `extraPlaces` more when given). `null` across dimension keys, for a scale or arbitrary unit, an unread code, or a result outside the written grammar | none: `null` |
| `formatResult(r, finest, extraPlaces?)` | The one rounding of a computed result, as text. With `extraPlaces` (a mean, a trend), always that many places more: `82.50`. `null` outside the written grammar | none: `null` |

See also [Units](./units.md) and [Standards, errors, and limits](./standards-and-limits.md).

[← Back to README](https://github.com/laros-labs/metior#readme)
