import { isDecimal } from '../decimal/index.ts'

/** A unit symbol of a code, such as `kcal` or `[lb_av]`, with its exponent, negative under the `/`. */
interface UnitTerm {
  symbol: string
  exponent: number
}

/** A `{…}` label of a code, in its normal form, with its term's exponent, negative under the `/`. */
interface LabelTerm {
  label: string
  exponent: number
  /** Written as `{a}2`, which the UCUM package does not read. */
  ownExponent: boolean
}

/** A code read by UCUM's grammar: its unit symbols, whole-number factors and labels. */
export interface ParsedCode {
  units: UnitTerm[]
  factors: { value: string; exponent: 1 | -1 }[]
  labels: LabelTerm[]
}

/** The characters that end a unit symbol or a factor. */
const ENDS = new Set(['.', '/', '(', ')', '{', '}'])
/** An exponent of more than two digits is refused, so a code's labels stay as many as its length allows. */
const EXPONENT = /^[+-]?\d{1,2}$/
const SYMBOL_AND_EXPONENT = /^(.*?[^\d+-])([+-]?\d+)?$/
const PRINTABLE = /^[\x21-\x7e]*$/

// Source: https://ucum.org/ucum#section-Syntax-Rules (an annotation is ASCII 33 to 126 except the braces)
/** A label's normal form: NFC, lower-cased, each character outside ASCII 33 to 126 and each `{`, `}` and `%` as its UTF-8 bytes in upper-case hex. */
function toNormalLabel(text: string): string {
  let decoded = text
  try {
    decoded = decodeURIComponent(text)
  } catch {
    // A `%` that starts no escape is a character of the label, encoded below.
  }
  const lower = decoded.normalize('NFC').toLowerCase()
  let out = ''
  for (const char of lower) {
    const code = char.codePointAt(0) ?? 0
    const plain = code >= 0x21 && code <= 0x7e && char !== '{' && char !== '}' && char !== '%'
    out += plain ? char : encodeBytes(char)
  }
  return out
}

// A code is ASCII and a decoded escape is valid UTF-8, so no lone surrogate reaches it.
const encodeBytes = (char: string): string =>
  char === '{' || char === '}' || char === '%'
    ? `%${char.charCodeAt(0).toString(16).toUpperCase()}`
    : encodeURIComponent(char)

/** Where a scan stands: the text, the position and the sign of each open parenthesis. */
interface Scan {
  code: string
  pos: number
  groups: number[]
  out: ParsedCode
}

/** Written exponents, read in place so a long code is scanned once. */
const WRITTEN_EXPONENT = /[+-]?\d+/y

/** The exponent written at the scan's position, 1 when none is; null when it is too long. */
function readExponent(scan: Scan): number | null {
  WRITTEN_EXPONENT.lastIndex = scan.pos
  const match = WRITTEN_EXPONENT.exec(scan.code)
  if (!match) return 1
  if (!EXPONENT.test(match[0])) return null
  scan.pos += match[0].length
  return Number(match[0])
}

/** The text of the `{…}` label at the scan's position, which is not read as a label when it holds a `{`. */
function readLabelText(scan: Scan): string | null {
  const close = scan.code.indexOf('}', scan.pos + 1)
  if (close < 0) return null
  const text = scan.code.slice(scan.pos + 1, close)
  if (text.includes('{')) return null
  scan.pos = close + 1
  return text
}

/** The label a unit symbol or factor carries, if it carries one, with the term's exponent. */
function readAttachedLabel(scan: Scan, exponent: number): boolean {
  if (scan.code[scan.pos] !== '{') return true
  const text = readLabelText(scan)
  if (text === null) return false
  scan.out.labels.push({ label: toNormalLabel(text), exponent, ownExponent: false })
  return true
}

/** The text of a unit symbol or factor at the scan's position, a `[…]` read whole. */
function readSymbolText(scan: Scan): string | null {
  const start = scan.pos
  while (scan.pos < scan.code.length && !ENDS.has(scan.code[scan.pos] ?? '')) {
    if (scan.code[scan.pos] === '[') {
      const close = scan.code.indexOf(']', scan.pos)
      if (close < 0) return null
      scan.pos = close + 1
    } else scan.pos++
  }
  return scan.pos > start ? scan.code.slice(start, scan.pos) : null
}

/** A label standing as its own component, with the exponent written after it, if any. */
function readLabel(scan: Scan, sign: number): boolean {
  const text = readLabelText(scan)
  if (text === null) return false
  const before = scan.pos
  const exponent = readExponent(scan)
  if (exponent === null) return false
  const ownExponent = scan.pos > before
  scan.out.labels.push({ label: toNormalLabel(text), exponent: sign * exponent, ownExponent })
  return true
}

/** One component: a label, a unit symbol with its exponent and label, or a whole-number factor. */
function readComponent(scan: Scan, sign: number): boolean {
  if (scan.code[scan.pos] === '{') return readLabel(scan, sign)
  const text = readSymbolText(scan)
  if (text === null) return false
  if (/^\d+$/.test(text)) {
    const value = text.replace(/^0+(?=\d)/, '')
    if (!isDecimal(value)) return false
    scan.out.factors.push({ value, exponent: sign < 0 ? -1 : 1 })
    return readAttachedLabel(scan, sign)
  }
  const parts = SYMBOL_AND_EXPONENT.exec(text)
  const [, symbol = '', exponentText] = parts ?? []
  if (!parts || (exponentText !== undefined && !EXPONENT.test(exponentText))) return false
  const exponent = sign * (exponentText === undefined ? 1 : Number(exponentText))
  scan.out.units.push({ symbol, exponent })
  return readAttachedLabel(scan, exponent)
}

const groupSign = (scan: Scan): number => scan.groups.at(-1) ?? 1

// Source: https://ucum.org/ucum#section-Syntax-Rules (main-term, term, component)
/**
 * A code read by UCUM's grammar, scanned without recursion so a deep nest of parentheses costs no
 * stack; a label may carry its own exponent (`{a}2`). Null when the code is not that grammar.
 */
export function parseCode(code: string): ParsedCode | null {
  if (code.length === 0 || !PRINTABLE.test(code)) return null
  const scan: Scan = { code, pos: 0, groups: [], out: { units: [], factors: [], labels: [] } }
  let operator = 1
  if (code.startsWith('/')) {
    operator = -1
    scan.pos = 1
  }
  for (;;) {
    while (code[scan.pos] === '(') {
      scan.groups.push(groupSign(scan) * operator)
      operator = 1
      scan.pos++
    }
    if (!readComponent(scan, groupSign(scan) * operator)) return null
    while (code[scan.pos] === ')') {
      if (scan.groups.pop() === undefined) return null
      scan.pos++
    }
    if (scan.pos === code.length) return scan.groups.length === 0 ? scan.out : null
    const next = code[scan.pos]
    if (next !== '.' && next !== '/') return null
    operator = next === '/' ? -1 : 1
    scan.pos++
    if (scan.pos === code.length) return null
  }
}
