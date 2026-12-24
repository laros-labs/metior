import { createNameReader, pluralSamples, wordsOf } from './names.ts'

/**
 * The UCUM code of each unit ECMA-402 sanctions, as CLDR's units.xml defines it: its acre is the
 * international one, 43560 square feet, its gallon and fluid ounce are the US ones, its Scandinavian
 * mile is 10 km, and its month and year, which it keeps apart from seconds, UCUM's mean `mo` and `a`.
 */
const UCUM = new Map([
  ['acre', '43560.[ft_i]2'],
  ['bit', 'bit'],
  ['byte', 'By'],
  ['celsius', 'Cel'],
  ['centimeter', 'cm'],
  ['day', 'd'],
  ['degree', 'deg'],
  ['fahrenheit', '[degF]'],
  ['fluid-ounce', '[foz_us]'],
  ['foot', '[ft_i]'],
  ['gallon', '[gal_us]'],
  ['gigabit', 'Gbit'],
  ['gigabyte', 'GBy'],
  ['gram', 'g'],
  ['hectare', 'har'],
  ['hour', 'h'],
  ['inch', '[in_i]'],
  ['kilobit', 'kbit'],
  ['kilobyte', 'kBy'],
  ['kilogram', 'kg'],
  ['kilometer', 'km'],
  ['kilometer-per-hour', 'km/h'],
  ['liter', 'L'],
  ['liter-per-kilometer', 'L/km'],
  ['megabit', 'Mbit'],
  ['megabyte', 'MBy'],
  ['meter', 'm'],
  ['meter-per-second', 'm/s'],
  ['microsecond', 'us'],
  ['mile', '[mi_i]'],
  ['mile-per-gallon', '[mi_i]/[gal_us]'],
  ['mile-per-hour', '[mi_i]/h'],
  ['mile-scandinavian', '10.km'],
  ['milliliter', 'mL'],
  ['millimeter', 'mm'],
  ['millisecond', 'ms'],
  ['minute', 'min'],
  ['month', 'mo'],
  ['nanosecond', 'ns'],
  ['ounce', '[oz_av]'],
  ['percent', '%'],
  ['petabyte', 'PBy'],
  ['pound', '[lb_av]'],
  ['second', 's'],
  ['stone', '[stone_av]'],
  ['terabit', 'Tbit'],
  ['terabyte', 'TBy'],
  ['week', 'wk'],
  ['yard', '[yd_i]'],
  ['year', 'a'],
])

const isSanctioned = (unit: string, simple: ReadonlySet<string>): boolean => {
  if (simple.has(unit)) return true
  const parts = unit.split('-per-')
  return parts.length === 2 && simple.has(parts[0] ?? '') && simple.has(parts[1] ?? '')
}

const DISPLAYS = ['long', 'short', 'narrow'] as const
/** Each sanctioned unit's long, short and narrow names in the locale, at each plural category, the number taken out. */
function* unitNames(locale: string): Generator<[string, string]> {
  const samples = pluralSamples(locale)
  const sanctioned = new Set(Intl.supportedValuesOf('unit'))
  for (const unit of UCUM.keys()) {
    if (!isSanctioned(unit, sanctioned)) continue
    for (const unitDisplay of DISPLAYS) {
      const format = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay })
      for (const n of samples) yield [wordsOf(format.formatToParts(n)), unit]
    }
  }
}

/** The ECMA-402 unit identifiers ("week", "meter") whose long, short or narrow name in one of the locales the text is. */
const readSanctionedUnit: (text: string, locales: readonly string[]) => string[] = createNameReader(
  Intl.NumberFormat,
  unitNames,
)

/** The UCUM codes of the sanctioned units whose long, short or narrow name in one of the locales the text is; sorted, no repeats. */
export function readUnitName(text: string, locales: readonly string[]): string[] {
  const codes = new Set(readSanctionedUnit(text, locales).map((unit) => UCUM.get(unit) ?? unit))
  return [...codes].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}
