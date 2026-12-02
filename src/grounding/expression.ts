import {
  inheritRangeEnd,
  parseZone,
  rawSpan,
  sameZone,
  type Daypart,
  type TimeExpression,
} from '../time/index.ts'
import { findDurations, sameDuration, sameOffset } from './durations.ts'
import { readEraName, readMonthName, readWeekdayName } from './calendar.ts'
import {
  CLOCK_FIELDS,
  DATE_FIELDS,
  findCalendarFields,
  type CalendarField,
  type CalendarReading,
} from './calendar-fields.ts'
import { readDayPeriod, type DayPeriodReading } from './periods.ts'
import { readRelativeTime } from './relative.ts'
import { findAll, findNumbers, tokensOf, type Found } from './tokens.ts'
import { readZone } from './zones.ts'

export type PartStatus = 'matched' | 'ungrounded' | 'disagreed'
/** How the text bears out each populated field of an expression, and the fields of each status, sorted. */
export interface TimeGrounding {
  parts: Record<string, PartStatus>
  matched: string[]
  ungrounded: string[]
  disagreed: string[]
}

type Span = readonly [number, number]
const HALF_DAY = 720
const MERIDIEMS: Readonly<Record<'am' | 'pm', Span>> = { am: [0, HALF_DAY], pm: [HALF_DAY, 1440] }

/** A daypart's minutes, by the time module's own rule for its period. */
function daypartSpan(daypart: Daypart): Span {
  const day = Date.UTC(2026, 0, 15) / 1000
  const { start, end } = rawSpan({
    kind: 'point',
    at: '2026-01-15',
    precision: 'daypart',
    daypart,
    zone: 'UTC',
  })
  return [(Number(start.sec) - day) / 60, (Number(end.sec) - day) / 60]
}

const piecesOf = ({ startMinute: s, endMinute: e }: DayPeriodReading): Span[] =>
  s <= e
    ? [[s, e]]
    : [
        [s, 1440],
        [0, e],
      ]
const hasMinuteIn = (r: DayPeriodReading, [a, b]: Span): boolean =>
  piecesOf(r).some(([s, e]) => s < b && a < e)

/** The readers of one text, each run once when a field first needs it. */
function createFinds(text: string, locales: readonly string[], isRange: boolean) {
  const tokens = tokensOf(text, locales)
  const cache = new Map<string, unknown>()
  const once =
    <T>(key: string, find: () => Found<T>[]) =>
    (): Found<T>[] => {
      if (!cache.has(key)) cache.set(key, find())
      return cache.get(key) as Found<T>[]
    }
  const by =
    <T>(read: (words: string, locales: readonly string[]) => readonly T[]) =>
    () =>
      findAll(text, tokens, (words) => read(words, locales))
  const zones = once('zones', () =>
    findAll(text, tokens, (w) => [readZone(w)].filter((z) => z !== null)),
  )
  const offsets = once('offsets', () =>
    zones().filter((hit) => {
      const start = tokens[hit.from]?.start
      return (
        hit.values.some((zone) => /^[+-]/u.test(zone)) &&
        (!isRange || start === undefined || !/\p{Nd}$/u.test(text.slice(0, start)))
      )
    }),
  )
  const dates = once('dates', () => findCalendarFields(text, tokens, locales, false))
  const clocks = once('clocks', () =>
    findCalendarFields(text, tokens, locales, true).filter((clock) =>
      [...dates(), ...offsets()].every((other) => clock.to <= other.from || other.to <= clock.from),
    ),
  )
  const numbers = once('numbers', () => {
    const occupied = new Set<number>()
    for (const hit of [...dates(), ...clocks(), ...offsets()]) take(hit, occupied)
    return findNumbers(text, tokens).filter((hit) => isFree(hit, occupied))
  })
  const periods = once('periods', by(readDayPeriod))
  return {
    numbers,
    dates,
    clocks,
    text,
    beside: (hit: Found<unknown>) =>
      periods()
        .filter((period) => {
          const [left, right] = period.to <= hit.from ? [period, hit] : [hit, period]
          if (left.to > right.from) return false
          const gap = text.slice(tokens[left.to - 1]?.end, tokens[right.from]?.start)
          return /^[\s\p{Bidi_Control}]*$/u.test(gap)
        })
        .flatMap((period) => period.values),
    months: once('months', by(readMonthName)),
    weekdays: once('weekdays', by(readWeekdayName)),
    relative: once('relative', by(readRelativeTime)),
    periods,
    eras: once('eras', by(readEraName)),
    zones,
    quarters: once('quarters', () =>
      findAll(text, tokens, (w) => {
        const q = /^q\s*([1-4])$/iu.exec(w.trim())
        return q ? [Number(q[1])] : []
      }),
    ),
    durations: once('durations', () => findDurations(text, tokens, locales)),
  }
}

type Finds = ReturnType<typeof createFinds>
/** One field to ground: what in the text could say it, and which of those readings agree with it. */
type Check = {
  path: string
  found: () => Found<unknown>[]
  agrees: (value: never, hit: Found<unknown>) => boolean
}

function hourAgrees(written: number, hour: number, periods: DayPeriodReading[]): boolean {
  if (written === hour) return true
  const sameFace = written >= 1 && written <= 12 && written % 12 === hour % 12
  return (
    sameFace &&
    (periods.length === 0 || periods.some((r) => hasMinuteIn(r, [hour * 60, (hour + 1) * 60])))
  )
}

const inRange = (low: number, high: number) => (f: Found<number>) => ({
  ...f,
  values: f.values.filter((n) => n >= low && n <= high),
})
const numbersBetween = (finds: Finds, low: number, high: number) => () =>
  finds
    .numbers()
    .map(inRange(low, high))
    .filter((f) => f.values.length > 0)

/** The checks of one expression's own fields, names first so a digit inside a name is not read alone. */
function checksOf(e: TimeExpression, prefix: string, finds: Finds): Check[] {
  const checks: Check[] = []
  const add = <T>(
    key: keyof TimeExpression,
    found: () => Found<T>[],
    agrees: (v: T, hit: Found<unknown>) => boolean,
  ) => {
    if (e[key] !== undefined)
      checks.push({ path: `${prefix}${key}`, found, agrees: agrees as Check['agrees'] })
  }
  const zone = e.zone === undefined ? null : parseZone(e.zone)
  add('zone', finds.zones, (z: string) => zone !== null && sameZone(z, zone))
  add('era', finds.eras, (era: string) => era === e.era)
  add('offset', finds.relative, (r) => e.offset !== undefined && sameOffset(r, e.offset))
  add(
    'relation',
    () =>
      finds
        .relative()
        .map((f) => ({
          ...f,
          values: f.values.filter((r) => r.named && Math.abs(r.count) <= 1),
        }))
        .filter((f) => f.values.length > 0),
    (r) => r.count === (e.relation === 'last' ? -1 : e.relation === 'next' ? 1 : 0),
  )
  add('weekday', finds.weekdays, (w: number) => w === e.weekday)
  e.weekdays?.forEach((day, i) =>
    checks.push({
      path: `${prefix}weekdays.${i}`,
      found: finds.weekdays,
      agrees: ((w: number) => w === day) as Check['agrees'],
    }),
  )
  if (e.duration !== undefined) {
    const duration = e.duration
    add('duration', finds.durations, (pairs) => sameDuration(pairs, duration))
  }
  add('quarter', finds.quarters, (q: number) => q === e.quarter)
  add(
    'daypart',
    finds.periods,
    (r: DayPeriodReading) => !!e.daypart && hasMinuteIn(r, daypartSpan(e.daypart)),
  )
  add(
    'meridiem',
    finds.periods,
    (r: DayPeriodReading) => !!e.meridiem && hasMinuteIn(r, MERIDIEMS[e.meridiem]),
  )
  const year = e.year ?? 0
  add(
    'year',
    finds.numbers,
    (n: number) => n === year || (e.era === undefined && year < 1 && n === 1 - year),
  )
  add('century', numbersBetween(finds, 1, 999), (n: number) => n === e.century)
  add('day', numbersBetween(finds, 1, 31), (n: number) => n === e.day)
  add(
    'month',
    () => [...finds.months(), ...numbersBetween(finds, 1, 12)()],
    (n: number) => n === e.month,
  )
  const hour = e.hour ?? -1
  add('hour', numbersBetween(finds, 0, 24), (n: number, hit) =>
    hourAgrees(n, hour, finds.beside(hit)),
  )
  add('minute', numbersBetween(finds, 0, 59), (n: number) => n === e.minute)
  add('second', numbersBetween(finds, 0, 59), (n: number) => n === e.second)
  return checks
}

/** The tokens readings have been taken from. */
type Taken = Set<number>
function take(hit: Found<unknown>, taken: Taken): void {
  for (let at = hit.from; at < hit.to; at++) taken.add(at)
}
const isFree = (f: Found<unknown>, taken: Taken): boolean => {
  for (let at = f.from; at < f.to; at++) if (taken.has(at)) return false
  return true
}
const OWN_KEYS_SKIPPED = new Set(['type', 'beginPoint', 'endPoint', 'times', 'weekdays'])

type Pick = 'any' | 'first' | 'last'
type Evidence = Map<string, Found<unknown>>
function fieldStatus(
  field: CalendarField,
  written: number | undefined,
  expr: TimeExpression,
  periods: DayPeriodReading[],
): PartStatus {
  if (written === undefined) return 'ungrounded'
  const expected = expr[field]
  const agrees =
    expected !== undefined &&
    (field === 'hour' ? hourAgrees(written, expected, periods) : written === expected)
  return agrees ? 'matched' : 'disagreed'
}

/** Ground a date or clock as a whole and consume its tokens once, even if the proposal disagrees. */
function groundPositions(
  e: TimeExpression,
  fields: readonly CalendarField[],
  found: () => Found<CalendarReading>[],
  beside: Finds['beside'],
  frame: { taken: Taken; pick: Pick; before: number; prefix: string; evidence: Evidence },
): Partial<Record<CalendarField, PartStatus>> {
  const wanted = fields.filter((field) => e[field] !== undefined)
  if (wanted.length === 0) return {}
  const hits = found().filter((f) => f.to <= frame.before && isFree(f, frame.taken))
  const statuses = (hit: Found<CalendarReading>, reading: CalendarReading) => {
    const periods = wanted.includes('hour') ? beside(hit) : []
    return wanted.map((field) => fieldStatus(field, reading[field], e, periods))
  }
  const fits = (hit: Found<CalendarReading>) =>
    hit.values.some((r) => statuses(hit, r).every((part) => part === 'matched'))
  const hit =
    frame.pick === 'last'
      ? hits.at(-1)
      : frame.pick === 'first'
        ? hits[0]
        : (hits.find(fits) ?? hits[0])
  if (!hit) return {}
  const best =
    hit.values.find((r) => statuses(hit, r).every((part) => part === 'matched')) ?? hit.values[0]
  if (!best) return {}
  take(hit, frame.taken)
  const parts = statuses(hit, best)
  for (const field of wanted) frame.evidence.set(`${frame.prefix}${field}`, hit)
  return Object.fromEntries(wanted.map((field, i) => [field, parts[i]]))
}

/** A range may mix a written clock with an hour by itself ("03:05 to 7pm"). */
function rangeClocks(e: TimeExpression, finds: Finds, pick: Pick): Found<CalendarReading>[] {
  const joined = finds.clocks()
  if (pick === 'any' || joined.length === 0) return joined
  const hourOnly = e.minute === undefined && e.second === undefined
  const hours = numbersBetween(finds, 0, 24)()
    .filter((f) => finds.beside(f).length > 0 || (hourOnly && f.values.includes(e.hour ?? -1)))
    .map((f) => ({ ...f, values: f.values.map((hour) => ({ hour })) }))
  return [...joined, ...hours].sort((a, b) => a.from - b.from)
}

const QUALIFIERS = {
  '<': 'LESS_THAN',
  '>': 'MORE_THAN',
  '<=': 'EQUAL_OR_LESS',
  '≤': 'EQUAL_OR_LESS',
  '>=': 'EQUAL_OR_MORE',
  '≥': 'EQUAL_OR_MORE',
  '~': 'APPROX',
  '≈': 'APPROX',
  '±': 'APPROX',
} as const

function qualifierOf(e: TimeExpression, text: string): PartStatus | undefined {
  if (e.type !== 'DURATION') return undefined
  const qualifiers = [...text.matchAll(/<=|>=|[<>≤≥~≈±]/gu)]
  if (qualifiers.length === 0) return e.mod === undefined ? undefined : 'ungrounded'
  return qualifiers.every(([sign]) => QUALIFIERS[sign as keyof typeof QUALIFIERS] === e.mod)
    ? 'matched'
    : 'disagreed'
}

function groundOwn(
  e: TimeExpression,
  prefix: string,
  finds: Finds,
  taken: Taken,
  pick: Pick,
  before: number,
  evidence: Evidence,
): Record<string, PartStatus> {
  const status: Record<string, PartStatus> = {}
  const frame = { taken, pick, before, prefix, evidence }
  for (const [field, part] of Object.entries({
    ...groundPositions(e, DATE_FIELDS, finds.dates, () => [], frame),
    ...groundPositions(e, CLOCK_FIELDS, () => rangeClocks(e, finds, pick), finds.beside, frame),
  }))
    status[`${prefix}${field}`] = part

  const qualifier = qualifierOf(e, finds.text)
  if (qualifier !== undefined) status[`${prefix}mod`] = qualifier
  const checks = checksOf(e, prefix, finds).filter(({ path }) => status[path] === undefined)
  let offset: Found<unknown> | undefined
  for (const check of checks) {
    // A named phrase can give both the count and its direction ("next week").
    const shares = check.path === `${prefix}relation` && offset
    const agrees = (f: Found<unknown>) => f.values.some((v) => check.agrees(v as never, f))
    // A range's individual day (or bare hour) belongs to its side before its value is compared.
    const ordered =
      pick !== 'any' && (check.path === `${prefix}day` || check.path === `${prefix}hour`)
    const hits = check.found().filter((f) => {
      const same = shares && f.from === shares.from && f.to === shares.to
      return (same || isFree(f, taken)) && f.to <= before && (ordered || agrees(f))
    })
    const hit = pick === 'last' ? hits.at(-1) : hits[0]
    if (!hit) continue
    take(hit, taken)
    evidence.set(check.path, hit)
    if (check.path === `${prefix}offset`) offset = hit
    status[check.path] = agrees(hit) ? 'matched' : 'disagreed'
  }
  for (const check of checks) {
    const shares = check.path === `${prefix}relation` && offset
    status[check.path] ??= check
      .found()
      .some((f) => isFree(f, taken) || (shares && f.from === shares.from && f.to === shares.to))
      ? 'disagreed'
      : 'ungrounded'
  }
  for (const [key, value] of Object.entries(e))
    if (value !== undefined && !OWN_KEYS_SKIPPED.has(key))
      status[`${prefix}${key}`] ??= 'ungrounded'
  return status
}

/** Evidence for a shared field can sit on either side of the range. */
function sharedBetween(begin: TimeExpression, end: TimeExpression): string[] {
  const canFill = (
    target: TimeExpression,
    source: TimeExpression,
    key: Exclude<keyof TimeExpression, 'type'>,
  ) => {
    const omitted = { ...target }
    delete omitted[key]
    return source[key] !== undefined && inheritRangeEnd(omitted, source)[key] === source[key]
  }
  const fields = new Set([...Object.keys(begin), ...Object.keys(end)]) as Set<keyof TimeExpression>
  return [...fields].filter((key) => {
    if (key === 'type') return false
    const a = begin[key]
    const b = end[key]
    const equal =
      a === undefined ||
      b === undefined ||
      a === b ||
      (key === 'zone' && typeof a === 'string' && typeof b === 'string' && sameZone(a, b))
    return equal && (canFill(begin, end, key) || canFill(end, begin, key))
  })
}

/** The ordered tokens attributed to the end, excluding spans used only by shared fields. */
function endLimit(prefix: string, shared: Set<string>, evidence: Evidence, before: number): number {
  let limit = before
  for (const [path, hit] of evidence)
    if (path.startsWith(prefix) && !shared.has(path.slice(prefix.length)))
      limit = Math.min(limit, hit.from)
  return limit
}

/** A range end can share a field whose value the other end has no evidence of its own for. */
function shareEvidence(
  parts: Record<string, PartStatus>,
  prefix: string,
  shared: Set<string>,
): void {
  for (const field of shared) {
    const begin = `${prefix}beginPoint.${field}`
    const end = `${prefix}endPoint.${field}`
    if (parts[begin] === 'matched' && parts[end] === 'ungrounded') parts[end] = 'matched'
    if (parts[end] === 'matched' && parts[begin] === 'ungrounded') parts[begin] = 'matched'
  }
}

/** Ground the range ends in order and allow coarser evidence to be shared. */
function ground(
  e: TimeExpression,
  prefix: string,
  finds: Finds,
  taken: Taken,
  pick: Pick,
  before: number,
  evidence: Evidence,
): Record<string, PartStatus> {
  const parts = groundOwn(e, prefix, finds, taken, pick, before, evidence)
  const shared = new Set(e.beginPoint && e.endPoint ? sharedBetween(e.beginPoint, e.endPoint) : [])
  let limit = before
  if (e.endPoint) {
    const end = `${prefix}endPoint.`
    Object.assign(parts, ground(e.endPoint, end, finds, taken, 'last', before, evidence))
    limit = endLimit(end, shared, evidence, before)
  }
  if (e.beginPoint)
    Object.assign(
      parts,
      ground(e.beginPoint, `${prefix}beginPoint.`, finds, taken, 'first', limit, evidence),
    )
  shareEvidence(parts, prefix, shared)
  e.times?.forEach((time, i) =>
    Object.assign(
      parts,
      ground(time, `${prefix}times.${i}.`, finds, taken, 'any', before, evidence),
    ),
  )
  return parts
}

/** Every populated path of an expression, each ungrounded: what a text that cannot be read bears out. */
function ungroundedOf(e: TimeExpression, prefix = ''): Record<string, PartStatus> {
  const parts: Record<string, PartStatus> = {}
  for (const [key, value] of Object.entries(e)) {
    if (value === undefined || key === 'type') continue
    if (key === 'beginPoint' || key === 'endPoint')
      Object.assign(parts, ungroundedOf(value as TimeExpression, `${prefix}${key}.`))
    else if (key === 'times')
      (value as TimeExpression[]).forEach((time, i) =>
        Object.assign(parts, ungroundedOf(time, `${prefix}times.${i}.`)),
      )
    else if (key === 'weekdays')
      (value as number[]).forEach((_, i) => (parts[`${prefix}weekdays.${i}`] = 'ungrounded'))
    else parts[`${prefix}${key}`] = 'ungrounded'
  }
  return parts
}

/**
 * How the text bears out each populated field of `expr`, by the language-generic readers in `locales`:
 * matched, ungrounded (nothing in the text says it) or disagreed (the text says another); never throws.
 */
export function validateTimeExpression(
  expr: TimeExpression,
  text: string,
  locales: readonly string[],
): TimeGrounding {
  let parts: Record<string, PartStatus>
  try {
    parts = ground(
      expr,
      '',
      createFinds(text, locales, expr.beginPoint !== undefined && expr.endPoint !== undefined),
      new Set(),
      'any',
      Infinity,
      new Map(),
    )
  } catch {
    parts = ungroundedOf(expr)
  }
  const pathsWith = (status: PartStatus) =>
    Object.keys(parts)
      .filter((path) => parts[path] === status)
      .sort()
  return {
    parts,
    matched: pathsWith('matched'),
    ungrounded: pathsWith('ungrounded'),
    disagreed: pathsWith('disagreed'),
  }
}
