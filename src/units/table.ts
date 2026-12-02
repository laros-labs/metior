import { toDec, type Dec } from '../decimal/index.ts'
import { UCUM_ESSENCE } from './ucum-essence.generated.ts'

/** An element of UCUM's table, `ucum-essence.xml`, as the data module holds it: every attribute and child, in order. */
export interface UcumElement {
  readonly name: string
  readonly attributes: Readonly<Record<string, string>>
  readonly children: readonly (UcumElement | string)[]
}

/** A unit atom's definition, as the table writes it. */
type Definition =
  /** A base unit, its own dimension. */
  | { kind: 'base' }
  | {
      kind: 'unit'
      isMetric: boolean
      isSpecial: boolean
      isArbitrary: boolean
      /** `value` times the term `unit` is one of this unit; for a special unit, the function's own. */
      value: string
      unit: string
      /** A special unit's function name (`Cel`, `lg`), none for a proper unit. */
      fn?: string
    }

const elementsOf = (parent: UcumElement, name: string): UcumElement[] =>
  parent.children.filter((c): c is UcumElement => typeof c !== 'string' && c.name === name)

const yes = (element: UcumElement, attribute: string): boolean =>
  element.attributes[attribute] === 'yes'

/** A unit element's definition: its `<value>`, or, for a special unit, the `<function>` inside it. */
function toDefinition(unit: UcumElement): Definition | null {
  const [value] = elementsOf(unit, 'value')
  if (!value) return null
  const [fn] = elementsOf(value, 'function')
  const source = fn ?? value
  const amount = source.attributes.value
  const term = source.attributes.Unit
  if (amount === undefined || term === undefined) return null
  return {
    kind: 'unit',
    isMetric: yes(unit, 'isMetric'),
    isSpecial: yes(unit, 'isSpecial'),
    isArbitrary: yes(unit, 'isArbitrary'),
    value: amount,
    unit: term,
    ...(fn?.attributes.name !== undefined && { fn: fn.attributes.name }),
  }
}

interface Table {
  /** Each prefix's exact power of ten, by its code. */
  prefixes: ReadonlyMap<string, Dec>
  /** Each unit atom, a base unit included, by its code. */
  atoms: ReadonlyMap<string, Definition>
}

function readTable(): Table {
  const prefixes = new Map<string, Dec>()
  const atoms = new Map<string, Definition>()
  for (const prefix of elementsOf(UCUM_ESSENCE, 'prefix')) {
    const [value] = elementsOf(prefix, 'value')
    const code = prefix.attributes.Code
    if (code !== undefined && value?.attributes.value !== undefined)
      prefixes.set(code, toDec(value.attributes.value))
  }
  for (const base of elementsOf(UCUM_ESSENCE, 'base-unit')) {
    if (base.attributes.Code !== undefined) atoms.set(base.attributes.Code, { kind: 'base' })
  }
  for (const unit of elementsOf(UCUM_ESSENCE, 'unit')) {
    const definition = toDefinition(unit)
    if (unit.attributes.Code !== undefined && definition)
      atoms.set(unit.attributes.Code, definition)
  }
  return { prefixes, atoms }
}

let table: Table | undefined

/** The table, read once, on the first unit asked for. */
export const tableOf = (): Table => (table ??= readTable())

/**
 * A unit symbol as the table reads it: an atom whole, else a prefix on a metric atom ("Only metric
 * unit atoms may be combined with a prefix", UCUM § 11 ■1; every base unit is metric, § 11 ■3).
 */
export function findSymbol(symbol: string): { prefix?: Dec; code: string } | null {
  const { atoms, prefixes } = tableOf()
  if (atoms.has(symbol)) return { code: symbol }
  for (const [prefix, value] of prefixes) {
    if (!symbol.startsWith(prefix)) continue
    const code = symbol.slice(prefix.length)
    const atom = atoms.get(code)
    if (atom && (atom.kind === 'base' || atom.isMetric)) return { prefix: value, code }
  }
  return null
}
