import { CALENDAR_DESIGNATORS, parseDuration, type TimeExpression } from '../time/index.ts'
import {
  addRatios,
  cmp,
  mulRatios,
  powerOfTen,
  toDec,
  toRatio,
  type Ratio,
} from '../decimal/index.ts'
import { readUnit, toBase } from '../units/index.ts'
import { readMarks } from './marks.ts'
import { foldName, localesOf } from './names.ts'
import { findAll, findAt, type Found, type Token } from './tokens.ts'
import { readUnitName } from './units.ts'

/** A number written with its marks, as a decimal, and the unit it counts. */
type Pair = { count: string; unit: string }

/** A duration as quantities: each calendar part by its designator, and the exact time as seconds under `S`. */
type Quantity = Map<string, Ratio>

/** A week counts as seven days and a year as twelve months; days and hours stay apart, as a day is not always 24 h. */
const COUNTED_IN: Readonly<Record<string, readonly [string, string]>> = {
  W: ['D', '7'],
  Y: ['M', '12'],
}

function addTo(quantity: Quantity, key: string, amount: Ratio): void {
  const [into, times] = COUNTED_IN[key] ?? [key, '1']
  const added = mulRatios(amount, toDec(times))
  const before = quantity.get(into)
  quantity.set(into, before === undefined ? added : addRatios(before, added))
}

/** Counted units as one duration's quantities, each number exact; null when a unit is no time unit. */
function quantityOfPairs(pairs: readonly Pair[]): Quantity | null {
  const quantity: Quantity = new Map()
  for (const { count, unit } of pairs) {
    const designator = CALENDAR_DESIGNATORS[unit]
    if (designator !== undefined) {
      addTo(quantity, designator, toRatio(toDec(count)))
      continue
    }
    const info = readUnit(unit)
    if (!info || info.dimension !== 's') return null
    addTo(quantity, 'S', toBase(toDec(count), info))
  }
  return quantity
}

/** An ISO 8601 duration's quantities, signed. */
function quantityOfDuration(duration: string): Quantity {
  const d = parseDuration(duration)
  const signed = (n: bigint): Ratio => toRatio(toDec(String(BigInt(d.sign) * n)))
  const quantity: Quantity = new Map()
  addTo(quantity, 'Y', signed(d.years))
  addTo(quantity, 'M', signed(d.months))
  addTo(quantity, 'W', signed(d.weeks))
  addTo(quantity, 'D', signed(d.days))
  addTo(quantity, 'S', mulRatios(signed(d.timeNs), powerOfTen(-9)))
  return quantity
}

/** Whether two durations hold the same quantity in each part, a part left out being zero. */
function sameQuantity(a: Quantity, b: Quantity): boolean {
  const zero = toRatio(toDec('0'))
  const keys = new Set([...a.keys(), ...b.keys()])
  return [...keys].every((k) => cmp(a.get(k) ?? zero, b.get(k) ?? zero) === 0)
}

const OFFSET_AMOUNTS: Partial<
  Record<NonNullable<TimeExpression['offset']>['unit'], readonly [string, number]>
> = {
  second: ['s', 1],
  minute: ['min', 1],
  hour: ['h', 1],
  day: ['d', 1],
  week: ['wk', 1],
  month: ['mo', 1],
  quarter: ['mo', 3],
  season: ['mo', 3],
  quadrimester: ['mo', 4],
  semester: ['mo', 6],
  year: ['a', 1],
  decade: ['a', 10],
  century: ['a', 100],
}

/** Relative readings use the same exact comparison without equating calendar days and elapsed hours. */
export function sameOffset(
  a: NonNullable<TimeExpression['offset']>,
  b: NonNullable<TimeExpression['offset']>,
): boolean {
  const quantity = ({ unit, count }: NonNullable<TimeExpression['offset']>): Quantity | null => {
    const amount = OFFSET_AMOUNTS[unit]
    if (!amount) return null
    return quantityOfPairs([{ count: String(BigInt(count) * BigInt(amount[1])), unit: amount[0] }])
  }
  const left = quantity(a)
  const right = quantity(b)
  return left !== null && right !== null && sameQuantity(left, right)
}

export function sameDuration(pairs: readonly Pair[], duration: string): boolean {
  const found = quantityOfPairs(pairs)
  try {
    return found !== null && sameQuantity(found, quantityOfDuration(duration))
  } catch {
    return false
  }
}

/** Larger calendar units come first; elapsed units compare by the seconds in one. */
const CALENDAR_ORDER = ['D', 'W', 'M', 'Y']
function descending(a: Pair, b: Pair): boolean {
  const left = CALENDAR_ORDER.indexOf(CALENDAR_DESIGNATORS[a.unit] ?? '')
  const right = CALENDAR_ORDER.indexOf(CALENDAR_DESIGNATORS[b.unit] ?? '')
  if (left >= 0 || right >= 0) return left > right
  const first = readUnit(a.unit)
  const second = readUnit(b.unit)
  return first?.kind === 'ratio' && second?.kind === 'ratio' && cmp(first.factor, second.factor) > 0
}

const withoutPunctuation = (text: string): string =>
  text.replace(/[\p{P}\p{Bidi_Control}]/gu, ' ').trim()

/** Between two parts, a list literal in a supplied locale is a connector, as are punctuation and whitespace. */
function connectorOf(
  locales: readonly string[],
): (gap: string, left: string, right: string) => boolean {
  const formats =
    typeof Intl.ListFormat === 'function'
      ? localesOf(locales, Intl.ListFormat).flatMap((locale) =>
          (['long', 'short', 'narrow'] as const).map((style) => ({
            locale,
            format: new Intl.ListFormat(locale, { type: 'conjunction', style }),
          })),
        )
      : []
  return (gap, left, right) => {
    const words = withoutPunctuation(gap)
    if (!words) return true
    return formats.some(({ locale, format }) =>
      format
        .formatToParts([left, right])
        .some(
          (part) =>
            part.type === 'literal' &&
            foldName(withoutPunctuation(part.value), locale) === foldName(words, locale),
        ),
    )
  }
}

function timePairs(
  text: string,
  tokens: readonly Token[],
  locales: readonly string[],
): Found<Pair[]>[] {
  const unitName = (words: string) =>
    readUnitName(words, locales).filter((unit) => readUnit(unit)?.dimension === 's')
  return findAll(text, tokens, (words) => readMarks(words)?.readings ?? []).flatMap((number) => {
    const unit = findAt(text, tokens, number.to, unitName)
    if (!unit) return []
    return [
      {
        from: number.from,
        to: unit.to,
        values: unit.values.flatMap((u) => number.values.map((count) => [{ count, unit: u }])),
      },
    ]
  })
}

/** Consume maximal descending groups, hiding their constituent readings once joined. */
export function findDurations(
  text: string,
  tokens: readonly Token[],
  locales: readonly string[],
): Found<Pair[]>[] {
  const isConnector = connectorOf(locales)
  const found: Found<Pair[]>[] = []
  const written = ({ from, to }: Found<Pair[]>) =>
    text.slice(tokens[from]?.start, tokens[to - 1]?.end)
  for (const pair of timePairs(text, tokens, locales)) {
    const last = found.at(-1)
    const gap = last && text.slice(tokens[last.to - 1]?.end, tokens[pair.from]?.start)
    if (!last || gap === undefined || !isConnector(gap, written(last), written(pair))) {
      found.push(pair)
      continue
    }
    // A standalone marked number offers all readings; compounds take its first numeric reading.
    const readings = (f: Found<Pair[]>) =>
      f.values.filter(
        (parts, i) =>
          parts.length > 1 ||
          f.values.findIndex((other) => other[0]?.unit === parts[0]?.unit) === i,
      )
    const combined = readings(last).flatMap((parts) =>
      readings(pair).flatMap(([part]) => {
        const end = parts.at(-1)
        return end && part && descending(end, part) ? [[...parts, part]] : []
      }),
    )
    if (combined.length > 0)
      found[found.length - 1] = { from: last.from, to: pair.to, values: combined }
    else found.push(pair)
  }
  return found
}
