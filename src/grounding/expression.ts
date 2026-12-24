import {
  inheritRangeEnd,
  parseZone,
  rawSpan,
  sameZone,
  settleByDaypart,
  type Daypart,
  type TimeExpression,
} from '../time/index.ts'
import { validateTimeExprGroundingHour } from '../metior.rules.canon.ts'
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
import { readRelativeTime, rejectCalendarOnRelative } from './relative.ts'
import { localesOf } from './names.ts'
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

/** Whether any supplied locale writes bare hours on a 12-hour clock (`h11` or `h12`). */
function supports12HourClock(locales: readonly string[]): boolean {
  for (const locale of localesOf(locales, Intl.DateTimeFormat)) {
    const cycle = new Intl.DateTimeFormat(locale, { hour: 'numeric' }).resolvedOptions().hourCycle
    if (cycle === 'h11' || cycle === 'h12') return true
  }
  return false
}

const hourRange = (hour: number, minute?: number): Span => {
  const h = hour === 24 ? 0 : hour
  return minute === undefined ? [h * 60, (h + 1) * 60] : [h * 60 + minute, h * 60 + minute + 1]
}

/** The readers of one text, each run once when a field first needs it. */
function createFinds(text: string, locales: readonly string[], isRange: boolean) {
  const tokens = tokensOf(text, locales)
  const allowBare12h = supports12HourClock(locales)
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
  const touches = (a: Found<unknown>, b: Found<unknown>): boolean => {
    const [left, right] = a.to <= b.from ? [a, b] : [b, a]
    if (left.to > right.from) return false
    const gap = text.slice(tokens[left.to - 1]?.end, tokens[right.from]?.start)
    return /^[\s\p{Bidi_Control}]*$/u.test(gap)
  }
  const disjointFrom = (a: Found<unknown>, others: readonly Found<unknown>[]): boolean =>
    others.every((b) => a.to <= b.from || b.to <= a.from)
  const dates = once('dates', () => findCalendarFields(text, tokens, locales, false))
  const rawClocks = once('rawClocks', () =>
    findCalendarFields(text, tokens, locales, true).filter((clock) => disjointFrom(clock, dates())),
  )
  const isRealOffset = (hit: Found<string>): boolean => {
    const signed = hit.values.find((z) => /^[+-]/u.test(z))
    if (signed === undefined) return true
    const start = tokens[hit.from]?.start
    if (start === undefined || !/\p{Nd}$/u.test(text.slice(0, start))) return true
    if (isRange && signed.startsWith('-')) return false
    return rawClocks().some((c) => c.to === hit.from)
  }
  const zones = once('zones', () =>
    findAll(text, tokens, (w) => [readZone(w)].filter((z) => z !== null)).filter(
      (hit) => disjointFrom(hit, dates()) && isRealOffset(hit),
    ),
  )
  const offsets = once('offsets', () =>
    zones().filter((hit) => hit.values.some((zone) => /^[+-]/u.test(zone))),
  )
  const clocks = once('clocks', () => rawClocks().filter((clock) => disjointFrom(clock, offsets())))
  const numbers = once('numbers', () => {
    const occupied = new Set<number>()
    for (const hit of [...dates(), ...clocks(), ...offsets()]) take(hit, occupied)
    return findNumbers(text, tokens).filter((hit) => isFree(hit, occupied))
  })
  const periods = once('periods', by(readDayPeriod))
  return {
    allowBare12h,
    numbers,
    dates,
    clocks,
    text,
    touches,
    beside: (hit: Found<unknown>) =>
      periods()
        .filter((period) => touches(period, hit))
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
  ordered?: boolean
  partnerAgrees?: (value: never, hit: Found<unknown>) => boolean
}

function resolvedHourOf(hour: number, meridiem?: 'am' | 'pm', daypart?: Daypart): number | null {
  if (meridiem !== undefined) {
    if (hour < 1 || hour > 12) return null
    return (hour % 12) + (meridiem === 'pm' ? 12 : 0)
  }
  return daypart === undefined ? hour : settleByDaypart(hour, daypart)
}

const same12h = (w: number, r: number) => w === r || (w >= 1 && w <= 12 && w % 12 === r % 12)

function hourAgrees(
  written: number,
  hour: number,
  meridiem: 'am' | 'pm' | undefined,
  daypart: Daypart | undefined,
  periods: DayPeriodReading[],
  allowBare12h: boolean,
): boolean {
  const resolved = resolvedHourOf(hour, meridiem, daypart)
  if (resolved === null) return false
  const rule = validateTimeExprGroundingHour(periods.length > 0, allowBare12h)
  if (rule === 'bare_24h_locale') return written === resolved
  if (rule === 'bare_12h_locale') return same12h(written, resolved)
  return same12h(written, resolved) && periods.some((r) => hasMinuteIn(r, hourRange(resolved)))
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
function checksOf(
  e: TimeExpression,
  prefix: string,
  finds: Finds,
  partner?: TimeExpression,
): Check[] {
  const checks: Check[] = []
  const add = <T>(
    key: keyof TimeExpression,
    found: () => Found<T>[],
    agrees: (v: T, hit: Found<unknown>) => boolean,
    ordered = true,
    partnerAgrees?: (v: T, hit: Found<unknown>) => boolean,
  ) => {
    if (e[key] !== undefined)
      checks.push({
        path: `${prefix}${key}`,
        found,
        agrees: agrees as Check['agrees'],
        ordered,
        ...(partnerAgrees && { partnerAgrees: partnerAgrees as Check['agrees'] }),
      })
  }
  const zone = e.zone === undefined ? null : parseZone(e.zone)
  const pZone = partner?.zone === undefined ? null : parseZone(partner.zone)
  add(
    'zone',
    finds.zones,
    (z: string) => zone !== null && sameZone(z, zone),
    true,
    (z: string) => pZone !== null && sameZone(z, pZone),
  )
  add(
    'era',
    finds.eras,
    (era: string) => era === e.era,
    true,
    (era: string) => era === partner?.era,
  )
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
  add(
    'weekday',
    finds.weekdays,
    (w: number) => w === e.weekday,
    true,
    (w: number) => w === partner?.weekday,
  )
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
  add(
    'quarter',
    finds.quarters,
    (q: number) => q === e.quarter,
    true,
    (q: number) => q === partner?.quarter,
  )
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
  const hasFinerNum =
    e.day !== undefined || e.hour !== undefined || e.minute !== undefined || e.second !== undefined
  add(
    'year',
    () =>
      hasFinerNum
        ? finds
            .numbers()
            .map(inRange(60, Infinity))
            .filter((f) => f.values.length > 0)
        : finds.numbers(),
    (n: number) => n === year || (e.era === undefined && year < 1 && n === 1 - year),
    true,
    (n: number) =>
      partner?.year !== undefined &&
      (n === partner.year ||
        (partner.era === undefined && partner.year < 1 && n === 1 - partner.year)),
  )
  add('century', numbersBetween(finds, 1, 999), (n: number) => n === e.century, false)
  add(
    'day',
    numbersBetween(finds, 1, 31),
    (n: number) => n === e.day,
    true,
    (n: number) => n === partner?.day,
  )
  add(
    'month',
    () => (finds.months().length > 0 ? finds.months() : numbersBetween(finds, 1, 12)()),
    (n: number) => n === e.month,
    finds.months().length > 0 || (e.day === undefined && e.year === undefined),
    (n: number) => n === partner?.month,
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
  allowBare12h: boolean,
): PartStatus {
  if (written === undefined) return 'ungrounded'
  const expected = expr[field]
  const agrees =
    expected !== undefined &&
    (field === 'hour'
      ? hourAgrees(written, expected, expr.meridiem, expr.daypart, periods, allowBare12h)
      : written === expected)
  return agrees ? 'matched' : 'disagreed'
}

/** Ground a date or clock as a whole and consume its tokens once, even if the proposal disagrees. */
function groundPositions(
  e: TimeExpression,
  fields: readonly CalendarField[],
  found: () => Found<CalendarReading>[],
  finds: Finds,
  frame: { taken: Taken; pick: Pick; before: number; prefix: string; evidence: Evidence },
): Partial<Record<CalendarField, PartStatus>> {
  const wanted = fields.filter((field) => e[field] !== undefined)
  if (wanted.length === 0) return {}
  let hits = found().filter((f) => f.to <= frame.before && isFree(f, frame.taken))
  if (frame.pick === 'last' && fields === DATE_FIELDS) {
    const months = finds.months().filter((m) => m.to <= frame.before && isFree(m, frame.taken))
    hits = hits.filter((h) => !months.some((m) => m.from >= h.to))
  }
  const statuses = (hit: Found<CalendarReading>, reading: CalendarReading) => {
    const periods = wanted.includes('hour') ? finds.beside(hit) : []
    return wanted.map((field) => fieldStatus(field, reading[field], e, periods, finds.allowBare12h))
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
  const resolvedHour =
    e.hour === undefined ? -1 : (resolvedHourOf(e.hour, e.meridiem, e.daypart) ?? -1)
  const hours = numbersBetween(finds, 0, 24)()
    .filter((f) => finds.beside(f).length > 0 || (hourOnly && f.values.includes(resolvedHour)))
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

type HourChoice =
  | { kind: 'digit'; hit: Found<number> }
  | { kind: 'period'; hit: Found<DayPeriodReading> }

function hourChoices(
  finds: Finds,
  taken: Taken,
  before: number,
  periodHits: readonly Found<unknown>[],
): {
  digits: Found<number>[]
  standalone: Found<DayPeriodReading>[]
  allPeriods: Found<DayPeriodReading>[]
} {
  const digits = numbersBetween(finds, 0, 24)().filter((f) => f.to <= before && isFree(f, taken))
  const shared = (p: Found<unknown>): boolean =>
    isFree(p, taken) || periodHits.some((s) => s.from === p.from && s.to === p.to)
  const allPeriods = finds.periods().filter((p) => p.to <= before && shared(p))
  const freeClocks = finds.clocks().filter((c) => isFree(c, taken))
  const standalone = allPeriods.filter(
    (p) => !digits.some((d) => finds.touches(p, d)) && !freeClocks.some((c) => finds.touches(p, c)),
  )
  return { digits, standalone, allPeriods }
}

function groundHour(
  e: TimeExpression,
  prefix: string,
  finds: Finds,
  taken: Taken,
  pick: Pick,
  before: number,
  evidence: Evidence,
  periodHits: readonly Found<unknown>[],
): PartStatus {
  const hour = e.hour as number
  const resolved = resolvedHourOf(hour, e.meridiem, e.daypart)
  const span = resolved === null ? null : hourRange(resolved, e.minute)
  const matches = (c: HourChoice): boolean =>
    c.kind === 'digit'
      ? c.hit.values.some((n) =>
          hourAgrees(n, hour, e.meridiem, e.daypart, finds.beside(c.hit), finds.allowBare12h),
        )
      : span !== null && c.hit.values.some((r) => hasMinuteIn(r, span))
  const { digits, standalone, allPeriods } = hourChoices(finds, taken, before, periodHits)
  const digitItems: HourChoice[] = digits.map((hit) => ({ kind: 'digit', hit }))
  const standaloneItems: HourChoice[] = standalone.map((hit) => ({ kind: 'period', hit }))
  const periodItems: HourChoice[] = allPeriods.map((hit) => ({ kind: 'period', hit }))
  let chosen: HourChoice | undefined
  if (pick !== 'any') {
    const ordered = [...digitItems, ...standaloneItems].sort((a, b) => a.hit.from - b.hit.from)
    const list = ordered.length > 0 ? ordered : periodItems
    chosen = pick === 'last' ? list.at(-1) : list[0]
  } else if (digits.length > 0) {
    chosen = digitItems.find(matches) ?? standaloneItems.find(matches) ?? digitItems[0]
  } else {
    chosen = periodItems.find(matches) ?? periodItems[0]
  }
  if (!chosen) {
    const anyDigit = numbersBetween(finds, 0, 24)().some((f) => isFree(f, taken))
    const anyPeriod = finds
      .periods()
      .some((p) => isFree(p, taken) || periodHits.some((s) => s.from === p.from && s.to === p.to))
    return anyDigit || anyPeriod ? 'disagreed' : 'ungrounded'
  }
  take(chosen.hit, taken)
  evidence.set(`${prefix}hour`, chosen.hit)
  return matches(chosen) ? 'matched' : 'disagreed'
}

type RangeContext = { shared: Set<string>; partner?: TimeExpression }

function shouldDeferSingle(
  check: Check,
  hits: readonly Found<unknown>[],
  agrees: (f: Found<unknown>) => boolean,
  finds: Finds,
  taken: Taken,
  range?: RangeContext,
): boolean {
  if (!range || hits.length !== 1 || !check.partnerAgrees) return false
  const field = check.path.split('.').at(-1) ?? ''
  if (range.shared.has(field)) return false
  const [only] = hits
  if (!only || agrees(only)) return false
  if (!only.values.some((v) => check.partnerAgrees?.(v as never, only))) return false
  const firstFreeNum = finds.numbers().find((f) => isFree(f, taken))
  return firstFreeNum === undefined || only.from <= firstFreeNum.from
}

function groundOwn(
  e: TimeExpression,
  prefix: string,
  finds: Finds,
  taken: Taken,
  pick: Pick,
  before: number,
  evidence: Evidence,
  range?: RangeContext,
): Record<string, PartStatus> {
  const status: Record<string, PartStatus> = {}
  const frame = { taken, pick, before, prefix, evidence }
  for (const [field, part] of Object.entries({
    ...groundPositions(e, DATE_FIELDS, finds.dates, finds, frame),
    ...groundPositions(e, CLOCK_FIELDS, () => rangeClocks(e, finds, pick), finds, frame),
  }))
    status[`${prefix}${field}`] = part

  const qualifier = qualifierOf(e, finds.text)
  if (qualifier !== undefined) status[`${prefix}mod`] = qualifier
  const isClockTail = (path: string): boolean =>
    path === `${prefix}minute` || path === `${prefix}second`
  const checks = checksOf(e, prefix, finds, range?.partner).filter(
    ({ path }) => status[path] === undefined,
  )
  let offset: Found<unknown> | undefined
  const periodHits: Found<unknown>[] = []
  const runChecks = (list: readonly Check[]): void => {
    for (const check of list) {
      // A named phrase can give both the count and its direction ("next week").
      const shares = check.path === `${prefix}relation` && offset
      const agrees = (f: Found<unknown>) => f.values.some((v) => check.agrees(v as never, f))
      const ordered = pick !== 'any' && check.ordered === true
      const hits = check.found().filter((f) => {
        const same = shares && f.from === shares.from && f.to === shares.to
        return (same || isFree(f, taken)) && f.to <= before && (ordered || agrees(f))
      })
      if (pick === 'last' && ordered && shouldDeferSingle(check, hits, agrees, finds, taken, range))
        continue
      const hit = pick === 'last' ? hits.at(-1) : hits[0]
      if (!hit) continue
      take(hit, taken)
      evidence.set(check.path, hit)
      if (check.path === `${prefix}offset`) offset = hit
      if (check.path === `${prefix}daypart` || check.path === `${prefix}meridiem`)
        periodHits.push(hit)
      status[check.path] = agrees(hit) ? 'matched' : 'disagreed'
    }
  }
  runChecks(checks.filter((c) => !isClockTail(c.path)))
  if (e.hour !== undefined && status[`${prefix}hour`] === undefined)
    status[`${prefix}hour`] = groundHour(
      e,
      prefix,
      finds,
      taken,
      pick,
      before,
      evidence,
      periodHits,
    )
  runChecks(checks.filter((c) => isClockTail(c.path)))
  for (const check of checks) {
    const shares = check.path === `${prefix}relation` && offset
    status[check.path] ??= check
      .found()
      .some((f) => isFree(f, taken) || (shares && f.from === shares.from && f.to === shares.to))
      ? 'disagreed'
      : 'ungrounded'
  }
  for (const [k, v] of Object.entries(e))
    if (v !== undefined && !OWN_KEYS_SKIPPED.has(k)) status[`${prefix}${k}`] ??= 'ungrounded'
  const freeRel = !e.offset && !e.relation && finds.relative().some((f) => isFree(f, taken))
  return rejectCalendarOnRelative(freeRel, prefix, status)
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
    if (parts[begin] !== 'ungrounded' && parts[end] === 'ungrounded')
      parts[end] = parts[begin] as PartStatus
    if (parts[end] !== 'ungrounded' && parts[begin] === 'ungrounded')
      parts[begin] = parts[end] as PartStatus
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
  range?: RangeContext,
): Record<string, PartStatus> {
  const parts = groundOwn(e, prefix, finds, taken, pick, before, evidence, range)
  const shared = new Set(e.beginPoint && e.endPoint ? sharedBetween(e.beginPoint, e.endPoint) : [])
  let limit = before
  if (e.endPoint) {
    const end = `${prefix}endPoint.`
    Object.assign(
      parts,
      ground(e.endPoint, end, finds, taken, 'last', before, evidence, {
        shared,
        partner: e.beginPoint,
      }),
    )
    limit = endLimit(end, shared, evidence, before)
  }
  if (e.beginPoint)
    Object.assign(
      parts,
      ground(e.beginPoint, `${prefix}beginPoint.`, finds, taken, 'first', limit, evidence, {
        shared,
        partner: e.endPoint,
      }),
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
  const pathsWith = (s: PartStatus) =>
    Object.keys(parts)
      .filter((p) => parts[p] === s)
      .sort()
  return {
    parts,
    matched: pathsWith('matched'),
    ungrounded: pathsWith('ungrounded'),
    disagreed: pathsWith('disagreed'),
  }
}
