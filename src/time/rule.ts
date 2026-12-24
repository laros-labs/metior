import { calendarDateValid } from '../metior.rules.canon.ts'
import { isClock } from './calendar.ts'
import { refuse } from './errors.ts'

/** RFC 5545's RRULE parts, in its order. */
const PARTS = [
  'FREQ',
  'UNTIL',
  'COUNT',
  'INTERVAL',
  'BYSECOND',
  'BYMINUTE',
  'BYHOUR',
  'BYDAY',
  'BYMONTHDAY',
  'BYYEARDAY',
  'BYWEEKNO',
  'BYMONTH',
  'BYSETPOS',
  'WKST',
] as const
type Part = (typeof PARTS)[number]

/** RFC 5545's weekdays, Monday first as ISO 8601 numbers them. */
export const WEEKDAYS = ['MO', 'TU', 'WE', 'TH', 'FR', 'SA', 'SU'] as const
/** A plan starts at a minute at the finest, so it repeats no faster than every minute and lands on whole minutes. */
const FREQUENCIES = new Set(['YEARLY', 'MONTHLY', 'WEEKLY', 'DAILY', 'HOURLY', 'MINUTELY'])
/** No rule anyone writes is longer; a longer text is refused before it is read. */
const MAX_RULE_LENGTH = 512

/** A whole number in a range, with an optional sign when `signed`; zero is never one of RFC 5545's signed values. */
const numberIn =
  (low: number, high: number, signed = false) =>
  (value: string): number | null => {
    if (!/^[+-]?\d{1,4}$/.test(value) || (!signed && /^[+-]/.test(value))) return null
    const n = Number(value)
    const size = Math.abs(n)
    return size >= low && size <= high && (n >= 0 || signed) && !(signed && n === 0) ? n : null
  }

/** A BYDAY entry's sort key: its ordinal, then its weekday, so "-1FR,2MO" has one order. */
function readWeekday(value: string): number | null {
  const parts = /^([+-]?\d{1,2})?(MO|TU|WE|TH|FR|SA|SU)$/.exec(value)
  if (!parts) return null
  const ordinal = parts[1] === undefined ? 0 : numberIn(1, 53, true)(parts[1])
  return ordinal === null
    ? null
    : ordinal * 10 + WEEKDAYS.indexOf(parts[2] as (typeof WEEKDAYS)[number])
}

const LISTS: Partial<Record<Part, (value: string) => number | null>> = {
  BYSECOND: (value) => (numberIn(0, 0)(value) === 0 ? 0 : null),
  BYMINUTE: numberIn(0, 59),
  BYHOUR: numberIn(0, 23),
  BYDAY: readWeekday,
  BYMONTHDAY: numberIn(1, 31, true),
  BYYEARDAY: numberIn(1, 366, true),
  BYWEEKNO: numberIn(1, 53, true),
  BYMONTH: numberIn(1, 12),
  BYSETPOS: numberIn(1, 366, true),
}

const UNTIL = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/

/** A plan's UNTIL as written: a date, or a date-time on the plan's wall clock or in UTC. */
type Until = {
  year: number
  month: number
  day: number
  time?: { hour: number; minute: number; second: number; utc: boolean }
}

/** A plan's UNTIL, its day and clock read by the time module's one date and one clock rule; null when it names none. */
export function readUntil(value: string): Until | null {
  const parts = UNTIL.exec(value)
  if (!parts) return null
  const [year = 0, month = 0, day = 0, hour = 0, minute = 0, second = 0] = parts
    .slice(1, 7)
    .map(Number)
  if (!calendarDateValid(year, month, day)) return null
  if (parts[4] === undefined) return { year, month, day }
  const time = { hour, minute, second, utc: parts[7] === 'Z' }
  return isClock(time) ? { year, month, day, time } : null
}

/** A counted plan is walked from its start, so its count is held to what one read can walk. */
const MAX_COUNT = 10_000

function normalValue(part: Part, value: string): string | null {
  if (part === 'FREQ') return FREQUENCIES.has(value) ? value : null
  if (part === 'UNTIL') return readUntil(value) ? value : null
  if (part === 'COUNT')
    return /^[1-9]\d{0,4}$/.test(value) && Number(value) <= MAX_COUNT ? value : null
  if (part === 'INTERVAL') return /^[1-9]\d{0,4}$/.test(value) ? value : null
  if (part === 'WKST') return (WEEKDAYS as readonly string[]).includes(value) ? value : null
  const read = LISTS[part]
  if (!read) return null
  const items = value.split(',').map((item) => ({ item: item.replace(/^\+/, ''), key: read(item) }))
  if (items.some(({ key }) => key === null)) return null
  const unique = new Map(
    items.map(({ item, key }) => [key as number, item.replace(/^(-?)0+(\d)/, '$1$2')]),
  )
  return [...unique]
    .sort(([a], [b]) => a - b)
    .map(([, item]) => item)
    .join(',')
}

const isDefault = (part: Part, value: string): boolean =>
  (part === 'INTERVAL' && value === '1') || (part === 'WKST' && value === 'MO')

/**
 * A rule's normal form, each problem `invalid_rrule`: upper-cased, its parts in RFC 5545's order, each
 * list sorted and deduplicated, INTERVAL=1 and WKST=MO dropped as defaults. DTSTART, TZID, RDATE and
 * EXDATE are not parts: the start and zone are the plan's own, and one-off changes are not part of it.
 */
export function normalRule(rule: string): string {
  if (typeof rule !== 'string' || rule.length === 0 || rule.length > MAX_RULE_LENGTH)
    return refuse('invalid_rrule')
  const parts = new Map<Part, string>()
  for (const written of rule.toUpperCase().split(';')) {
    const [name = '', value, extra] = written.split('=')
    const part = PARTS.find((known) => known === name)
    if (!part || value === undefined || extra !== undefined || parts.has(part))
      return refuse('invalid_rrule')
    const normal = normalValue(part, value)
    if (normal === null) return refuse('invalid_rrule')
    parts.set(part, normal)
  }
  if (!parts.has('FREQ') || (parts.has('COUNT') && parts.has('UNTIL')))
    return refuse('invalid_rrule')
  return PARTS.filter((part) => parts.has(part) && !isDefault(part, parts.get(part) ?? ''))
    .map((part) => `${part}=${parts.get(part)}`)
    .join(';')
}
