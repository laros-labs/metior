import { createNameReader } from './names.ts'

export type DayPeriodKind = 'meridiem' | 'period'
/** A part of the day in minutes from midnight, start inclusive and end exclusive; a start after its end wraps past midnight. */
export type DayPeriodReading = { kind: DayPeriodKind; startMinute: number; endMinute: number }

const MINUTES_PER_DAY = 1440
/**
 * The minutes where CLDR's day periods can change: every hour, and one minute past midnight and noon,
 * where "midnight" and "noon" give way. Sorted, each standing for the minutes up to the next.
 */
const PROBES = [
  ...Array.from({ length: 13 }, (_, h) => h * 60),
  1,
  721,
  ...Array.from({ length: 11 }, (_, h) => (h + 13) * 60),
].sort((a, b) => a - b)
const STYLES = ['long', 'short', 'narrow'] as const

const dayPeriodAt = (format: Intl.DateTimeFormat, minute: number): string | undefined =>
  format
    .formatToParts(Date.UTC(2026, 0, 15, Math.floor(minute / 60), minute % 60))
    .find((part) => part.type === 'dayPeriod')?.value

/** The spans of minutes where a format writes each name: runs of probes, a run through midnight joined into one that wraps. */
function spansOf(names: readonly (string | undefined)[]): Map<string, [number, number][]> {
  const spans = new Map<string, [number, number][]>()
  for (const [i, name] of names.entries()) {
    if (name === undefined) continue
    const start = PROBES[i] ?? 0
    const end = PROBES[i + 1] ?? MINUTES_PER_DAY
    const runs = spans.get(name) ?? []
    const last = runs.at(-1)
    if (last && last[1] === start) last[1] = end
    else runs.push([start, end])
    spans.set(name, runs)
  }
  for (const runs of spans.values()) {
    const first = runs[0]
    const last = runs.at(-1)
    if (runs.length > 1 && first && last && first[0] === 0 && last[1] === MINUTES_PER_DAY) {
      runs.shift()
      last[1] = first[1]
    }
  }
  return spans
}

function* entriesOf(
  kind: DayPeriodKind,
  spans: Map<string, [number, number][]>,
  only?: (name: string) => boolean,
): Generator<[string, string]> {
  for (const [name, runs] of spans)
    if (!only || only(name))
      for (const [start, end] of runs) yield [name, `${kind}|${start}|${end}`]
}

/**
 * The day periods of a locale with their minutes: each style's names in the `h:mm` form, a name written
 * only standing alone with the minutes where it stands, and the 12-hour clock's meridiems.
 */
function* dayPeriodNames(locale: string): Generator<[string, string]> {
  const base = { timeZone: 'UTC', calendar: 'gregory' } as const
  for (const dayPeriod of STYLES) {
    const clock = new Intl.DateTimeFormat(locale, {
      ...base,
      hour: 'numeric',
      minute: '2-digit',
      hourCycle: 'h12',
      dayPeriod,
    })
    const alone = new Intl.DateTimeFormat(locale, { ...base, dayPeriod })
    const written = spansOf(PROBES.map((m) => dayPeriodAt(clock, m)))
    yield* entriesOf('period', written)
    const standing = spansOf(PROBES.map((m) => dayPeriodAt(alone, m)))
    yield* entriesOf('period', standing, (name) => !written.has(name))
  }
  const meridiem = new Intl.DateTimeFormat(locale, { ...base, hour: 'numeric', hourCycle: 'h12' })
  yield* entriesOf('meridiem', spansOf(PROBES.map((m) => dayPeriodAt(meridiem, m))))
}

const readPeriodNames: (text: string, locales: readonly string[]) => string[] = createNameReader(
  Intl.DateTimeFormat,
  dayPeriodNames,
)

/**
 * Every part of the day or meridiem the text can be in one of the locales, by Intl.DateTimeFormat's own
 * names; sorted by kind, start and end, never one picked.
 */
export function readDayPeriod(text: string, locales: readonly string[]): DayPeriodReading[] {
  return readPeriodNames(text, locales)
    .map((key) => {
      const [kind, start, end] = key.split('|')
      return {
        kind: kind === 'meridiem' ? 'meridiem' : 'period',
        startMinute: Number(start),
        endMinute: Number(end),
      } satisfies DayPeriodReading
    })
    .sort(
      (a, b) =>
        (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
        a.startMinute - b.startMinute ||
        a.endMinute - b.endMinute,
    )
}
