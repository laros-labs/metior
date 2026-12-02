import { daysInMonth } from './calendar.ts'
import { refuse } from './errors.ts'
import type { CalendarPartial } from './shapes.ts'

const PARTIAL = /^--(\d{2})(?:-(\d{2}))?$/
/** 29 February is a day of some years, so a partial is checked against a leap year. */
const LEAP_YEAR = 2000n

/** A partial's month, and its day when it names one; each refusal its code. */
export function readPartial(p: CalendarPartial): { month: number; day?: number } {
  const parts = typeof p.value === 'string' ? PARTIAL.exec(p.value) : null
  if (!parts) return refuse('invalid_value')
  const [, monthText = '', dayText] = parts
  if ((dayText !== undefined) !== (p.precision === 'day')) return refuse('invalid_value')
  const month = Number(monthText)
  if (month < 1 || month > 12) return refuse('invalid_value')
  if (dayText === undefined) return { month }
  const day = Number(dayText)
  if (day < 1 || day > 31) return refuse('invalid_value')
  return day <= daysInMonth(LEAP_YEAR, month) ? { month, day } : refuse('invalid_calendar_date')
}

export const checkPartial = (p: CalendarPartial): void => void readPartial(p)
