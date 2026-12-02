import { Temporal } from 'temporal-polyfill'
import {
  addCalendarDuration,
  expandRecurrence,
  PRECISIONS,
  rawSpan,
  effectiveSpan,
  toPoint,
} from '@laros/metior/time'
import type { Instant, Recurrence } from '@laros/metior/time'
import { checkRows, type Miss } from './rows.ts'

const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })
const ZONES = ['Europe/Madrid', 'America/New_York', 'America/Santiago', 'Australia/Lord_Howe']
const SOURCE = 'IANA tz database via Temporal (getTimeZoneTransition); RFC 5545 § 3.3.5, § 3.3.10'

type Change = { key: string; zone: string; at: number; offBefore: number; offAfter: number }
const changes: Change[] = ZONES.flatMap((zone) => {
  const out: Change[] = []
  let z = Temporal.ZonedDateTime.from(`2024-01-01T00:00[${zone}]`)
  for (;;) {
    const next = z.getTimeZoneTransition('next')
    if (!next || next.year >= 2029) break
    const before = next.subtract({ nanoseconds: 1 })
    out.push({
      key: `${zone} ${next.toPlainDate().toString()}`,
      zone,
      at: Math.floor(next.epochMilliseconds / 1000),
      offBefore: before.offsetNanoseconds / 1e9,
      offAfter: next.offsetNanoseconds / 1e9,
    })
    z = next
  }
  return out
})

const inst = (sec: number): Instant => ({ sec: BigInt(sec), ns: 0 })
const utcText = (sec: number): string =>
  new Date(sec * 1000)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d+Z$/, 'Z')
const wallText = (localSec: number): string => new Date(localSec * 1000).toISOString().slice(0, 16)
const secOf = (i: Instant): number => Number(i.sec)

const plan = (zone: string, start: string, rule: string): Recurrence => ({
  kind: 'recurrence',
  rule,
  start: { kind: 'point', at: start, precision: 'minute', zone },
})
const expand = (rec: Recurrence, from: number, to: number): number[] =>
  expandRecurrence(rec, { start: inst(from), end: inst(to) }).map((o) => secOf(o.start))

checkRows(
  'iana-clock-changes',
  changes,
  (c) => c.key,
  [
    'Europe/Madrid 2026-03-29',
    'Europe/Madrid 2026-10-25',
    'America/New_York 2026-03-08',
    'America/New_York 2026-11-01',
    'America/Santiago 2026-09-06',
    'America/Santiago 2026-04-04',
    'Australia/Lord_Howe 2026-10-04',
    'Australia/Lord_Howe 2026-04-05',
  ],
  (c) => {
    // 1. toPoint holds its instant at every precision; 2. PT1H adds 3,600 s, in 15-minute steps around the change
    for (let t = c.at - 6 * 3600; t <= c.at + 6 * 3600; t += 900) {
      for (const precision of PRECISIONS) {
        const p = toPoint(inst(t), precision, c.zone)
        const span = effectiveSpan(p)
        const ns = (x: Instant) => x.sec * 1_000_000_000n + BigInt(x.ns)
        const inside =
          span.start !== null &&
          span.end !== null &&
          ns(span.start) <= BigInt(t) * 1_000_000_000n &&
          BigInt(t) * 1_000_000_000n < ns(span.end)
        if (!inside)
          return miss(`${precision} point holding ${t}`, JSON.stringify(p), `${SOURCE}: ${c.key}`)
      }
      const minute = toPoint(inst(t), 'minute', c.zone)
      const plus = addCalendarDuration(minute, 'PT1H')
      const start = rawSpan(plus).start
      if (!start || start.sec !== BigInt(t + 3600))
        return miss(
          `${t + 3600}`,
          String(start?.sec),
          `RFC 5545 § 3.3.6 (an hour is exact time): ${c.key}`,
        )
    }

    // 3. a daily plan in the gap or the repeated stretch: placed as RFC 5545 § 3.3.5 and erratum 4271 say, bounded by UNTIL exactly
    const gap = c.offAfter - c.offBefore
    const planLocal = gap > 0 ? c.at + c.offBefore + gap / 2 : c.at + c.offAfter + -gap / 2
    const wanted = gap > 0 ? c.at + gap / 2 : c.at - -gap / 2
    const start = wallText(planLocal - 2 * 86400)
    const daily = plan(c.zone, start, 'FREQ=DAILY')
    const day = expand(daily, c.at - 30 * 3600, c.at + 30 * 3600)
    const onDay = day.filter((x) => Math.abs(x - wanted) < 3 * 3600)
    if (onDay.length !== 1 || onDay[0] !== wanted) {
      return miss(
        `one occurrence at ${wanted} (${gap > 0 ? 'the same time after the gap' : 'the first pass, once'})`,
        JSON.stringify(onDay),
        `RFC 5545 § 3.3.10 with erratum 4271: ${c.key}`,
      )
    }
    const unbounded = expand(daily, c.at - 4 * 86400, c.at + 4 * 86400)
    for (let u = c.at - 30 * 3600; u <= c.at + 30 * 3600; u += 900) {
      const bounded = expand(
        plan(c.zone, start, `FREQ=DAILY;UNTIL=${utcText(u)}`),
        c.at - 4 * 86400,
        c.at + 4 * 86400,
      )
      const want = unbounded.filter((x) => x <= u)
      if (JSON.stringify(bounded) !== JSON.stringify(want)) {
        return miss(
          `${want.length} occurrences up to ${utcText(u)}`,
          `${bounded.length}`,
          `RFC 5545 § 3.3.10 (UNTIL bounds each instance, inclusive): ${c.key}`,
        )
      }
    }

    // 4. HOURLY;COUNT=n gives n distinct instants across the change
    for (const n of [3, 4, 6]) {
      const hourly = expand(
        plan(c.zone, wallText(c.at + c.offBefore - 2 * 3600), `FREQ=HOURLY;COUNT=${n}`),
        c.at - 10 * 3600,
        c.at + 10 * 3600,
      )
      if (hourly.length !== n || new Set(hourly).size !== n)
        return miss(
          `${n} distinct instants`,
          JSON.stringify(hourly),
          `RFC 5545 § 3.3.10 (COUNT counts distinct instants): ${c.key}`,
        )
    }
    return null
  },
)
