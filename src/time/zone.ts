import { Temporal } from 'temporal-polyfill'
import { sameZoneRule } from '../metior.rules.canon.ts'
import type { ZoneKind } from '../metior.types.canon.ts'
import { padNumber } from './calendar.ts'
import { refuse } from './errors.ts'

// Source: https://www.loc.gov/standards/datetime/ (Level 0: "Z", a "timeshift in hours (only)" and "in hours and minutes")
const OFFSET = /^(?:[Zz]|([+-])(\d{2})(?::?(\d{2}))?)$/
const MAX_OFFSET_MINUTES = 14 * 60
/** No IANA name is this long, so a longer text is refused before Temporal reads it. */
const MAX_ZONE_LENGTH = 64

/**
 * The one UTC offset grammar wherever a time's text holds one: `Z`, `±hh` and `±hh:mm`, which EDTF
 * allows, and `±hhmm`, ISO 8601's basic form, which Temporal reads; up to ±14:00. Minutes east of
 * UTC, or null when the text is not one.
 */
export function parseOffset(text: string): number | null {
  const parts = typeof text === 'string' ? OFFSET.exec(text) : null
  if (!parts) return null
  const [, sign, hours, minutes = '00'] = parts
  if (hours === undefined) return 0
  const total = Number(hours) * 60 + Number(minutes)
  if (Number(minutes) > 59 || total > MAX_OFFSET_MINUTES) return null
  return sign === '-' ? -total : total
}

/** An offset as `±hh:mm`, the form EDTF and ISO 8601 both write. */
export const formatOffset = (minutes: number): string =>
  `${minutes < 0 ? '-' : '+'}${padNumber(Math.floor(Math.abs(minutes) / 60))}:${padNumber(Math.abs(minutes) % 60)}`

/** Whether a zone is a fixed offset rather than an IANA name. */
export const isOffset = (zone: string): boolean => parseOffset(zone) !== null

/** The zone in Temporal's casing ("us/eastern" is "US/Eastern", never moved to its canonical zone), or a fixed offset; null else. */
export function parseZone(zone: string): string | null {
  if (typeof zone !== 'string' || zone.length > MAX_ZONE_LENGTH) return null
  const offset = parseOffset(zone)
  if (offset !== null) return formatOffset(offset)
  if (zone.startsWith('+') || zone.startsWith('-')) return null
  try {
    // Source: https://tc39.es/proposal-temporal/docs/zoneddatetime.html#timeZoneId (the identifier as the caller cased it in the IANA database)
    return new Temporal.ZonedDateTime(0n, zone).timeZoneId
  } catch {
    return null
  }
}

/** An IANA name the host knows, an alias included, or a fixed offset "±hh:mm" up to ±14:00. */
export const isZone = (zone: string): boolean => parseZone(zone) !== null

/** The zone in Temporal's casing, or `invalid_zone`. */
export const parseKnownZone = (zone: string): string => parseZone(zone) ?? refuse('invalid_zone')

function zoneSpec(zone: string): {
  kind: ZoneKind
  zdt?: Temporal.ZonedDateTime
  offset: number
} {
  const parsed = parseZone(zone)
  if (parsed === null) return { kind: 'invalid', offset: 0 }
  const zdt = new Temporal.ZonedDateTime(0n, parsed)
  if (isOffset(parsed)) return { kind: 'fixed_offset', zdt, offset: zdt.offsetNanoseconds }
  const fixed =
    zdt.getTimeZoneTransition('previous') == null && zdt.getTimeZoneTransition('next') == null
  return {
    kind: fixed ? 'iana_fixed' : 'iana_dst',
    zdt,
    offset: fixed ? zdt.offsetNanoseconds : 0,
  }
}

/** Whether two valid zone names identify the same IANA zone, fixed offset, or a constant-offset IANA zone and its offset. */
export function sameZone(a: string, b: string): boolean {
  const za = zoneSpec(a)
  const zb = zoneSpec(b)
  return sameZoneRule(
    za.kind,
    zb.kind,
    za.zdt !== undefined && zb.zdt !== undefined && za.zdt.equals(zb.zdt),
    za.offset,
    zb.offset,
  )
}
