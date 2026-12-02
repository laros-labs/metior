import { expect, test } from 'bun:test'
import type { AggregateResult } from '@laros/metior/protocol'

// AggregateResult union shapes: ok { value, count, basis }, empty { count: 0 }, incomplete { reason, count, groups? }
test('AggregateResult<T> is the generic ok, empty and incomplete union', () => {
  const ok: AggregateResult<string> = {
    status: 'ok',
    value: '1',
    count: 1,
    basis: { hasApprox: false, hasRanges: false },
  }
  const empty: AggregateResult<string> = { status: 'empty', count: 0 }
  const incomplete: AggregateResult<number> = {
    status: 'incomplete',
    reason: 'insufficient_points',
    count: 1,
    groups: [{ key: 'k', value: 2, count: 1 }],
  }
  expect([ok.status, empty.status, incomplete.status]).toEqual(['ok', 'empty', 'incomplete'])
})

test('the protocol module is types only: it loads and exports no runtime value', async () => {
  const module = await import('@laros/metior/protocol')
  expect(Object.keys(module)).toEqual([])
})
