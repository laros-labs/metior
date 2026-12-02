import { describe, expect, test } from 'bun:test'
import { formatDec, pow, powerOfTen, toDec } from '@laros/metior/decimal'

const code = (run: () => unknown): string => {
  try {
    run()
  } catch (error) {
    if (error instanceof RangeError) return error.message
    throw error
  }
  return 'no throw'
}

describe('powerOfTen and pow', () => {
  test('powerOfTen(-3) is 0.001, and a positive and a zero exponent are exact', () => {
    expect(formatDec(powerOfTen(-3))).toBe('0.001')
    expect(formatDec(powerOfTen(0))).toBe('1')
    expect(formatDec(powerOfTen(3))).toBe('1000')
  })

  test('pow is d to a whole power from 0, exact', () => {
    expect(formatDec(pow(toDec('2'), 10))).toBe('1024')
    expect(formatDec(pow(toDec('1.5'), 2))).toBe('2.25')
    expect(formatDec(pow(toDec('7'), 0))).toBe('1')
  })

  test('pow below 0 throws invalid_exponent', () => {
    expect(code(() => pow(toDec('2'), -1))).toBe('invalid_exponent')
  })

  test('a non-whole exponent throws invalid_exponent, in pow and in powerOfTen', () => {
    expect(code(() => pow(toDec('2'), 0.5))).toBe('invalid_exponent')
    expect(code(() => powerOfTen(1.5))).toBe('invalid_exponent')
    expect(code(() => powerOfTen(Number.NaN))).toBe('invalid_exponent')
  })
})
