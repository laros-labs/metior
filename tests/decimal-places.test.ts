import { describe, expect, test } from 'bun:test'
import { placesOf } from '@laros/metior/decimal'

// placesOf(text): count decimal places shown by a written decimal: "82.40" is 2, "6.022e23" is 0, "1.5e-6" is 7.
describe('placesOf: the decimal places a written decimal shows', () => {
  test.each([
    ['82.40', 2],
    ['6.022e23', 0],
    ['1.5e-6', 7],
  ])('the spec example %s shows %d places', (text, places) => {
    expect(placesOf(text)).toBe(places)
  })

  test.each([
    ['1', 0],
    ['1.50', 2],
    ['-2.5', 1],
    ['0', 0],
    ['0.000', 3],
    ['32.5', 1],
  ])('%s shows %d places as written, trailing zeros and sign aside', (text, places) => {
    expect(placesOf(text)).toBe(places)
  })
})
