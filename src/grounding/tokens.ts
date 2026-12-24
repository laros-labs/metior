import { readWholeNumbers } from './marks.ts'

/** A word or a run of digits in the text, by its offsets. */
export type Token = { start: number; end: number }
/** What a reader found in the text: the tokens `from` to `to` (exclusive) and each reading of them. */
export type Found<T> = { from: number; to: number; values: T[] }

/** Words, digit runs apart from the letters they touch ("7am" is 7 and "am"), and marks. */
const PIECES = /\p{Nd}+|[^\p{Nd}]+/gu
const FALLBACK = /\p{Nd}+|[\p{L}\p{M}]+|[^\s\p{L}\p{M}\p{Nd}]/gu
/** The longest run of tokens one name is looked up in. */
const WINDOW = 5

function segmenterOf(locales: readonly string[]): Intl.Segmenter | null {
  if (typeof Intl.Segmenter !== 'function') return null
  const held = locales.flatMap((locale) => {
    try {
      return Intl.Segmenter.supportedLocalesOf(locale)
    } catch {
      return []
    }
  })
  return new Intl.Segmenter(held.length > 0 ? held : 'und', { granularity: 'word' })
}

/** The text's tokens: Intl.Segmenter's words, each digit run its own; Unicode letter and digit runs where there is no segmenter. */
export function tokensOf(text: string, locales: readonly string[]): Token[] {
  const segmenter = segmenterOf(locales)
  if (!segmenter)
    return [...text.matchAll(FALLBACK)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  const tokens: Token[] = []
  for (const { segment, index } of segmenter.segment(text)) {
    if (/^\s*$/u.test(segment)) continue
    for (const piece of segment.matchAll(PIECES))
      tokens.push({ start: index + piece.index, end: index + piece.index + piece[0].length })
  }
  return tokens
}

/** The longest match starting at a particular token. */
export function findAt<T>(
  text: string,
  tokens: readonly Token[],
  from: number,
  read: (words: string) => readonly T[],
  window = WINDOW,
): Found<T> | undefined {
  for (let size = Math.min(window, tokens.length - from); size > 0; size--) {
    const to = from + size
    const words = text.slice(tokens[from]?.start, tokens[to - 1]?.end)
    const values = read(words)
    if (values.length > 0) return { from, to, values: [...values] }
  }
  return undefined
}

/** Every name a reader finds, scanning left to right and trying the longest run of tokens first at each one. */
export function findAll<T>(
  text: string,
  tokens: readonly Token[],
  read: (words: string) => readonly T[],
  window = WINDOW,
): Found<T>[] {
  const found: Found<T>[] = []
  let at = 0
  while (at < tokens.length) {
    const hit = findAt(text, tokens, at, read, window)
    if (hit) found.push(hit)
    at = hit?.to ?? at + 1
  }
  return found
}

/** The whole numbers each digit run reads as, in any script. */
export function findNumbers(text: string, tokens: readonly Token[]): Found<number>[] {
  return tokens.flatMap((token, at) => {
    const run = text.slice(token.start, token.end)
    if (!/^\p{Nd}+$/u.test(run)) return []
    const values = readWholeNumbers(run)
    return values.length > 0 ? [{ from: at, to: at + 1, values }] : []
  })
}
