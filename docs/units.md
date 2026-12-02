# `@laros/metior/units`

## Inspect a UCUM code

`readUnit(code)` looks up a unit or parses a compound code using UCUM's own table, `ucum-essence.xml` (UCUM 2.2), held in the package unchanged. A unit's factor and offset are followed down its definitions to the base units exactly. A prefix goes only on a unit the table marks metric. A special unit (a temperature scale, a logarithmic unit) takes part in no other algebra, as UCUM says. A unit with an arbitrary scale, like `[IU]`, converts to nothing (see [Standards, errors, and limits](./standards-and-limits.md)).

The frozen `UnitInfo` contains the dimension, labels, exact factor and offset, and scale kind. An unrecognized code gives `null`. `unitLabels` reads annotations such as `{tablet}` and `toUnlabelledCode` removes them. `isCurrency(code)` checks currency codes against the host’s `Intl` data.

```ts
import { formatDec, type Ratio } from '@laros/metior/decimal'
import { readUnit } from '@laros/metior/units'

const fraction = (r: Ratio) => `${formatDec(r.n)}/${formatDec(r.d)}`
const knot = readUnit('[kn_i]')!
console.log(knot.dimension, fraction(knot.factor), knot.kind) // m.s-1 1852/3600 ratio
const reaumur = readUnit('[degRe]')!
console.log(reaumur.dimension, fraction(reaumur.factor), fraction(reaumur.offset), reaumur.kind) // K 5/4 218.52/1 offset
console.log(readUnit('p[degF]'), readUnit('Cel/h')) // null null
```

## Convert to and from base units

`toBase(value, unit, isDelta?)` applies the offset and factor and returns a `Ratio`. `fromBase` reverses the conversion. Set `isDelta` for differences such as a rise of five degrees. Only the factor applies to a difference. For application-level conversions between two units, use [`convert`](./amounts.md#convert-units).

| Export | Meaning | Errors |
| --- | --- | --- |
| `UnitInfo` | What a code is: `code`, `dimension` (base-unit exponents such as `m.s-1`; for a unit that never converts, the code without its labels), `labels`, `factor` and `offset` as exact `Ratio`s, and `kind` (`'ratio'`, `'offset'` or `'oneUnit'`). Read-only | |
| `readUnit(code)` | The `UnitInfo` of a UCUM code, cached and frozen; `null` when the code is not read | none: `null` |
| `unitLabels(code)` | The `{…}` labels of a code UCUM's grammar parses, once per unit of the term's exponent, each side in code-point order: `{b}.{a}2/{c}` is `{ over: ['a','a','b'], under: ['c'] }`; `null` when the grammar does not parse it | none: `null` |
| `toUnlabelledCode(code)` | The code without its labels, a lone label becoming 1: `[IU]{Dog}` is `[IU]`; `null` when it does not parse | none: `null` |
| `toBase(value, unit, isDelta?)` | `(value + offset) × factor`, as a `Ratio`. A change of value (`isDelta`) takes the factor alone | |
| `fromBase(base, unit, isDelta?)` | `base ÷ factor − offset`, as a `Ratio` | |
| `isCurrency(code)` | True when `Intl.supportedValuesOf('currency')` lists the code | |

[← Back to README](https://github.com/laros-labs/metior#readme)
