import { afterAll, test } from 'bun:test'

/** A grid row that fails: what the standard says, what metior gave, and the standard with its section. */
export type Miss = { expected: string; got: string; source: string }

/** `LAROS_GRIDS=full` runs every row; unset runs the sample; another value fails the run. */
export function gridMode(env: Record<string, string | undefined> = process.env): 'full' | 'sample' {
  const value = env.LAROS_GRIDS
  if (value === undefined || value === '') return 'sample'
  if (value === 'full') return 'full'
  throw new Error(`grids: LAROS_GRIDS is full or unset, not ${value}`)
}

/** The rows a grid runs, in table order (full table or sample subset). */
export function chooseRows<T>(
  name: string,
  rows: readonly T[],
  keyOf: (row: T) => string,
  pinned: readonly string[],
  mode: 'full' | 'sample' = gridMode(),
): T[] {
  if (rows.length === 0) throw new Error(`grids: ${name} has no rows`)
  const index = new Map<string, number>()
  rows.forEach((row, i) => {
    const key = keyOf(row)
    if (index.has(key)) throw new Error(`grids: ${name} has key ${key} twice`)
    index.set(key, i)
  })
  if (pinned.length > 98) throw new Error(`grids: ${name} pins ${pinned.length} rows, at most 98`)
  const pins = new Set<number>()
  for (const key of pinned) {
    const at = index.get(key)
    if (at === undefined) throw new Error(`grids: ${name} pins ${key}, which no row has`)
    pins.add(at)
  }
  const n = rows.length
  if (mode === 'full' || n <= 100) return [...rows]
  const k = 100 - pinned.length
  const chosen = new Set(pins)
  for (let i = 0; i < k; i++) chosen.add(Math.round((i * (n - 1)) / (k - 1)))
  return [...chosen].sort((a, b) => a - b).map((i) => rows[i]!)
}

const missLine = (name: string, key: string, m: Miss): string =>
  `grid ${name}: ${key}: expected ${m.expected}, got ${m.got} (${m.source})`
const summaryLine = (name: string, k: number, n: number): string =>
  `grid ${name}: ${k} of ${n} rows fail`

/** One `test` per chosen row, named `grid <name>: <key>`; a row whose `check` answers a Miss fails its own test. */
export function checkRows<T>(
  name: string,
  rows: readonly T[],
  keyOf: (row: T) => string,
  pinned: readonly string[],
  check: (row: T) => Miss | null,
): void {
  const chosen = chooseRows(name, rows, keyOf, pinned)
  let failed = 0
  for (const row of chosen) {
    const key = keyOf(row)
    test(`grid ${name}: ${key}`, () => {
      let miss: Miss | null
      try {
        miss = check(row)
      } catch (error) {
        failed++
        throw error
      }
      if (!miss) return
      failed++
      const line = missLine(name, key, miss)
      console.log(line)
      throw new Error(line)
    })
  }
  afterAll(() => {
    console.log(summaryLine(name, failed, chosen.length))
  })
}
