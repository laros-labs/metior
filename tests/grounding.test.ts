import { describe, expect, test } from 'bun:test'
import {
  readCurrencyName,
  readMarks,
  readMonthName,
  readUnitName,
  readWeekdayName,
  readZone,
} from '@laros/metior/grounding'
import { isZone } from '@laros/metior/time'

const NBSP = ' '
const THIN = ' '
const NNBSP = ' '

describe('readMarks', () => {
  test.each([
    ['1,5', ['1.5']],
    ['1.234,5', ['1234.5']],
    ['1,234,567', ['1234567']],
    ['1,50', ['1.50']],
    ['1,234', ['1.234', '1234']],
    ['1.234', ['1.234', '1234']],
  ])('%s reads as %j', (text, readings) => {
    expect(readMarks(text)).toEqual({ readings } as { readings: [string] })
  })

  test.each([
    ['no-break space', `1${NBSP}234${NBSP}567`, ['1234567']],
    ['thin space', `1${THIN}234${THIN}567`, ['1234567']],
    ['narrow no-break space', `1${NNBSP}234${NNBSP}567`, ['1234567']],
    ['no-break space before a comma decimal', `1${NBSP}234,5`, ['1234.5']],
    ['thin space before a point decimal', `1${THIN}234.5`, ['1234.5']],
  ])('a %s groups thousands', (_name, text, readings) => {
    expect(readMarks(text)).toEqual({ readings } as { readings: [string] })
  })

  test('the mirrored grouping reads as the same rule as "1.234,5"', () => {
    expect(readMarks('1,234.5')).toEqual({ readings: ['1234.5'] })
    expect(readMarks('1.234.567')).toEqual({ readings: ['1234567'] })
  })

  test.each(['', ' ', 'abc', '1,5 kg', '1.2.3', '1,2,3', ',', '.', '1,', ',5x', '12 34 5x'])(
    'text that is not one number (%j) is null',
    (text) => {
      expect(readMarks(text)).toBeNull()
    },
  )

  test('hostile text is refused, never thrown', () => {
    for (const text of [
      '__proto__',
      '9'.repeat(100000),
      '1,'.repeat(50000),
      `${NBSP}`.repeat(10000),
    ]) {
      expect(() => readMarks(text)).not.toThrow()
      expect(readMarks(text)).toBeNull()
    }
  })
})

describe('readWeekdayName', () => {
  test('domingo in es is 7 (ISO 8601, Monday is 1)', () => {
    expect(readWeekdayName('domingo', ['es'])).toEqual([7])
  })
  test('it compares in lower case, in the locale', () => {
    expect(readWeekdayName('DOMINGO', ['es'])).toEqual([7])
    expect(readWeekdayName('Lunes', ['es'])).toEqual([1])
  })
  test('with de, German weekdays read with no code change', () => {
    expect(readWeekdayName('Montag', ['de'])).toEqual([1])
    expect(readWeekdayName('sonntag', ['de'])).toEqual([7])
  })
  test('a non-Latin script reads: ja', () => {
    expect(readWeekdayName('日曜日', ['ja'])).toEqual([7])
    expect(readWeekdayName('月曜日', ['ja'])).toEqual([1])
  })
  test('a name of another locale is not read', () => {
    expect(readWeekdayName('domingo', ['de'])).toEqual([])
  })
})

describe('readMonthName', () => {
  test('des. in ca is 12, and des with no final dot is nothing', () => {
    expect(readMonthName('des.', ['ca'])).toEqual([12])
    expect(readMonthName('des', ['ca'])).toEqual([])
  })
  test('març in ca is 3', () => {
    expect(readMonthName('març', ['ca'])).toEqual([3])
  })
  test('with de, German month names read with no code change', () => {
    expect(readMonthName('Januar', ['de'])).toEqual([1])
    expect(readMonthName('März', ['de'])).toEqual([3])
    expect(readMonthName('dezember', ['de'])).toEqual([12])
  })
  test('a non-Latin script reads: ja and ko', () => {
    expect(readMonthName('12月', ['ja'])).toEqual([12])
    expect(readMonthName('3月', ['ja'])).toEqual([3])
    expect(readMonthName('3월', ['ko'])).toEqual([3])
  })
  test('English long and short names read', () => {
    expect(readMonthName('March', ['en'])).toEqual([3])
    expect(readMonthName('Dec', ['en'])).toEqual([12])
  })
  test('names compare after NFC', () => {
    expect(readMonthName('März', ['de'])).toEqual([3])
  })
})

describe('readCurrencyName', () => {
  test('kr in en lists more than one code', () => {
    expect(readCurrencyName('kr', ['en']).length).toBeGreaterThan(1)
  })
  test('$ includes USD', () => {
    expect(readCurrencyName('$', ['en'])).toContain('USD')
  })
  test('€ is EUR', () => {
    expect(readCurrencyName('€', ['en'])).toEqual(['EUR'])
  })
  test('an ISO code in any case, and a localised name, read', () => {
    expect(readCurrencyName('EUR', ['en'])).toContain('EUR')
    expect(readCurrencyName('eur', ['en'])).toContain('EUR')
    expect(readCurrencyName('Euro', ['de'])).toContain('EUR')
    expect(readCurrencyName('日本円', ['ja'])).toContain('JPY')
  })
  test('the plural currency names of Intl read: euros, US dollars, es and ca plurals', () => {
    // Intl.NumberFormat currencyDisplay 'name' at every plural category
    expect(readCurrencyName('euros', ['en'])).toContain('EUR')
    expect(readCurrencyName('US dollars', ['en'])).toEqual(['USD'])
    expect(readCurrencyName('dollars', ['en'])).toEqual([])
    expect(readCurrencyName('euros', ['es'])).toContain('EUR')
    expect(readCurrencyName('dòlars dels Estats Units', ['ca'])).toContain('USD')
  })
  test('answers are sorted with no repeats', () => {
    for (const text of ['kr', '$', '€']) {
      const codes = readCurrencyName(text, ['en'])
      expect(codes).toEqual([...new Set(codes)].sort())
    }
  })
})

describe('readUnitName', () => {
  test('a unit name in en gives its UCUM code, sorted with no repeats', () => {
    for (const text of ['kilometers', 'km']) {
      const codes = readUnitName(text, ['en'])
      expect(codes).toContain('km')
      expect(codes).toEqual([...new Set(codes)].sort())
    }
  })
  test('names come from the locales passed in', () => {
    expect(readUnitName('kilometer', ['de'])).toContain('km')
    expect(readUnitName('kilómetros', ['es'])).toContain('km')
    expect(readUnitName('キロメートル', ['ja'])).toContain('km')
  })
  test('a text with a digit is not a unit name', () => {
    // UCUM codes of the sanctioned Intl units matching the full unit name text
    expect(readUnitName('5 kilometers', ['en'])).toEqual([])
  })
})

describe('readZone and isZone', () => {
  test.each([
    ['New York', 'America/New_York'],
    ['new_york', 'America/New_York'],
    ['New-York', 'America/New_York'],
    ['US/Eastern', 'US/Eastern'],
    ['us/eastern', 'US/Eastern'],
    ['europe/madrid', 'Europe/Madrid'],
    ['EUROPE/MADRID', 'Europe/Madrid'],
    ['Tokyo', 'Asia/Tokyo'],
    ['Port-au-Prince', 'America/Port-au-Prince'],
    ['port au prince', 'America/Port-au-Prince'],
    ['Ho Chi Minh', 'Asia/Ho_Chi_Minh'],
    ['UTC+2', '+02:00'],
    ['GMT-5', '-05:00'],
    ['+05:30', '+05:30'],
    ['+14:00', '+14:00'],
  ])('%s reads as %s', (text, zone) => {
    expect(readZone(text)).toBe(zone)
  })

  test.each([
    '+14:01',
    '+15:00',
    'UTC+15',
    'Atlantis',
    'Mars/Olympus',
    '',
    ' ',
    '__proto__',
    'constructor',
  ])('%j is null', (text) => {
    expect(readZone(text)).toBeNull()
  })

  test('isZone is true of every answer readZone gives', () => {
    const texts = [
      'New York',
      'new_york',
      'US/Eastern',
      'us/eastern',
      'europe/madrid',
      'Tokyo',
      'UTC+2',
      'GMT-5',
      '+05:30',
      '+14:00',
      '-12:00',
      'Port-au-Prince',
      'Ho Chi Minh',
      'Madrid',
      'Lord Howe',
      'Santiago',
      '+14:01',
      'nowhere',
      '__proto__',
      '',
    ]
    for (const text of texts) {
      const zone = readZone(text)
      if (zone !== null) expect(isZone(zone)).toBe(true)
    }
  })

  test('isZone refuses what readZone refuses as a fixed offset', () => {
    expect(isZone('+14:01')).toBe(false)
    expect(isZone('__proto__')).toBe(false)
    expect(isZone('Europe/Madrid')).toBe(true)
    expect(isZone('US/Eastern')).toBe(true)
    expect(isZone('+14:00')).toBe(true)
  })

  test('hostile text is refused, never thrown', () => {
    for (const text of ['a'.repeat(100000), '/'.repeat(10000), '+'.repeat(10000)]) {
      expect(() => readZone(text)).not.toThrow()
      expect(readZone(text)).toBeNull()
    }
  })
})

describe('hostile and empty input to the name readers', () => {
  const texts = ['', ' ', '__proto__', 'constructor', 'toString', 'x'.repeat(100000)]
  test('every name reader answers an empty list, never throws', () => {
    for (const text of texts) {
      for (const locales of [['en'], ['de'], []]) {
        expect(readUnitName(text, locales)).toEqual([])
        expect(readCurrencyName(text, locales)).toEqual([])
        expect(readMonthName(text, locales)).toEqual([])
        expect(readWeekdayName(text, locales)).toEqual([])
      }
    }
  })
})

describe('month and weekday names are the Gregorian calendar\'s in every locale ("فروردین" in fa is no month)', () => {
  const janFa = new Intl.DateTimeFormat('fa-u-ca-gregory', {
    month: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2026, 0, 15)))
  test('"month and weekday names are Gregorian in every locale": the Persian name for January is [1]', () => {
    expect(readMonthName(janFa, ['fa'])).toEqual([1])
  })
  test('a Persian-calendar month name is no month in fa', () => {
    expect(readMonthName('فروردین', ['fa'])).toEqual([])
  })
  test('weekday names are Gregorian in fa too', () => {
    const monFa = new Intl.DateTimeFormat('fa-u-ca-gregory', {
      weekday: 'long',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(2026, 10, 23)))
    expect(readWeekdayName(monFa, ['fa'])).toEqual([1])
  })
})

describe('a name holds a letter ("03" is none)', () => {
  test('readMonthName of digits is [] even where a locale formats months as numbers', () => {
    expect(readMonthName('03', ['lt'])).toEqual([])
  })
  test('another digit-only name in another locale is [] too', () => {
    expect(readMonthName('3', ['lt'])).toEqual([])
    expect(readMonthName('12', ['lt'])).toEqual([])
  })
})

describe('accents folded ("Zürich" is Europe/Zurich), and read the same on every host ("Kyiv" is Europe/Kyiv under Node and Bun)', () => {
  test('accents are folded', () => {
    expect(readZone('Zürich')).toBe('Europe/Zurich')
    expect(readZone('São Paulo')).toBe('America/Sao_Paulo')
  })
  test('current names, whatever the host Intl data says', () => {
    expect(readZone('Kyiv')).toBe('Europe/Kyiv')
    expect(readZone('Kolkata')).toBe('Asia/Kolkata')
    expect(readZone('Ho Chi Minh')).toBe('Asia/Ho_Chi_Minh')
  })
})

describe('ISO 4217 codes in any case ("cup" offers CUP, beside unit names)', () => {
  test('"CUP" gives CUP', () => {
    expect(readCurrencyName('CUP', ['en'])).toEqual(['CUP'])
  })
  test('"cup" offers CUP', () => {
    expect(readCurrencyName('cup', ['en'])).toEqual(['CUP'])
  })
  test('"chf" and "CHF" both give CHF', () => {
    expect(readCurrencyName('chf', ['en'])).toEqual(['CHF'])
    expect(readCurrencyName('CHF', ['en'])).toEqual(['CHF'])
  })
  test('a code is three Latin letters: "ſek" (long s) is none, "sek" and "SEK" give SEK', () => {
    expect(readCurrencyName('ſek', ['en'])).toEqual([])
    expect(readCurrencyName('sek', ['en'])).toEqual(['SEK'])
    expect(readCurrencyName('SEK', ['en'])).toEqual(['SEK'])
  })
  test('"all" offers ALL', () => {
    expect(readCurrencyName('all', ['en'])).toEqual(['ALL'])
  })
})

describe('readZone reads the same under plain node on every host', () => {
  const nodePath = Bun.which('node')
  const cases: [string, string][] = [
    ['Kyiv', 'Europe/Kyiv'],
    ['Kolkata', 'Asia/Kolkata'],
    ['Ho Chi Minh', 'Asia/Ho_Chi_Minh'],
    ['Zürich', 'Europe/Zurich'],
    ['São Paulo', 'America/Sao_Paulo'],
    ['New York', 'America/New_York'],
  ]
  test.skipIf(!nodePath)('node answers the zone cases as bun does', () => {
    const entry = new URL('../src/grounding/index.ts', import.meta.url).pathname
    const script = `import { readZone } from ${JSON.stringify(entry)}; console.log(JSON.stringify(${JSON.stringify(
      cases.map(([text]) => text),
    )}.map(readZone)))`
    const run = Bun.spawnSync([nodePath as string, '--input-type=module', '-e', script])
    expect(run.stderr.toString()).toBe('')
    expect(JSON.parse(run.stdout.toString())).toEqual(cases.map(([, zone]) => zone))
  })
})
