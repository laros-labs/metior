import {
  addMonths,
  civilFromDays,
  daysFromCivil,
  floorDiv,
  isClock,
  mondayOfWeek,
  padNumber,
  validateDay,
  weekdayOfDays,
  weekOfDays,
  type Day,
} from './calendar.ts'
import { refuse } from './errors.ts'
import {
  formatClock,
  formatDay,
  formatYear,
  FRACTION_DIGITS,
  hasClock,
  midnight,
  utcNs,
  utcWall,
  type Wall,
} from './instant.ts'
import { holdsPrecision, isClockPrecision, type Precision } from './precision.ts'
import type { Daypart, TimePoint } from './shapes.ts'
import { parseKnownZone } from './zone.ts'

/** Past this either side a year is `year_out_of_range`: about where seconds since the epoch leave 64 bits. */
const MAX_YEAR = 290_000_000_000n
/** A year written in more digits is past MAX_YEAR, so it is refused before it is read. */
const MAX_YEAR_DIGITS = 12

/** The hour each daypart starts at. */
export const DAYPART_HOURS: Readonly<Record<Daypart, number>> = {
  night: 0,
  morning: 6,
  afternoon: 12,
  evening: 18,
}
const daypartOfHour = (hour: number): Daypart =>
  hour < 6 ? 'night' : hour < 12 ? 'morning' : hour < 18 ? 'afternoon' : 'evening'

/** Past this either side a year is written in EDTF's `Y` form, which has no month or day. */
const MAX_ISO_YEAR = 999_999n

/** True when a year has months and days: ISO 8601 writes it, not EDTF's `Y` form. */
export const hasMonths = (year: bigint): boolean => year >= -MAX_ISO_YEAR && year <= MAX_ISO_YEAR

/** A year as `at` writes it: ISO 8601's four digits or sign and six, EDTF's `Y` form past six digits. */
export const formatAtYear = (year: bigint): string =>
  hasMonths(year) ? formatYear(year) : `Y${year}`

/** A year in any written form `at` or EDTF uses, checked against MAX_YEAR; null when the text is not a year. */
export function readYear(text: string): bigint | null {
  const parts = /^(?:Y(-?)([1-9]\d{4,})|([+-]?)(\d{4,}))$/.exec(text)
  if (!parts) return null
  const [, ySign, yDigits, sign = '', digits] = parts
  if (digits !== undefined && sign === '' && digits.length !== 4) return null
  const written = yDigits ?? digits ?? ''
  if ((ySign || sign === '-') && /^0+$/.test(written)) return null
  if (written.replace(/^0+/, '').length > MAX_YEAR_DIGITS) return refuse('year_out_of_range')
  const year = BigInt(`${ySign || sign === '-' ? '-' : ''}${written}`)
  return year > MAX_YEAR || year < -MAX_YEAR ? refuse('year_out_of_range') : year
}

/** The year of a canonical `at`: one written form per year, so equal years are equal text. */
function readAtYear(text: string): bigint {
  const year = readYear(text)
  return year !== null && formatAtYear(year) === text ? year : refuse('invalid_value')
}

/** The first year of the decade holding a year. Before year 1 decades are counted back from 1 BCE: "the 40s BC" is ISO -48 to -39. */
const decadeStart = (year: bigint): bigint => {
  if (year >= 10n) return floorDiv(year, 10n) * 10n
  if (year >= 1n) return 1n
  return -floorDiv(1n - year, 10n) * 10n - 8n
}
/** Shift a decade boundary across the short first decades on either side of the era. */
export function shiftDecade(start: bigint, count: bigint): bigint {
  const index = start > 1n ? start / 10n : start === 1n ? 0n : (start - 2n) / 10n
  const target = index + count
  return target > 0n ? target * 10n : target === 0n ? 1n : target * 10n + 2n
}
/** A block of years counted from year 1: centuries from 1801, millennia from 2001. */
export const blockStart = (year: bigint, size: bigint): bigint =>
  floorDiv(year - 1n, size) * size + 1n

const YEAR_SIZES: Partial<Record<Precision, bigint>> = { century: 100n, millennium: 1000n }

/** A period on the wall clock: where it starts and where the next one at its precision starts. */
export type Period = { start: Wall; next: Wall }

/** The midnight that starts a day counted from 1970-01-01. */
export const dayWall = (days: bigint): Wall => midnight(civilFromDays(days))
export const yearWall = (year: bigint): Wall => midnight({ year, month: 1, day: 1 })
const monthWall = (year: bigint, month: number): Wall => midnight({ year, month, day: 1 })
const shiftMonths = (w: Wall, months: bigint): Wall => {
  const { year, month } = addMonths(w.year, w.month, months)
  return monthWall(year, month)
}

const CLOCK_UNIT_NS: Partial<Record<Precision, bigint>> = {
  nanosecond: 1n,
  microsecond: 1_000n,
  millisecond: 1_000_000n,
  second: 1_000_000_000n,
  minute: 60_000_000_000n,
  hour: 3_600_000_000_000n,
  daypart: 21_600_000_000_000n,
}

/** One unit of a clock precision in exact time, daypart included. */
export const unitNs = (p: Precision): bigint | undefined => CLOCK_UNIT_NS[p]

const afterUnit = (w: Wall, unit: bigint): Wall => utcWall(utcNs(w) + unit)

/**
 * EDTF's sub-year groupings (ISO 8601-2 Level 2), each a run of codes of one precision, its first code
 * starting at `month` and each next one `months` later: seasons 21 to 24, northern, and 29 to 32,
 * southern, six months on; quarters 33 to 36; quadrimesters 37 to 39; semesters 40 and 41.
 */
const GROUPINGS = [
  { precision: 'season', first: 21, last: 24, month: 3, months: 3 },
  { precision: 'season', first: 29, last: 32, month: 9, months: 3 },
  { precision: 'quarter', first: 33, last: 36, month: 1, months: 3 },
  { precision: 'quadrimester', first: 37, last: 39, month: 1, months: 4 },
  { precision: 'semester', first: 40, last: 41, month: 1, months: 6 },
] as const
type Grouping = (typeof GROUPINGS)[number]

const groupingOfCode = (code: number): Grouping | undefined =>
  GROUPINGS.find((g) => code >= g.first && code <= g.last)

/** The precision of a month's or a grouping's code: 1 to 12 a month; null for another number. */
export const groupingOf = (code: number): Precision | null =>
  Number.isInteger(code) && code >= 1 && code <= 12
    ? 'month'
    : (groupingOfCode(code)?.precision ?? null)

/** The month a grouping's code starts in, in the year it is written with: southern autumn 2026, 31, is March 2026. */
const startMonthOf = (g: Grouping, code: number): number =>
  ((g.month - 1 + (code - g.first) * g.months) % 12) + 1

/** The first grouping of a precision, the northern one for seasons, as toPoint and coarsening give. */
const groupingFor = (precision: Precision, south = false): Grouping | undefined =>
  GROUPINGS.find(
    (g) => g.precision === precision && (precision !== 'season' || g.first >= 29 === south),
  )

/** The months of the `index`-th period of a grouping (0 is the first: a quarter's Q1, a season's spring), in order from its first. */
export function groupingMonths(precision: Precision, index: number, south: boolean): number[] {
  const g = groupingFor(precision, south) ?? refuse('invalid_value')
  const first = g.month - 1 + g.months * index
  return Array.from({ length: g.months }, (_, i) => ((first + i) % 12) + 1)
}

/** The month the `index`-th period of a grouping starts in, within its year. */
export const groupingMonth = (precision: Precision, index: number, south: boolean): number =>
  groupingMonths(precision, index, south)[0] ?? refuse('invalid_value')

/** Whether a point is a southern season, which keeps its own codes wherever it is moved or coarsened to a season. */
export const isSouthern = (p: TimePoint): boolean =>
  p.precision === 'season' && Number(/-(\d{2})$/.exec(p.at)?.[1]) >= 29

/** The period of a precision that starts at `start`, a wall clock already on its boundary. */
export function periodFrom(start: Wall, precision: Precision): Period {
  const unit = unitNs(precision)
  if (unit !== undefined) return { start, next: afterUnit(start, unit) }
  const days = daysFromCivil(start)
  switch (precision) {
    case 'day':
      return { start, next: dayWall(days + 1n) }
    case 'week':
      return { start, next: dayWall(days + 7n) }
    case 'month':
      return { start, next: shiftMonths(start, 1n) }
    case 'year':
      return { start, next: yearWall(start.year + 1n) }
    case 'decade':
      return { start, next: yearWall(shiftDecade(start.year, 1n)) }
    default: {
      const grouping = groupingFor(precision)
      if (grouping) return { start, next: shiftMonths(start, BigInt(grouping.months)) }
      return { start, next: yearWall(start.year + (YEAR_SIZES[precision] ?? 1n)) }
    }
  }
}

/** The start of the grouping's period that holds a wall clock: a January's northern season starts the December before. */
function groupingStart(w: Wall, g: Grouping): Wall {
  const since = (w.month - g.month + 12) % 12
  const month = ((g.month - 1 + since - (since % g.months)) % 12) + 1
  return monthWall(month > w.month ? w.year - 1n : w.year, month)
}

/** The boundary of the period at `precision` that holds a wall clock. */
export function startOf(w: Wall, precision: Precision, south = false): Wall {
  const unit = unitNs(precision)
  if (precision === 'daypart') return { ...midnight(w), hour: DAYPART_HOURS[daypartOfHour(w.hour)] }
  if (unit !== undefined) return utcWall(utcNs(w) - (((utcNs(w) % unit) + unit) % unit))
  const days = daysFromCivil(w)
  switch (precision) {
    case 'day':
      return midnight(w)
    case 'week':
      return dayWall(days - BigInt(weekdayOfDays(days) - 1))
    case 'month':
      return monthWall(w.year, w.month)
    case 'year':
      return yearWall(w.year)
    case 'decade':
      return yearWall(decadeStart(w.year))
    default: {
      const grouping = groupingFor(precision, south)
      if (grouping) return groupingStart(w, grouping)
      return yearWall(blockStart(w.year, YEAR_SIZES[precision] ?? 1n))
    }
  }
}

/** The code of the grouping whose period starts at `start`, `south` choosing the southern seasons. */
function codeAt(start: Wall, precision: Precision, south: boolean): number {
  const g = groupingFor(precision, south)
  if (!g) return 0
  const since = (start.month - g.month + 12) % 12
  return g.first + Math.floor(since / g.months)
}

/** `at` and its daypart for the period at `precision` that starts at `start`; `south` writes a season's southern code. */
export function formatAt(
  start: Wall,
  precision: Precision,
  south = false,
): { at: string; daypart?: Daypart } {
  if (isClockPrecision(precision) && precision !== 'daypart')
    return { at: `${formatDay(start)}T${formatClock(start, precision)}` }
  const year = formatAtYear(start.year)
  switch (precision) {
    case 'daypart':
      return { at: formatDay(start), daypart: daypartOfHour(start.hour) }
    case 'day':
      return { at: formatDay(start) }
    case 'week': {
      const week = weekOfDays(daysFromCivil(start))
      return { at: `${formatAtYear(week.year)}-W${padNumber(week.week)}` }
    }
    case 'month':
      return { at: `${year}-${padNumber(start.month)}` }
    default:
      return groupingFor(precision)
        ? { at: `${year}-${codeAt(start, precision, south)}` }
        : { at: year }
  }
}

const CLOCK_AT = /^([^T]+)-(\d{2})-(\d{2})T(\d{2})(?::(\d{2})(?::(\d{2})(?:\.(\d+))?)?)?$/
const DAY_AT = /^(.+)-(\d{2})-(\d{2})$/
const WEEK_AT = /^(.+)-W(\d{2})$/
const MONTH_AT = /^(.+)-(\d{2})$/
const CLOCK_DEPTH: Partial<Record<Precision, number>> = { hour: 1, minute: 2, second: 3 }

const matchOrRefuse = (pattern: RegExp, text: string): RegExpExecArray =>
  pattern.exec(text) ?? refuse('invalid_value')

function dayOf(yearText: string, month: string, day: string): Day {
  const d = { year: readAtYear(yearText), month: Number(month), day: Number(day) }
  const problem = validateDay(d)
  if (problem === 'out_of_range') return refuse('invalid_value')
  return problem === null ? d : refuse('invalid_calendar_date')
}

function readClockAt(at: string, precision: Precision): Wall {
  const [, y = '', mo = '', d = '', h = '', mi, s, f] = matchOrRefuse(CLOCK_AT, at)
  const depth = [h, mi, s].filter((part) => part !== undefined).length
  const fine = FRACTION_DIGITS[precision]
  const shaped = fine
    ? depth === 3 && f?.length === fine
    : depth === CLOCK_DEPTH[precision] && f === undefined
  if (!shaped) return refuse('invalid_value')
  const wall: Wall = {
    ...dayOf(y, mo, d),
    hour: Number(h),
    minute: Number(mi ?? 0),
    second: Number(s ?? 0),
    ns: Number((f ?? '').padEnd(9, '0')),
  }
  if (!isClock(wall)) return refuse('invalid_value')
  return hasClock(wall.year) ? wall : refuse('precision_mismatch')
}

function readMonthsAt(at: string, precision: Precision): Wall {
  const [, y = '', code = ''] = matchOrRefuse(MONTH_AT, at)
  const year = readAtYear(y)
  const n = Number(code)
  if (precision === 'month' && groupingOf(n) === 'month') return monthWall(year, n)
  const grouping = groupingOfCode(n)
  if (grouping?.precision !== precision) return refuse('invalid_value')
  return monthWall(year, startMonthOf(grouping, n))
}

/** A year past six digits, in EDTF's `Y` form, has no month or day: a finer `at`, or that year alone, is `precision_mismatch`. */
function refuseIfNoMonths(at: string): void {
  const year = readYear(/^(?:Y-?\d+|[+-]?\d+)/.exec(at)?.[0] ?? '')
  if (year !== null && !hasMonths(year)) refuse('precision_mismatch')
}

/** The wall clock where a point's period starts as written, its `at` checked against its precision. */
function readAt(p: TimePoint): Wall {
  const { at, precision } = p
  if (typeof at !== 'string' || at.length > 40) return refuse('invalid_value')
  if (!holdsPrecision(precision, 'year')) refuseIfNoMonths(at)
  if (isClockPrecision(precision) && precision !== 'daypart') return readClockAt(at, precision)
  switch (precision) {
    case 'daypart':
    case 'day': {
      const [, y = '', mo = '', d = ''] = matchOrRefuse(DAY_AT, at)
      const day = midnight(dayOf(y, mo, d))
      if (precision === 'daypart') {
        if (!hasClock(day.year)) return refuse('precision_mismatch')
        return { ...day, hour: p.daypart ? DAYPART_HOURS[p.daypart] : refuse('invalid_value') }
      }
      return day
    }
    case 'week': {
      const [, y = '', w = ''] = matchOrRefuse(WEEK_AT, at)
      const monday = mondayOfWeek(readAtYear(y), Number(w))
      return monday === null ? refuse('invalid_calendar_date') : dayWall(monday)
    }
    default:
      return precision === 'month' || groupingFor(precision)
        ? readMonthsAt(at, precision)
        : readYearAt(at, precision)
  }
}

function readYearAt(at: string, precision: Precision): Wall {
  const year = readAtYear(at)
  const start = startOf(yearWall(year), precision)
  return start.year === year ? start : refuse('invalid_value')
}

/** How many leading digits of a year are known: from 1 to one less than its digits, on `year` only. */
function checkSigDigits(p: TimePoint, year: bigint): void {
  if (p.sigDigits === undefined) return
  const digits = (year < 0n ? -year : year).toString().length
  const valid =
    p.precision === 'year' &&
    Number.isInteger(p.sigDigits) &&
    p.sigDigits >= 1 &&
    p.sigDigits < digits
  if (!valid || year === 0n) refuse('invalid_sig_digits')
}

/** The step a year's known digits leave: 10 to the power of its unknown digits. */
export const sigStep = (year: bigint, sigDigits: number): bigint =>
  10n ** BigInt((year < 0n ? -year : year).toString().length - sigDigits)

/** A point read and checked: where its `at` starts, its period as said, and its zone in Temporal's casing. */
export type ReadPoint = { written: Wall; period: Period; zone?: string }

/** Every rule of a point's shape, each refusal its code; its period on the wall clock as written. */
export function readPoint(p: TimePoint): ReadPoint {
  const zone = p.zone === undefined ? undefined : parseKnownZone(p.zone)
  if (zone === undefined && isClockPrecision(p.precision)) refuse('missing_zone')
  if ((p.daypart !== undefined) !== (p.precision === 'daypart')) refuse('invalid_value')
  const start = readAt(p)
  checkSigDigits(p, start.year)
  if (p.sigDigits === undefined)
    return { written: start, period: periodFrom(start, p.precision), zone }
  const step = sigStep(start.year, p.sigDigits)
  const base = (start.year / step) * step
  const period =
    start.year >= 0n
      ? { start: yearWall(base), next: yearWall(base + step) }
      : { start: yearWall(base - step + 1n), next: yearWall(base + 1n) }
  return { written: start, period, zone }
}
