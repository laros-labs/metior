import type { Era, Weekday } from '../time/index.ts'
import { createNameReader, hasLetter } from './names.ts'

const WIDTHS = ['long', 'short'] as const

/**
 * The Gregorian names Intl gives one part of a date in any locale, at each width, alone and inside a
 * date (where a language may write another form, as Polish "grudnia" beside "grudzień"), each with
 * its number; a form without a letter, as Lithuanian's short "03", is no name.
 */
function* dateNames<T>(
  locale: string,
  part: 'month' | 'weekday',
  days: readonly (readonly [number, T])[],
): Generator<[string, T]> {
  for (const width of WIDTHS) {
    const named = part === 'month' ? { month: width } : { weekday: width }
    // A locale's default calendar may be another (Persian for fa), whose months are not 1 to 12 of the year.
    const base = { calendar: 'gregory', timeZone: 'UTC' } as const
    const alone = new Intl.DateTimeFormat(locale, { ...base, ...named })
    const inDate = new Intl.DateTimeFormat(locale, {
      ...base,
      month: 'long',
      ...named,
      day: 'numeric',
    })
    for (const [day, value] of days) {
      const forms = [alone.format(day)]
      for (const found of inDate.formatToParts(day))
        if (found.type === part) forms.push(found.value)
      for (const form of forms) if (hasLetter(form)) yield [form, value]
    }
  }
}

const MONTHS = Array.from({ length: 12 }, (_, m) => [Date.UTC(2026, m, 15), m + 1] as const)
// 5 January 2026 is a Monday, ISO 8601's day 1.
const WEEKDAYS = Array.from(
  { length: 7 },
  (_, d) => [Date.UTC(2026, 0, 5 + d), (d + 1) as Weekday] as const,
)

/** The months, 1 to 12, whose long or short name in one of the locales the text is. */
export const readMonthName: (text: string, locales: readonly string[]) => number[] =
  createNameReader(Intl.DateTimeFormat, (locale) => dateNames(locale, 'month', MONTHS))

/** The days of the week, by ISO 8601 (Monday is 1), whose long or short name in one of the locales the text is. */
export const readWeekdayName: (text: string, locales: readonly string[]) => Weekday[] =
  createNameReader(Intl.DateTimeFormat, (locale) => dateNames(locale, 'weekday', WEEKDAYS))

/** A year before year 1 and one after it, each with its era: 101 BCE and 2026 CE. */
const ERA_YEARS = [
  [Date.UTC(-100, 5, 15), 'bce'],
  [Date.UTC(2026, 5, 15), 'ce'],
] as const

/** The Gregorian era names Intl writes in a locale, long, short and narrow. */
function* eraNames(locale: string): Generator<[string, Era]> {
  for (const era of ['long', 'short', 'narrow'] as const) {
    const format = new Intl.DateTimeFormat(locale, {
      era,
      year: 'numeric',
      calendar: 'gregory',
      timeZone: 'UTC',
    })
    for (const [day, value] of ERA_YEARS)
      for (const part of format.formatToParts(day))
        if (part.type === 'era') yield [part.value, value]
  }
}

/** The eras, before or after year 1, whose Gregorian name in one of the locales the text is. */
export const readEraName: (text: string, locales: readonly string[]) => Era[] = createNameReader(
  Intl.DateTimeFormat,
  eraNames,
)
