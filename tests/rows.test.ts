import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chooseRows, gridMode } from './standards/rows.ts'

const ids = (n: number) => Array.from({ length: n }, (_, i) => i)
const choose = (n: number, pinned: number[] = [], mode: 'full' | 'sample' = 'sample') =>
  chooseRows('t', ids(n), String, pinned.map(String), mode)

describe('checkRows chooses sample vs full grid rows', () => {
  test('1,000 rows with 5 and 500 pinned run the worked example’s 100 positions', () => {
    const got = choose(1000, [5, 500])
    expect(got).toHaveLength(100)
    expect(got.slice(0, 6)).toEqual([0, 5, 10, 21, 31, 41])
    const at = got.indexOf(484)
    expect(got.slice(at, at + 5)).toEqual([484, 494, 500, 505, 515])
    expect(got.slice(-3)).toEqual([978, 989, 999])
    expect(got).toEqual([...got].sort((a, b) => a - b))
  })

  test('a table of 100 rows or fewer runs whole, pinned or not', () => {
    expect(choose(100)).toEqual(ids(100))
    expect(choose(7, [3])).toEqual(ids(7))
  })

  test('a grid with no rows fails with grids: <name> has no rows, in sample and full', () => {
    expect(() => chooseRows('g', [], String, [], 'sample')).toThrow('grids: g has no rows')
    expect(() => chooseRows('g', [], String, [], 'full')).toThrow('grids: g has no rows')
  })

  test('101 rows run a sample of at most 100 that holds the first and last row', () => {
    const got = choose(101)
    expect(got.length).toBeLessThanOrEqual(100)
    expect(got[0]).toBe(0)
    expect(got.at(-1)).toBe(100)
  })

  test('a pinned row at a sampled position runs once, and every sample holds at most 100 rows', () => {
    const got = choose(1000, [0, 999, 10])
    expect(got.filter((x) => x === 0)).toHaveLength(1)
    expect(got.filter((x) => x === 10)).toHaveLength(1)
    expect(got.length).toBeLessThanOrEqual(100)
  })

  test('every row in order under full', () => {
    expect(choose(1000, [5], 'full')).toEqual(ids(1000))
  })

  test('the same rows on two runs', () => {
    expect(choose(1000, [5, 500])).toEqual(choose(1000, [5, 500]))
  })

  test('a key two rows share fails with grids: <name> has key <key> twice', () => {
    expect(() => chooseRows('g', ['a', 'b', 'a'], String, [], 'sample')).toThrow(
      'grids: g has key a twice',
    )
  })

  test('a pinned key no row has fails with grids: <name> pins <key>, which no row has', () => {
    expect(() => chooseRows('g', ['a', 'b'], String, ['z'], 'sample')).toThrow(
      'grids: g pins z, which no row has',
    )
  })

  test('more than 98 pinned keys fail with grids: <name> pins <p> rows, at most 98', () => {
    const rows = ids(500).map(String)
    expect(() => chooseRows('g', rows, String, rows.slice(0, 99), 'sample')).toThrow(
      'grids: g pins 99 rows, at most 98',
    )
    expect(chooseRows('g', rows, String, rows.slice(0, 98), 'sample').length).toBeLessThanOrEqual(
      100,
    )
  })

  test('LAROS_GRIDS is full or unset: another value fails with grids: LAROS_GRIDS is full or unset, not <value>', () => {
    expect(gridMode({})).toBe('sample')
    expect(gridMode({ LAROS_GRIDS: 'full' })).toBe('full')
    expect(() => gridMode({ LAROS_GRIDS: 'sample' })).toThrow(
      'grids: LAROS_GRIDS is full or unset, not sample',
    )
    expect(() => gridMode({ LAROS_GRIDS: '1' })).toThrow(
      'grids: LAROS_GRIDS is full or unset, not 1',
    )
  })
})

const runGrid = (body: string, grids: string | undefined) => {
  const dir = mkdtempSync(join(tmpdir(), 'rows-'))
  try {
    const file = join(dir, 'demo.test.ts')
    writeFileSync(
      file,
      `import { checkRows } from ${JSON.stringify(join(import.meta.dir, 'standards', 'rows.ts'))}\n${body}\n`,
    )
    const env: Record<string, string | undefined> = { ...process.env }
    if (grids === undefined) delete env.LAROS_GRIDS
    else env.LAROS_GRIDS = grids
    const run = Bun.spawnSync(['bun', 'test', file], { env })
    return { code: run.exitCode, out: run.stdout.toString() + run.stderr.toString() }
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}
const thousand = `
const rows = Array.from({ length: 1000 }, (_, i) => ({ key: i === 500 ? 'Europe/Madrid 2026-10-25T02:30' : 'r' + i }))
checkRows('iana', rows, (r) => r.key, ['Europe/Madrid 2026-10-25T02:30'], () => null)
`

describe('through bun test the sample is never quietly nothing', () => {
  test('1,000 rows with one pinned key run 99 tests and print 0 of 99', () => {
    const { code, out } = runGrid(thousand, undefined)
    expect(code).toBe(0)
    expect(out).toContain(' 99 pass')
    expect(out).toContain('grid iana: 0 of 99 rows fail')
  })

  test('LAROS_GRIDS=full runs all 1,000 rows', () => {
    const { code, out } = runGrid(thousand, 'full')
    expect(code).toBe(0)
    expect(out).toContain(' 1000 pass')
    expect(out).toContain('grid iana: 0 of 1000 rows fail')
  })
})

describe('checkRows prints a miss, fails only that row, and ends with the count', () => {
  test('a grid with one failing row of three', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rows-'))
    try {
      const file = join(dir, 'demo.test.ts')
      writeFileSync(
        file,
        `import { checkRows } from ${JSON.stringify(join(import.meta.dir, 'standards', 'rows.ts'))}
checkRows('demo', ['a', 'b', 'c'], (r) => r, [], (r) =>
  r === 'b' ? { expected: '2', got: '3', source: 'RFC 5545 § 3.3.10' } : null)
`,
      )
      const run = Bun.spawnSync(['bun', 'test', file], { env: { ...process.env, LAROS_GRIDS: '' } })
      const out = run.stdout.toString() + run.stderr.toString()
      expect(run.exitCode).not.toBe(0)
      expect(out).toContain('grid demo: b: expected 2, got 3 (RFC 5545 § 3.3.10)')
      expect(out).toContain('grid demo: 1 of 3 rows fail')
      expect(out).toContain('(fail) grid demo: b')
      expect(out).toContain(' 2 pass')
      expect(out).toContain(' 1 fail')
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  test('a row whose check throws fails its test and is counted in the summary', () => {
    const { code, out } = runGrid(
      `checkRows('throws', ['a', 'b'], (r) => r, [], (r) => {
  if (r === 'b') throw new Error('boom')
  return null
})`,
      undefined,
    )
    expect(code).not.toBe(0)
    expect(out).toContain('(fail) grid throws: b')
    expect(out).toContain('grid throws: 1 of 2 rows fail')
  })
})
