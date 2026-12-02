import { isDecimal } from '../decimal/index.ts'

type Readings = { readings: [string] | [string, string] }

/** How one locale writes a number: its group and decimal marks, and the sizes of its last and other groups. */
type NumberForm = { group: string; decimal: string; primary: number; secondary: number }
type Learned = { forms: NumberForm[]; signs: Map<string, '' | '-'> }

const EXPONENT = new Set(['e', 'E'])
const LETTERS = 'abcdefghijklmnopqrstuvwxyz'

/** A mark as compared: compatibility forms folded (a full-width comma is a comma), every space one space, a curly apostrophe `'`. */
const foldMark = (text: string): string =>
  text
    .replace(/\p{Bidi_Control}/gu, '')
    .normalize('NFKC')
    .replace(/\p{Zs}/gu, ' ')
    .replace(/\u2019/gu, "'")

/** Every language tag of two or three letters the host's Intl holds, and each region's likeliest locale ("und-CH" is de-CH). */
function localesToLearn(): string[] {
  const tags: string[] = []
  for (const a of LETTERS)
    for (const b of LETTERS) {
      tags.push(a + b)
      for (const c of LETTERS) tags.push(a + b + c)
    }
  const regions =
    typeof Intl.Locale === 'function'
      ? [...LETTERS].flatMap((a) =>
          [...LETTERS].map((b) =>
            new Intl.Locale(`und-${a}${b}`.toUpperCase()).maximize().toString(),
          ),
        )
      : []
  return [...new Set([...Intl.NumberFormat.supportedLocalesOf(tags), ...regions])]
}

const lengthOf = (run: string): number => [...run].length

/** One locale's form, read from how Intl writes -1234567.891 and +1 there. */
function learnLocale(locale: string, learned: Learned, seen: Set<string>): void {
  const parts = new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).formatToParts(
    -1234567.891,
  )
  const runs = parts.filter((p) => p.type === 'integer').map((p) => lengthOf(p.value))
  const group = foldMark(parts.find((p) => p.type === 'group')?.value ?? '')
  const decimal = foldMark(parts.find((p) => p.type === 'decimal')?.value ?? '')
  const primary = runs.at(-1) ?? 0
  const form = {
    group,
    decimal,
    primary,
    secondary: runs.length > 2 ? (runs.at(-2) ?? primary) : primary,
  }
  const key = JSON.stringify(form)
  if (group && decimal && !seen.has(key)) {
    seen.add(key)
    learned.forms.push(form)
  }
  for (const part of parts)
    if (part.type === 'minusSign') learned.signs.set(foldMark(part.value), '-')
  const plus = new Intl.NumberFormat(locale, { signDisplay: 'always' }).formatToParts(1)
  for (const part of plus) if (part.type === 'plusSign') learned.signs.set(foldMark(part.value), '')
}

let learned: Learned | undefined

/** The forms and signs Intl writes numbers with, in every locale it holds, learned once. */
function learnedForms(): Learned {
  if (learned) return learned
  const found: Learned = { forms: [], signs: new Map() }
  const seen = new Set<string>()
  for (const locale of localesToLearn()) learnLocale(locale, found, seen)
  learned = found
  return found
}

let digits: Map<string, string> | undefined

/**
 * Every decimal digit `Intl` writes, in any numbering system, to its ASCII digit: "٣" and "３" are 3.
 * A system whose digits are not one character each is algorithmic and adds nothing.
 */
function digitMap(): Map<string, string> {
  if (digits) return digits
  digits = new Map()
  for (const system of Intl.supportedValuesOf('numberingSystem')) {
    const format = new Intl.NumberFormat(`en-u-nu-${system}`, { useGrouping: false })
    const written = Array.from({ length: 10 }, (_, d) => format.format(d))
    if (written.some((d) => [...d].length !== 1)) continue
    written.forEach((d, value) => digits?.set(d, String(value)))
  }
  return digits
}

interface Written {
  sign: string
  /** The digit runs between the marks, in ASCII. */
  runs: string[]
  marks: string[]
  exponent?: { sign: string; digits: string }
}

/** The exponent after `e`: an optional sign and ASCII digits, or null. */
function readExponent(chars: readonly string[]): Written['exponent'] | null {
  const [first = '', ...rest] = chars
  const sign = learnedForms().signs.get(first)
  const body = sign === undefined ? chars : rest
  const map = digitMap()
  const ascii = body.map((c) => map.get(c))
  if (ascii.length === 0 || ascii.some((d) => d === undefined)) return null
  return { sign: sign ?? '', digits: ascii.join('') }
}

/** The text split into its sign, digit runs, marks and exponent, one mark (any other character) between each two runs; null else. */
function readWritten(text: string): Written | null {
  const chars = [...text]
  const map = digitMap()
  const sign = learnedForms().signs.get(chars[0] ?? '')
  const written: Written = { sign: sign ?? '', runs: [], marks: [] }
  let run = ''
  for (let at = sign === undefined ? 0 : 1; at < chars.length; at++) {
    const char = chars[at] ?? ''
    const digit = map.get(char)
    if (digit !== undefined) {
      run += digit
      continue
    }
    if (run === '') return null
    written.runs.push(run)
    run = ''
    if (EXPONENT.has(char)) {
      const exponent = readExponent(chars.slice(at + 1))
      return exponent ? { ...written, exponent } : null
    }
    written.marks.push(char)
  }
  if (run === '') return null
  written.runs.push(run)
  return written
}

/** Integer digits grouped as one form writes them: its last group `primary` long, the others `secondary`, the first no longer; null else. */
function readGrouped(
  runs: readonly string[],
  marks: readonly string[],
  form: NumberForm,
): string | null {
  const [first = '', ...rest] = runs
  if (rest.length === 0) return first
  if (marks.some((mark) => mark !== form.group) || !/^[1-9]/.test(first)) return null
  const sizes = [
    first.length <= form.secondary,
    ...rest.map(
      (run, at) => run.length === (at === rest.length - 1 ? form.primary : form.secondary),
    ),
  ]
  return sizes.every(Boolean) ? runs.join('') : null
}

/** The unsigned reading of the digits and marks in one form, its decimal mark last when it has one; null when the form does not write it so. */
function readInForm({ runs, marks }: Written, form: NumberForm): string | null {
  if (marks.at(-1) !== form.decimal) return readGrouped(runs, marks, form)
  const whole = readGrouped(runs.slice(0, -1), marks.slice(0, -1), form)
  return whole === null ? null : `${whole}.${runs.at(-1)}`
}

/** The unsigned readings in every form Intl writes: one, or two when "1,234" can be a group or a decimal, the decimal first. */
function readBody(written: Written): string[] {
  const found = new Set<string>()
  for (const form of learnedForms().forms) {
    const body = readInForm(written, form)
    if (body !== null) found.add(body)
  }
  return [...found].sort((a, b) => Number(b.includes('.')) - Number(a.includes('.')))
}

/** A reading in the written grammar: no leading zeros, no minus on zero, no exponent of zero. */
function toWritten(body: string, { sign, exponent }: Written): string {
  const number = body.replace(/^0+(?=\d)/, '')
  const minus = /[1-9]/.test(number) ? sign : ''
  const power = exponent?.digits.replace(/^0+/, '') ?? ''
  return `${minus}${number}${power ? `e${exponent?.sign}${power}` : ''}`
}

/**
 * The text read as one number written with marks, as decimals: "1,5" is 1.5, "1.234,5" is 1234.5,
 * "1 234 567" is 1234567, and "1,234" reads two ways, the decimal first. Null when the text is not one
 * number, or a reading is not a decimal the package holds.
 */
export function readMarks(text: string): Readings | null {
  // Right-to-left locales put bidirectional format marks around a sign; CLDR's parsing ignores them.
  // Source: https://www.unicode.org/reports/tr35/tr35-numbers.html#Parsing_Numbers
  const written = readWritten(foldMark(text).trim())
  if (!written) return null
  const readings = readBody(written)
    .slice(0, 2)
    .map((body) => toWritten(body, written))
  if (readings.length === 0 || !readings.every((reading) => isDecimal(reading))) return null
  return { readings: readings as Readings['readings'] }
}

/** The whole numbers a written number reads as: "1,234" is 1234, never 1.234. */
export const readWholeNumbers = (text: string): number[] =>
  (readMarks(text)?.readings ?? [])
    .filter((reading) => /^\d+$/.test(reading))
    .map(Number)
    .filter(Number.isSafeInteger)
