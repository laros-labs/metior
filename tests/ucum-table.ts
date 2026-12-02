import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

/**
 * UCUM's own table, read straight from the vendored `ucum-essence.xml` with a small attribute reader and
 * evaluated by an independent, exact (bigint) evaluator of the table's definitions (UCUM § 11, § 22, § 43),
 * so the grids compare metior with the standard and not with itself.
 */

export const packageRoot = resolve(import.meta.dir, '..')
export const repoRoot = resolve(packageRoot, '../..')
export const essencePath = join(packageRoot, 'ucum-essence.xml')

export type Rat = { n: bigint; d: bigint }
interface TableUnit {
  code: string
  isMetric: boolean
  isSpecial: boolean
  isArbitrary: boolean
  fn?: string
  expr?: string
  value?: string
}
export interface Table {
  prefixes: { code: string; value: string }[]
  baseUnits: string[]
  units: TableUnit[]
}

const decode = (s: string): string =>
  s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')

const attr = (tag: string, name: string): string | undefined => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag)
  return m ? decode(m[1]!) : undefined
}

export function readTable(): Table {
  const xml = readFileSync(essencePath, 'utf8')
  const prefixes = [...xml.matchAll(/<prefix\b([^>]*)>[\s\S]*?<value\b([^>]*)>/g)].map((m) => ({
    code: attr(m[1]!, 'Code')!,
    value: attr(m[2]!, 'value')!,
  }))
  const baseUnits = [...xml.matchAll(/<base-unit\b([^>]*)>/g)].map((m) => attr(m[1]!, 'Code')!)
  const units = [...xml.matchAll(/<unit\b([^>]*)>([\s\S]*?)<\/unit>/g)].map((m) => {
    const head = m[1]!
    const body = m[2]!
    const fn = /<function\b([^>]*)\/?>/.exec(body)
    const val = /<value\b([^>]*)>/.exec(body)
    return {
      code: attr(head, 'Code')!,
      isMetric: attr(head, 'isMetric') === 'yes',
      isSpecial: attr(head, 'isSpecial') === 'yes',
      isArbitrary: attr(head, 'isArbitrary') === 'yes',
      ...(fn ? { fn: attr(fn[1]!, 'name')! } : {}),
      ...(val && !fn ? { expr: attr(val[1]!, 'Unit')!, value: attr(val[1]!, 'value')! } : {}),
    } satisfies TableUnit
  })
  return { prefixes, baseUnits, units }
}

const gcd = (a: bigint, b: bigint): bigint => {
  a = a < 0n ? -a : a
  b = b < 0n ? -b : b
  while (b) [a, b] = [b, a % b]
  return a
}
export const rat = (n: bigint, d = 1n): Rat => {
  const g = gcd(n, d) || 1n
  const s = d < 0n ? -1n : 1n
  return { n: (s * n) / g, d: (s * d) / g }
}
export const mulR = (a: Rat, b: Rat): Rat => rat(a.n * b.n, a.d * b.d)
const divR = (a: Rat, b: Rat): Rat => rat(a.n * b.d, a.d * b.n)
export const powR = (a: Rat, e: number): Rat => {
  let r = rat(1n)
  const base = e < 0 ? rat(a.d, a.n) : a
  for (let i = 0; i < Math.abs(e); i++) r = mulR(r, base)
  return r
}
export const eqR = (a: Rat, b: Rat): boolean => a.n === b.n && a.d === b.d

/** A written decimal (with an optional exponent) as an exact rational. */
export const ratOfText = (text: string): Rat => {
  const m = /^(-?)(\d+)(?:\.(\d+))?(?:e(-?\d+))?$/i.exec(text.trim())
  if (!m) throw new Error(`not a decimal: ${text}`)
  const frac = m[3] ?? ''
  let n = BigInt(m[2]! + frac)
  let d = 10n ** BigInt(frac.length)
  const e = m[4] ? Number(m[4]) : 0
  if (e >= 0) n *= 10n ** BigInt(e)
  else d *= 10n ** BigInt(-e)
  return rat(m[1] ? -n : n, d)
}

/** A dimension as base-unit exponents. */
export type Dim = Map<string, number>
interface Evaluated {
  factor: Rat
  dim: Dim
}

const addDim = (a: Dim, b: Dim, k: number): Dim => {
  const out = new Map(a)
  for (const [u, e] of b) out.set(u, (out.get(u) ?? 0) + e * k)
  for (const [u, e] of out) if (e === 0) out.delete(u)
  return out
}

export const dimensionText = (dim: Dim): string =>
  [...dim.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([u, e]) => (e === 1 ? u : `${u}${e}`))
    .join('.')

export function createEvaluator(table: Table) {
  const atoms = new Map(table.units.map((u) => [u.code, u]))
  const bases = new Set(table.baseUnits)
  const prefixes = new Map(table.prefixes.map((p) => [p.code, ratOfText(p.value)]))
  const cache = new Map<string, Evaluated | null>()
  const codes = [...atoms.keys(), ...bases].sort((a, b) => b.length - a.length)

  function atom(code: string): Evaluated | null {
    if (cache.has(code)) return cache.get(code)!
    cache.set(code, null)
    let out: Evaluated | null = null
    if (bases.has(code)) out = { factor: rat(1n), dim: new Map([[code, 1]]) }
    else {
      const u = atoms.get(code)
      if (u && !u.fn && !u.isArbitrary && u.expr !== undefined) {
        const inner = expression(u.expr)
        if (inner) out = { factor: mulR(ratOfText(u.value!), inner.factor), dim: inner.dim }
      }
    }
    cache.set(code, out)
    return out
  }

  const prefixed = (text: string, at: number): { ev: Evaluated; end: number }[] =>
    [...prefixes].flatMap(([p, pv]) => {
      if (!text.startsWith(p, at)) return []
      return codes.flatMap((code) => {
        if (!text.startsWith(code, at + p.length)) return []
        if (!bases.has(code) && !atoms.get(code)?.isMetric) return []
        const ev = atom(code)
        return ev
          ? [{ ev: { factor: mulR(pv, ev.factor), dim: ev.dim }, end: at + p.length + code.length }]
          : []
      })
    })

  function symbols(text: string, at: number): { ev: Evaluated; end: number }[] {
    const plain = codes.flatMap((code) => {
      if (!text.startsWith(code, at)) return []
      const ev = atom(code)
      return ev ? [{ ev, end: at + code.length }] : []
    })
    return [...plain, ...prefixed(text, at)]
  }

  type Option = { e: Evaluated; end: number; number: boolean }
  function optionsAt(text: string, i: number): Option[] {
    if (text[i] === '(') {
      let depth = 0
      let j = i
      for (; j < text.length; j++) {
        if (text[j] === '(') depth++
        if (text[j] === ')' && --depth === 0) break
      }
      const inner = expression(text.slice(i + 1, j))
      return inner ? [{ e: inner, end: j + 1, number: false }] : []
    }
    const out: Option[] = symbols(text, i).map((s) => ({ e: s.ev, end: s.end, number: false }))
    const m = /^\d+/.exec(text.slice(i))
    if (m)
      out.push({
        e: { factor: rat(BigInt(m[0])), dim: new Map() },
        end: i + m[0].length,
        number: true,
      })
    return out
  }

  const exponentAt = (text: string, o: Option): { exp: number; end: number } => {
    const ex = o.number ? null : /^[+-]?\d+/.exec(text.slice(o.end))
    return ex ? { exp: Number(ex[0]), end: o.end + ex[0].length } : { exp: 1, end: o.end }
  }

  function expression(text: string): Evaluated | null {
    const walk = (i: number, sign: number, factor: Rat, dim: Dim): Evaluated | null => {
      for (const o of optionsAt(text, i)) {
        const { exp, end } = exponentAt(text, o)
        const f = mulR(factor, powR(o.e.factor, sign * exp))
        const d = addDim(dim, o.e.dim, sign * exp)
        if (end >= text.length) return { factor: f, dim: d }
        const op = text[end]
        if (op !== '.' && op !== '/') continue
        const r = walk(end + 1, op === '.' ? 1 : -1, f, d)
        if (r) return r
      }
      return null
    }
    return text.startsWith('/') ? walk(1, -1, rat(1n), new Map()) : walk(0, 1, rat(1n), new Map())
  }

  return { atom, expression }
}

export type UcumCase = { id: string; attrs: Record<string, string> }
export const readFunctionalCases = (section: string): UcumCase[] => {
  const xml = readFileSync(join(packageRoot, 'tests', 'ucum-functional-tests.xml'), 'utf8')
  const body = new RegExp(`<${section}>([\\s\\S]*?)</${section}>`).exec(xml)![1]!
  const noComments = body.replace(/<!--[\s\S]*?-->/g, '')
  return [...noComments.matchAll(/<case\b([^>]*?)\/?>/g)].map((m) => {
    const attrs: Record<string, string> = {}
    for (const a of m[1]!.matchAll(/([\w-]+)="([^"]*)"/g)) attrs[a[1]!] = decode(a[2]!)
    return { id: attrs.id!, attrs }
  })
}
