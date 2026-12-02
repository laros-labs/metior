import { describe, expect, test } from 'bun:test'
import {
  abs,
  add,
  cmp,
  formatDec,
  isDecimal,
  mul,
  neg,
  ratio,
  resolution,
  round,
  sub,
  toDec,
  toWhole,
} from '@laros/metior/decimal'

const fmt = (d: ReturnType<typeof toDec>, places?: number) => formatDec(d, places)
const big = (text: string) => toDec(text)

describe('isDecimal: the written grammar -?(0|[1-9]\\d*)(\\.\\d+)?(e-?[1-9]\\d*)?', () => {
  test.each([
    '0',
    '1',
    '-1',
    '0.5',
    '-0.5',
    '82.0',
    '100',
    '1.50',
    '1e5',
    '1e-5',
    '6.022e23',
    '1.5e-6',
    '-2.5e10',
    '10',
  ])('accepts %s', (text) => expect(isDecimal(text)).toBe(true))

  test.each([
    '',
    ' 1',
    '1 ',
    '+1',
    '1.',
    '.5',
    '01',
    '00',
    '-',
    '1e',
    '1e+5',
    '1E5',
    '1e05',
    '1e0',
    '1e-0',
    '1e5.5',
    '1.5.5',
    '1,5',
    '1_000',
    '0x10',
    'NaN',
    'Infinity',
    '-Infinity',
    'abc',
    '__proto__',
    '1\n',
  ])('refuses %j', (text) => expect(isDecimal(text)).toBe(false))

  test('refuses -0, which the grammar never writes', () => {
    expect(isDecimal('-0')).toBe(false)
    expect(isDecimal('-0.0')).toBe(false)
    expect(isDecimal('0')).toBe(true)
  })

  test('refuses what is not text', () => {
    for (const value of [null, undefined, 1, 0, {}, [], ['1'], true, 10n, Symbol('x')]) {
      expect(isDecimal(value)).toBe(false)
    }
  })

  test('holds at most 100 significant digits', () => {
    expect(isDecimal('1'.repeat(100))).toBe(true)
    expect(isDecimal('1'.repeat(101))).toBe(false)
    expect(isDecimal(`1.${'1'.repeat(99)}`)).toBe(true)
    expect(isDecimal(`1.${'1'.repeat(100)}`)).toBe(false)
    expect(isDecimal(`-${'9'.repeat(100)}`)).toBe(true)
    expect(isDecimal(`-${'9'.repeat(101)}`)).toBe(false)
  })

  test('leading zeros after the point are not significant digits', () => {
    expect(isDecimal(`0.${'0'.repeat(300)}1`)).toBe(true)
    expect(isDecimal(`0.${'0'.repeat(100)}${'1'.repeat(100)}`)).toBe(true)
    expect(isDecimal(`0.${'0'.repeat(100)}${'1'.repeat(101)}`)).toBe(false)
  })

  test('takes an exponent from -400 to 400', () => {
    expect(isDecimal('1e400')).toBe(true)
    expect(isDecimal('1e401')).toBe(false)
    expect(isDecimal('1e-400')).toBe(true)
    expect(isDecimal('1e-401')).toBe(false)
    expect(isDecimal('1e99999999')).toBe(false)
  })

  test('the exponent also limits where the first significant digit falls', () => {
    expect(isDecimal('1000e398')).toBe(false)
    expect(isDecimal('1000e397')).toBe(true)
    expect(isDecimal('0.001e402')).toBe(false)
    expect(isDecimal('0.001e400')).toBe(true)
    expect(isDecimal('1e400')).toBe(true)
    expect(isDecimal('1e-99999999')).toBe(false)
  })

  test('refuses a 100,000-digit decimal, fast', () => {
    const text = '7'.repeat(100_000)
    const started = performance.now()
    expect(isDecimal(text)).toBe(false)
    expect(() => toDec(text)).toThrow(RangeError)
    expect(isDecimal(`0.${text}`)).toBe(false)
    expect(isDecimal(`1e${text}`)).toBe(false)
    expect(isDecimal(`${'0'.repeat(100_000)}1`)).toBe(false)
    expect(performance.now() - started).toBeLessThan(250)
  })
})

describe('RangeError messages are codes', () => {
  const message = (run: () => unknown) => {
    try {
      run()
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError)
      return (error as RangeError).message
    }
    throw new Error('did not throw')
  }

  test('toDec and resolution say invalid_decimal', () => {
    expect(message(() => toDec('abc'))).toBe('invalid_decimal')
    expect(message(() => toDec('1000e398'))).toBe('invalid_decimal')
    expect(message(() => resolution('__proto__'))).toBe('invalid_decimal')
  })

  test('a zero denominator says zero_denominator', () => {
    expect(message(() => ratio(toDec('1'), toDec('0')))).toBe('zero_denominator')
    const hand = { n: toDec('1'), d: toDec('0') }
    expect(message(() => cmp(hand, toDec('1')))).toBe('zero_denominator')
    expect(message(() => round(hand, 1, 'up'))).toBe('zero_denominator')
    expect(message(() => toWhole(hand))).toBe('zero_denominator')
  })

  test('places that are not whole numbers say invalid_places', () => {
    expect(message(() => round(toDec('1.5'), 0.5, 'up'))).toBe('invalid_places')
    expect(message(() => round(toDec('1.5'), Number.NaN, 'halfAway'))).toBe('invalid_places')
    expect(message(() => round(toDec('1.5'), Infinity, 'halfAway'))).toBe('invalid_places')
    expect(message(() => formatDec(toDec('1.5'), -1))).toBe('invalid_places')
  })
})

describe('toDec', () => {
  test('a decimal that does not parse is a RangeError whose message never holds the input', () => {
    for (const text of ['abc', '__proto__', 'secret-value-123', '1'.repeat(101), '1e401', '-0']) {
      let caught: unknown
      try {
        toDec(text)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(RangeError)
      expect((caught as RangeError).message).not.toContain(text)
    }
  })

  test('the message of a 100,000-digit refusal is short', () => {
    const text = '9'.repeat(100_000)
    try {
      toDec(text)
      throw new Error('did not throw')
    } catch (error) {
      expect(error).toBeInstanceOf(RangeError)
      expect((error as RangeError).message.length).toBeLessThan(200)
    }
  })

  test('reads what isDecimal accepts, exactly', () => {
    expect(fmt(toDec('0.1'))).toBe('0.1')
    expect(cmp(add(toDec('0.1'), toDec('0.2')), toDec('0.3'))).toBe(0)
    expect(cmp(toDec('6.022e23'), toDec('602200000000000000000000'))).toBe(0)
    expect(cmp(toDec('1.50'), toDec('1.5'))).toBe(0)
  })
})

describe('formatDec: a computed result in the written grammar', () => {
  test('with places, exactly that many', () => {
    expect(fmt(toDec('82.5'), 2)).toBe('82.50')
    expect(fmt(toDec('82'), 1)).toBe('82.0')
    expect(fmt(toDec('0'), 3)).toBe('0.000')
    expect(fmt(toDec('-1.5'), 2)).toBe('-1.50')
  })

  // Without places: plain whenever within the non-exponential grammar (at most 100 significant digits, as `isDecimal` counts them), else with `e`, so 6.02214076e21 formats as 6022140760000000000000 and 2e387 stays 2e387
  test('without places, plain whenever the plain text is in the written grammar, else with e', () => {
    expect(fmt(toDec('1e20'))).toBe('100000000000000000000')
    expect(fmt(toDec('1e21'))).toBe('1000000000000000000000')
    expect(fmt(toDec('6.02214076e21'))).toBe('6022140760000000000000')
    expect(fmt(toDec('1e-20'))).toBe('0.00000000000000000001')
    expect(fmt(toDec('1e-21'))).toBe('0.000000000000000000001')
    expect(fmt(toDec('1.5'))).toBe('1.5')
    expect(fmt(toDec('2e387'))).toBe('2e387')
  })

  test('the boundary: 1e99 is plain (100 digits), 1e100 is written with e', () => {
    expect(fmt(toDec('1e99'))).toBe(`1${'0'.repeat(99)}`)
    expect(fmt(toDec('1e100'))).toBe('1e100')
  })

  test('what it writes is in the grammar, and a zero is never -0', () => {
    expect(fmt(neg(toDec('0')))).toBe('0')
    expect(fmt(mul(toDec('-1'), toDec('0')))).toBe('0')
    expect(fmt(sub(toDec('1.5'), toDec('1.5')))).toBe('0')
    expect(isDecimal(fmt(mul(toDec('1e400'), toDec('1e-400'))))).toBe(true)
    expect(isDecimal(fmt(add(toDec('0.1'), toDec('0.2'))))).toBe(true)
  })
})

describe('exact arithmetic', () => {
  test('1e999 + 1 stays exact', () => {
    const e999 = mul(mul(toDec('1e400'), toDec('1e400')), toDec('1e199'))
    const sum = add(e999, toDec('1'))
    expect(cmp(sum, e999)).toBe(1)
    expect(cmp(sub(sum, e999), toDec('1'))).toBe(0)
    expect(fmt(sub(sum, e999))).toBe('1')
  })

  test('add, sub, mul, neg and abs', () => {
    expect(fmt(add(toDec('0.1'), toDec('0.2')))).toBe('0.3')
    expect(fmt(sub(toDec('0.3'), toDec('0.1')))).toBe('0.2')
    expect(fmt(mul(toDec('1.5'), toDec('-4')))).toBe('-6')
    expect(fmt(neg(toDec('2.5')))).toBe('-2.5')
    expect(fmt(neg(toDec('-2.5')))).toBe('2.5')
    expect(fmt(abs(toDec('-2.5')))).toBe('2.5')
    expect(fmt(abs(toDec('2.5')))).toBe('2.5')
    expect(fmt(mul(toDec('1e-400'), toDec('1e-400')))).toBe('1e-800')
  })

  test('a product of two 100-digit decimals is exact', () => {
    const a = toDec('9'.repeat(100))
    expect(toWhole(mul(a, a))).toBe((10n ** 100n - 1n) ** 2n)
  })
})

describe('a result that would be minus zero is plain zero with its places kept', () => {
  test('neg, sub and mul', () => {
    expect(fmt(neg(toDec('0')))).toBe('0')
    expect(fmt(neg(toDec('0')), 2)).toBe('0.00')
    expect(fmt(sub(toDec('1.0'), toDec('1.0')), 1)).toBe('0.0')
    expect(fmt(sub(toDec('1.0'), toDec('1.0')))).toBe('0')
    expect(fmt(sub(toDec('-2.5'), toDec('-2.5')), 2)).toBe('0.00')
    expect(fmt(mul(toDec('-0.5'), toDec('0')), 1)).toBe('0.0')
    expect(fmt(mul(toDec('0'), toDec('-7')), 0)).toBe('0')
    expect(fmt(mul(toDec('-1e-400'), toDec('1e-400')))).not.toContain('-0')
    expect(fmt(abs(neg(toDec('0'))))).toBe('0')
  })

  test('formatDec of every such result writes no minus sign, in both forms', () => {
    const zeros = [
      neg(toDec('0')),
      sub(toDec('1.0'), toDec('1.0')),
      mul(toDec('-0.5'), toDec('0')),
      round(toDec('-0.04'), 1, 'halfAway'),
      round(toDec('-4'), -1, 'halfAway'),
    ]
    for (const zero of zeros) {
      expect(fmt(zero)).not.toMatch(/^-/)
      expect(fmt(zero, 3)).toBe('0.000')
      expect(cmp(zero, toDec('0'))).toBe(0)
    }
  })

  test('toWhole of a small negative is 0n, never a negative zero', () => {
    expect(toWhole(ratio(toDec('-1'), toDec('3')))).toBe(0n)
    expect(toWhole(ratio(toDec('-1'), toDec('1000')))).toBe(0n)
    expect(Object.is(Number(toWhole(toDec('-0.04'))), 0)).toBe(true)
  })

  test('isDecimal refuses -0 in every shape', () => {
    for (const text of ['-0', '-0.0', '-0.00', '-0e5', '-0.0e5', '-0e-5'])
      expect(isDecimal(text)).toBe(false)
  })
})

describe('cmp', () => {
  test('orders decimals', () => {
    expect(cmp(toDec('1'), toDec('2'))).toBe(-1)
    expect(cmp(toDec('2'), toDec('1'))).toBe(1)
    expect(cmp(toDec('-1'), toDec('1'))).toBe(-1)
    expect(cmp(toDec('1e-400'), toDec('0'))).toBe(1)
    expect(cmp(toDec('-1e-400'), toDec('0'))).toBe(-1)
  })

  test('compares a ratio exactly, never through rounding', () => {
    expect(cmp(ratio(toDec('1'), toDec('3')), toDec('0.3333333333333333333333333333333333'))).toBe(
      1,
    )
    expect(cmp(ratio(toDec('2'), toDec('4')), ratio(toDec('1'), toDec('2')))).toBe(0)
    expect(cmp(ratio(toDec('1'), toDec('3')), ratio(toDec('2'), toDec('6')))).toBe(0)
    expect(cmp(toDec('0.5'), ratio(toDec('1'), toDec('2')))).toBe(0)
    expect(cmp(ratio(toDec('1'), toDec('3')), ratio(toDec('1'), toDec('2')))).toBe(-1)
    expect(cmp(ratio(toDec('-1'), toDec('3')), ratio(toDec('1'), toDec('3')))).toBe(-1)
  })
})

describe('ratio', () => {
  test('a zero denominator is a RangeError', () => {
    expect(() => ratio(toDec('1'), toDec('0'))).toThrow(RangeError)
    expect(() => ratio(toDec('0'), toDec('0'))).toThrow(RangeError)
    expect(() => ratio(toDec('-5'), toDec('0'))).toThrow(RangeError)
    expect(() => ratio(toDec('1'), sub(toDec('0.5'), toDec('0.5')))).toThrow(RangeError)
  })

  test('keeps n and d, the quotient unrounded', () => {
    const r = ratio(toDec('5'), toDec('9'))
    expect(fmt(r.n)).toBe('5')
    expect(fmt(r.d)).toBe('9')
  })
})

describe('round: at places decimal places, negative for tens', () => {
  const at = (text: string, places: number, mode: 'halfAway' | 'up') =>
    fmt(round(toDec(text), places, mode))

  test('halfAway rounds a half away from zero', () => {
    expect(at('2.5', 0, 'halfAway')).toBe('3')
    expect(at('-2.5', 0, 'halfAway')).toBe('-3')
    expect(at('2.4', 0, 'halfAway')).toBe('2')
    expect(at('-2.4', 0, 'halfAway')).toBe('-2')
    expect(at('1.25', 1, 'halfAway')).toBe('1.3')
    expect(at('-1.25', 1, 'halfAway')).toBe('-1.3')
    expect(at('1.2499', 1, 'halfAway')).toBe('1.2')
    expect(at('0.5', 0, 'halfAway')).toBe('1')
    expect(at('-0.5', 0, 'halfAway')).toBe('-1')
  })

  test('up rounds away from zero whenever anything is left over', () => {
    expect(at('2.1', 0, 'up')).toBe('3')
    expect(at('-2.1', 0, 'up')).toBe('-3')
    expect(at('2.0', 0, 'up')).toBe('2')
    expect(at('-2', 0, 'up')).toBe('-2')
    expect(at('1.2001', 1, 'up')).toBe('1.3')
    expect(at('-1.2001', 1, 'up')).toBe('-1.3')
    expect(at('1.2', 1, 'up')).toBe('1.2')
    expect(at('0.0001', 0, 'up')).toBe('1')
    expect(at('-0.0001', 0, 'up')).toBe('-1')
  })

  test('negative places round to tens, hundreds and so on', () => {
    expect(at('15', -1, 'halfAway')).toBe('20')
    expect(at('-15', -1, 'halfAway')).toBe('-20')
    expect(at('14', -1, 'halfAway')).toBe('10')
    expect(at('1250', -2, 'halfAway')).toBe('1300')
    expect(at('1249', -2, 'halfAway')).toBe('1200')
    expect(at('-1250', -2, 'halfAway')).toBe('-1300')
    expect(at('1201', -2, 'up')).toBe('1300')
    expect(at('-1201', -2, 'up')).toBe('-1300')
    expect(at('1200', -2, 'up')).toBe('1200')
    expect(at('1', -1, 'up')).toBe('10')
    expect(at('-1', -1, 'up')).toBe('-10')
    expect(at('4', -1, 'halfAway')).toBe('0')
    expect(cmp(round(toDec('1e25'), -3, 'up'), toDec('1e25'))).toBe(0)
  })

  test('more places than the value has leave it unchanged', () => {
    expect(at('1.5', 5, 'halfAway')).toBe('1.5')
    expect(at('1.5', 5, 'up')).toBe('1.5')
    expect(cmp(round(toDec('1.5'), 5, 'up'), toDec('1.5'))).toBe(0)
  })

  test('a ratio is rounded once, from its exact quotient', () => {
    expect(fmt(round(ratio(toDec('5'), toDec('9')), 2, 'halfAway'), 2)).toBe('0.56')
    expect(fmt(round(ratio(toDec('1'), toDec('3')), 3, 'up'), 3)).toBe('0.334')
    expect(fmt(round(ratio(toDec('-1'), toDec('3')), 3, 'up'), 3)).toBe('-0.334')
    expect(fmt(round(ratio(toDec('1'), toDec('3')), 3, 'halfAway'), 3)).toBe('0.333')
    expect(fmt(round(ratio(toDec('1'), toDec('8')), 2, 'halfAway'), 2)).toBe('0.13')
    expect(fmt(round(ratio(toDec('-1'), toDec('8')), 2, 'halfAway'), 2)).toBe('-0.13')
    expect(fmt(round(ratio(toDec('7'), toDec('2')), 0, 'halfAway'))).toBe('4')
    expect(fmt(round(ratio(toDec('1000'), toDec('3')), -2, 'up'))).toBe('400')
  })

  test('a result is never written -0: plain zero, places kept', () => {
    expect(fmt(round(toDec('-0.04'), 1, 'halfAway'), 1)).toBe('0.0')
    expect(at('-0.4', 0, 'halfAway')).toMatch(/^0(\.0+)?$/)
    expect(at('-4', -1, 'halfAway')).toMatch(/^0(\.0+)?$/)
    expect(at('-0.004', 2, 'halfAway')).toMatch(/^0(\.0+)?$/)
    expect(fmt(round(toDec('-0.004'), 2, 'halfAway'), 2)).toBe('0.00')
    expect(fmt(round(toDec('-0.04'), 1, 'halfAway'))).not.toContain('-')
  })
})

describe('toWhole: half away from zero, a grid key', () => {
  test('a ratio of 7 and 2 is 4n', () => {
    expect(toWhole(ratio(toDec('7'), toDec('2')))).toBe(4n)
  })

  test('half away from zero in both signs', () => {
    expect(toWhole(ratio(toDec('-7'), toDec('2')))).toBe(-4n)
    expect(toWhole(ratio(toDec('5'), toDec('2')))).toBe(3n)
    expect(toWhole(ratio(toDec('-5'), toDec('2')))).toBe(-3n)
    expect(toWhole(ratio(toDec('9'), toDec('4')))).toBe(2n)
    expect(toWhole(ratio(toDec('-9'), toDec('4')))).toBe(-2n)
    expect(toWhole(ratio(toDec('1'), toDec('3')))).toBe(0n)
    expect(toWhole(ratio(toDec('2'), toDec('3')))).toBe(1n)
    expect(toWhole(ratio(toDec('-1'), toDec('3')))).toBe(0n)
  })

  test('a decimal too', () => {
    expect(toWhole(toDec('2.5'))).toBe(3n)
    expect(toWhole(toDec('-2.5'))).toBe(-3n)
    expect(toWhole(toDec('2.49'))).toBe(2n)
    expect(toWhole(toDec('0'))).toBe(0n)
    expect(toWhole(toDec('-0.4'))).toBe(0n)
    expect(toWhole(toDec('42'))).toBe(42n)
  })

  test('large values stay exact as bigints', () => {
    expect(toWhole(toDec('1e30'))).toBe(10n ** 30n)
    expect(toWhole(toDec('-1e30'))).toBe(-(10n ** 30n))
    expect(toWhole(toDec('1e400'))).toBe(10n ** 400n)
    expect(toWhole(toDec(`${'9'.repeat(100)}`))).toBe(10n ** 100n - 1n)
  })
})

describe('resolution: one unit of the last written place', () => {
  const same = (text: string, expected: string) =>
    expect(cmp(resolution(text), big(expected))).toBe(0)

  test('the worked examples', () => {
    same('82.0', '0.1')
    same('6.022e23', '1e20')
    same('1.5e-6', '1e-7')
  })

  test('the last written place, trailing zeros included', () => {
    same('82', '1')
    same('100', '1')
    same('0.50', '0.01')
    same('1.500', '0.001')
    same('0', '1')
    same('0.0', '0.1')
    same('1e5', '1e5')
    same('1.5e3', '100')
    same('-82.0', '0.1')
    same('-1.5e-6', '1e-7')
    same(`0.${'0'.repeat(300)}1`, '1e-301')
  })

  test('the written text decides, not the value: 1.50 and 1.5 differ', () => {
    expect(cmp(resolution('1.50'), resolution('1.5'))).toBe(-1)
  })

  test('refuses what is not a decimal, with a RangeError that does not hold it', () => {
    for (const text of ['abc', '__proto__', '1.', '-0', '1e401']) {
      let caught: unknown
      try {
        resolution(text)
      } catch (error) {
        caught = error
      }
      expect(caught).toBeInstanceOf(RangeError)
      expect((caught as RangeError).message).not.toContain(text)
    }
  })
})
