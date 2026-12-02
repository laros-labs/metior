import { parseZone } from '../time/index.ts'

/** The areas whose zones' last parts are cities, in Intl's order; other areas' ("Pacific/Auckland", "Indian/Christmas") are read only in full. */
const CITY_AREAS = ['Africa', 'America', 'Asia', 'Australia', 'Europe']
/** "UTC+2", "GMT-5:30" or "UTC−05": an offset UTC or GMT names, whose hour may be one digit. */
const NAMED_OFFSET = /^(?:utc|gmt)\s*(?<sign>[+\-−])(?<hours>\d{1,2})(?::?(?<minutes>\d{2}))?$/iu

/** A city as it is compared: lower case, accents dropped ("Zürich" is "zurich"), each "_" and "-" a space. */
const foldCity = (text: string): string =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[_-]/g, ' ')
    .replace(/\s+/gu, ' ')
    .trim()

let cities: Map<string, string> | undefined

/** The folded last part of each zone Intl lists in a city area, to that zone; the first zone listed keeps a city two areas share. */
function cityMap(): Map<string, string> {
  if (cities) return cities
  cities = new Map()
  for (const zone of Intl.supportedValuesOf('timeZone')) {
    const parts = zone.split('/')
    const city = foldCity(parts.at(-1) ?? '')
    if (parts.length > 1 && CITY_AREAS.includes(parts[0] ?? '') && !cities.has(city))
      cities.set(city, zone)
  }
  return cities
}

/**
 * The zone a city names as an area's Area/City, which `parseZone` reads on any host even where Intl's
 * list holds another name for it ("Kyiv" where Node lists Europe/Kiev).
 */
function findAreaCity(city: string): string | null {
  if (city === '' || city.includes('/')) return null
  const name = city.replace(/ /g, '_')
  for (const area of CITY_AREAS) {
    const zone = parseZone(`${area}/${name}`)
    if (zone !== null) return zone
  }
  return null
}

/** The text as the time module's one offset grammar writes it: a named offset's `±hh` or `±hh:mm`, a minus sign as `-`. */
function toOffsetText(text: string): string {
  const groups = NAMED_OFFSET.exec(text)?.groups
  if (!groups) return text.replace(/^\u2212/u, '-')
  const { sign = '', hours = '', minutes } = groups
  return `${sign === '+' ? '+' : '-'}${hours.padStart(2, '0')}${minutes === undefined ? '' : `:${minutes}`}`
}

/**
 * The zone the text names: a zone's name in any case, in the casing the zone rule gives it; a UTC
 * offset as "±hh:mm"; or a city that is the last part of a zone's name in Africa, America, Asia,
 * Australia or Europe ("New York" is America/New_York). Null else.
 */
export function readZone(text: string): string | null {
  const trimmed = text.normalize('NFC').trim()
  const named = parseZone(toOffsetText(trimmed))
  if (named !== null) return named
  const city = foldCity(trimmed)
  const listed = cityMap().get(city)
  return findAreaCity(city) ?? (listed === undefined ? null : parseZone(listed))
}
