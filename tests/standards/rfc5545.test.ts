import { expandRecurrence, parseInstant, toCivil, TimeError } from '@laros/metior/time'
import type { Recurrence } from '@laros/metior/time'
import { checkRows, type Miss } from './rows.ts'

const miss = (expected: string, got: string, source: string): Miss => ({ expected, got, source })
const ZONE = 'America/New_York'
const pad = (n: number) => String(n).padStart(2, '0')
/** Dates of one month: `m(1997, 9, 2, 4, 6)`. */
const m = (year: number, month: number, ...days: number[]): string[] =>
  days.map((d) => `${year}-${pad(month)}-${pad(d)}`)

type Row = {
  key: string
  start: string
  rule: string
  /** The RFC's own dates, at the start's time of day */
  dates: string[]
  /** a rule with no end lists only its first dates */
  forever?: boolean
  /** a rule checked by its first day's times of day */
  times?: boolean
  source: string
  /** an RFC 5545 rule rejected by recurrence parsing */
  refused?: string
}
const S = 'RFC 5545 § 3.8.5.3'
const at9 = (day: string) => `${day}T09:00`

const rows: Row[] = [
  {
    key: 'daily-count-10',
    start: '1997-09-02',
    rule: 'FREQ=DAILY;COUNT=10',
    dates: [...m(1997, 9, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11)],
    source: `${S} Daily for 10 occurrences`,
  },
  {
    key: 'daily-until-dec-24',
    start: '1997-09-02',
    rule: 'FREQ=DAILY;UNTIL=19971224T000000Z',
    dates: [
      ...m(1997, 9, ...range(2, 30)),
      ...m(1997, 10, ...range(1, 31)),
      ...m(1997, 11, ...range(1, 30)),
      ...m(1997, 12, ...range(1, 23)),
    ],
    source: `${S} Daily until December 24, 1997`,
  },
  {
    key: 'every-other-day',
    start: '1997-09-02',
    rule: 'FREQ=DAILY;INTERVAL=2',
    forever: true,
    dates: [
      ...m(1997, 9, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30),
      ...m(1997, 10, 2, 4, 6, 8, 10),
    ],
    source: `${S} Every other day - forever`,
  },
  {
    key: 'every-10-days',
    start: '1997-09-02',
    rule: 'FREQ=DAILY;INTERVAL=10;COUNT=5',
    dates: [...m(1997, 9, 2, 12, 22), ...m(1997, 10, 2, 12)],
    source: `${S} Every 10 days, 5 occurrences`,
  },
  {
    key: 'every-day-in-january-yearly',
    start: '1998-01-01',
    rule: 'FREQ=YEARLY;UNTIL=20000131T140000Z;BYMONTH=1;BYDAY=SU,MO,TU,WE,TH,FR,SA',
    dates: [1998, 1999, 2000].flatMap((y) => m(y, 1, ...range(1, 31))),
    source: `${S} Every day in January, for 3 years`,
  },
  {
    key: 'every-day-in-january-daily',
    start: '1998-01-01',
    rule: 'FREQ=DAILY;UNTIL=20000131T140000Z;BYMONTH=1',
    dates: [1998, 1999, 2000].flatMap((y) => m(y, 1, ...range(1, 31))),
    source: `${S} Every day in January, for 3 years (DAILY form)`,
  },
  {
    key: 'weekly-count-10',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;COUNT=10',
    dates: [...m(1997, 9, 2, 9, 16, 23, 30), ...m(1997, 10, 7, 14, 21, 28), ...m(1997, 11, 4)],
    source: `${S} Weekly for 10 occurrences`,
  },
  {
    key: 'weekly-until-dec-24',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;UNTIL=19971224T000000Z',
    dates: [
      ...m(1997, 9, 2, 9, 16, 23, 30),
      ...m(1997, 10, 7, 14, 21, 28),
      ...m(1997, 11, 4, 11, 18, 25),
      ...m(1997, 12, 2, 9, 16, 23),
    ],
    source: `${S} Weekly until December 24, 1997`,
  },
  {
    key: 'every-other-week',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;INTERVAL=2;WKST=SU',
    forever: true,
    dates: [
      ...m(1997, 9, 2, 16, 30),
      ...m(1997, 10, 14, 28),
      ...m(1997, 11, 11, 25),
      ...m(1997, 12, 9, 23),
    ],
    source: `${S} Every other week - forever`,
  },
  {
    key: 'weekly-tu-th-until',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;UNTIL=19971007T000000Z;WKST=SU;BYDAY=TU,TH',
    dates: [...m(1997, 9, 2, 4, 9, 11, 16, 18, 23, 25, 30), ...m(1997, 10, 2)],
    source: `${S} Weekly on Tuesday and Thursday for five weeks (UNTIL)`,
  },
  {
    key: 'weekly-tu-th-count',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;COUNT=10;WKST=SU;BYDAY=TU,TH',
    dates: [...m(1997, 9, 2, 4, 9, 11, 16, 18, 23, 25, 30), ...m(1997, 10, 2)],
    source: `${S} Weekly on Tuesday and Thursday for five weeks (COUNT)`,
  },
  {
    key: 'every-other-week-mwf',
    start: '1997-09-01',
    rule: 'FREQ=WEEKLY;INTERVAL=2;UNTIL=19971224T000000Z;WKST=SU;BYDAY=MO,WE,FR',
    dates: [
      ...m(1997, 9, 1, 3, 5, 15, 17, 19, 29),
      ...m(1997, 10, 1, 3, 13, 15, 17, 27, 29, 31),
      ...m(1997, 11, 10, 12, 14, 24, 26, 28),
      ...m(1997, 12, 8, 10, 12, 22),
    ],
    source: `${S} Every other week on Monday, Wednesday, Friday until December 24, 1997`,
  },
  {
    key: 'every-other-week-tu-th',
    start: '1997-09-02',
    rule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=8;WKST=SU;BYDAY=TU,TH',
    dates: [...m(1997, 9, 2, 4, 16, 18, 30), ...m(1997, 10, 2, 14, 16)],
    source: `${S} Every other week on Tuesday and Thursday, for 8 occurrences`,
  },
  {
    key: 'monthly-first-friday-count',
    start: '1997-09-05',
    rule: 'FREQ=MONTHLY;COUNT=10;BYDAY=1FR',
    dates: [
      ...m(1997, 9, 5),
      ...m(1997, 10, 3),
      ...m(1997, 11, 7),
      ...m(1997, 12, 5),
      ...m(1998, 1, 2),
      ...m(1998, 2, 6),
      ...m(1998, 3, 6),
      ...m(1998, 4, 3),
      ...m(1998, 5, 1),
      ...m(1998, 6, 5),
    ],
    source: `${S} Monthly on the first Friday for 10 occurrences`,
  },
  {
    key: 'monthly-first-friday-until',
    start: '1997-09-05',
    rule: 'FREQ=MONTHLY;UNTIL=19971224T000000Z;BYDAY=1FR',
    dates: [...m(1997, 9, 5), ...m(1997, 10, 3), ...m(1997, 11, 7), ...m(1997, 12, 5)],
    source: `${S} Monthly on the first Friday until December 24, 1997`,
  },
  {
    key: 'every-other-month-first-last-sunday',
    start: '1997-09-07',
    rule: 'FREQ=MONTHLY;INTERVAL=2;COUNT=10;BYDAY=1SU,-1SU',
    dates: [
      ...m(1997, 9, 7, 28),
      ...m(1997, 11, 2, 30),
      ...m(1998, 1, 4, 25),
      ...m(1998, 3, 1, 29),
      ...m(1998, 5, 3, 31),
    ],
    source: `${S} Every other month on the first and last Sunday of the month for 10 occurrences`,
  },
  {
    key: 'second-to-last-monday',
    start: '1997-09-22',
    rule: 'FREQ=MONTHLY;COUNT=6;BYDAY=-2MO',
    dates: [
      ...m(1997, 9, 22),
      ...m(1997, 10, 20),
      ...m(1997, 11, 17),
      ...m(1997, 12, 22),
      ...m(1998, 1, 19),
      ...m(1998, 2, 16),
    ],
    source: `${S} Monthly on the second-to-last Monday of the month for 6 months`,
  },
  {
    key: 'third-to-last-day',
    start: '1997-09-28',
    rule: 'FREQ=MONTHLY;BYMONTHDAY=-3',
    forever: true,
    dates: [
      ...m(1997, 9, 28),
      ...m(1997, 10, 29),
      ...m(1997, 11, 28),
      ...m(1997, 12, 29),
      ...m(1998, 1, 29),
      ...m(1998, 2, 26),
    ],
    source: `${S} Monthly on the third-to-the-last day of the month, forever`,
  },
  {
    key: 'second-and-15th',
    start: '1997-09-02',
    rule: 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=2,15',
    dates: [
      ...m(1997, 9, 2, 15),
      ...m(1997, 10, 2, 15),
      ...m(1997, 11, 2, 15),
      ...m(1997, 12, 2, 15),
      ...m(1998, 1, 2, 15),
    ],
    source: `${S} Monthly on the 2nd and 15th of the month for 10 occurrences`,
  },
  {
    key: 'first-and-last-day',
    start: '1997-09-30',
    rule: 'FREQ=MONTHLY;COUNT=10;BYMONTHDAY=1,-1',
    dates: [
      ...m(1997, 9, 30),
      ...m(1997, 10, 1, 31),
      ...m(1997, 11, 1, 30),
      ...m(1997, 12, 1, 31),
      ...m(1998, 1, 1, 31),
      ...m(1998, 2, 1),
    ],
    source: `${S} Monthly on the first and last day of the month for 10 occurrences`,
  },
  {
    key: 'every-18-months',
    start: '1997-09-10',
    rule: 'FREQ=MONTHLY;INTERVAL=18;COUNT=10;BYMONTHDAY=10,11,12,13,14,15',
    dates: [...m(1997, 9, 10, 11, 12, 13, 14, 15), ...m(1999, 3, 10, 11, 12, 13)],
    source: `${S} Every 18 months on the 10th thru 15th of the month for 10 occurrences`,
  },
  {
    key: 'every-tuesday-every-other-month',
    start: '1997-09-02',
    rule: 'FREQ=MONTHLY;INTERVAL=2;BYDAY=TU',
    forever: true,
    dates: [
      ...m(1997, 9, 2, 9, 16, 23, 30),
      ...m(1997, 11, 4, 11, 18, 25),
      ...m(1998, 1, 6, 13, 20, 27),
      ...m(1998, 3, 3, 10, 17, 24, 31),
    ],
    source: `${S} Every Tuesday, every other month`,
  },
  {
    key: 'yearly-june-july',
    start: '1997-06-10',
    rule: 'FREQ=YEARLY;COUNT=10;BYMONTH=6,7',
    dates: [1997, 1998, 1999, 2000, 2001].flatMap((y) => [`${y}-06-10`, `${y}-07-10`]),
    source: `${S} Yearly in June and July for 10 occurrences`,
  },
  {
    key: 'every-other-year-jan-feb-mar',
    start: '1997-03-10',
    rule: 'FREQ=YEARLY;INTERVAL=2;COUNT=10;BYMONTH=1,2,3',
    dates: [
      '1997-03-10',
      ...[1999, 2001, 2003].flatMap((y) => [`${y}-01-10`, `${y}-02-10`, `${y}-03-10`]),
    ],
    source: `${S} Every other year on January, February, and March for 10 occurrences`,
  },
  {
    key: 'every-third-year-yearday',
    start: '1997-01-01',
    rule: 'FREQ=YEARLY;INTERVAL=3;COUNT=10;BYYEARDAY=1,100,200',
    dates: [
      '1997-01-01',
      '1997-04-10',
      '1997-07-19',
      '2000-01-01',
      '2000-04-09',
      '2000-07-18',
      '2003-01-01',
      '2003-04-10',
      '2003-07-19',
      '2006-01-01',
    ],
    source: `${S} Every 3rd year on the 1st, 100th, and 200th day for 10 occurrences`,
  },
  {
    key: '20th-monday',
    start: '1997-05-19',
    rule: 'FREQ=YEARLY;BYDAY=20MO',
    forever: true,
    dates: ['1997-05-19', '1998-05-18', '1999-05-17'],
    source: `${S} Every 20th Monday of the year, forever`,
  },
  {
    key: 'monday-week-20',
    start: '1997-05-12',
    rule: 'FREQ=YEARLY;BYWEEKNO=20;BYDAY=MO',
    forever: true,
    dates: ['1997-05-12', '1998-05-11', '1999-05-17'],
    source: `${S} Monday of week number 20, forever`,
  },
  {
    key: 'thursdays-in-march',
    start: '1997-03-13',
    rule: 'FREQ=YEARLY;BYMONTH=3;BYDAY=TH',
    forever: true,
    dates: [...m(1997, 3, 13, 20, 27), ...m(1998, 3, 5, 12, 19, 26), ...m(1999, 3, 4, 11, 18, 25)],
    source: `${S} Every Thursday in March, forever`,
  },
  {
    key: 'thursdays-summer',
    start: '1997-06-05',
    rule: 'FREQ=YEARLY;BYDAY=TH;BYMONTH=6,7,8',
    forever: true,
    dates: [
      ...m(1997, 6, 5, 12, 19, 26),
      ...m(1997, 7, 3, 10, 17, 24, 31),
      ...m(1997, 8, 7, 14, 21, 28),
      ...m(1998, 6, 4, 11, 18, 25),
      ...m(1998, 7, 2, 9, 16, 23, 30),
      ...m(1998, 8, 6, 13, 20, 27),
    ],
    source: `${S} Every Thursday, but only during June, July, and August, forever`,
  },
  {
    key: 'first-saturday-after-first-sunday',
    start: '1997-09-13',
    rule: 'FREQ=MONTHLY;BYDAY=SA;BYMONTHDAY=7,8,9,10,11,12,13',
    forever: true,
    dates: [
      ...m(1997, 9, 13),
      ...m(1997, 10, 11),
      ...m(1997, 11, 8),
      ...m(1997, 12, 13),
      ...m(1998, 1, 10),
      ...m(1998, 2, 7),
      ...m(1998, 3, 7),
      ...m(1998, 4, 11),
      ...m(1998, 5, 9),
      ...m(1998, 6, 13),
    ],
    source: `${S} The first Saturday that follows the first Sunday of the month, forever`,
  },
  {
    key: 'us-election-day',
    start: '1996-11-05',
    rule: 'FREQ=YEARLY;INTERVAL=4;BYMONTH=11;BYDAY=TU;BYMONTHDAY=2,3,4,5,6,7,8',
    forever: true,
    dates: ['1996-11-05', '2000-11-07', '2004-11-02'],
    source: `${S} Every 4 years, the first Tuesday after a Monday in November`,
  },
  {
    key: 'third-weekday-instance',
    start: '1997-09-04',
    rule: 'FREQ=MONTHLY;COUNT=3;BYDAY=TU,WE,TH;BYSETPOS=3',
    dates: [...m(1997, 9, 4), ...m(1997, 10, 7), ...m(1997, 11, 6)],
    source: `${S} The third instance into the month of one of Tuesday, Wednesday, or Thursday`,
  },
  {
    key: 'second-to-last-weekday',
    start: '1997-09-29',
    rule: 'FREQ=MONTHLY;BYDAY=MO,TU,WE,TH,FR;BYSETPOS=-2',
    forever: true,
    dates: [
      ...m(1997, 9, 29),
      ...m(1997, 10, 30),
      ...m(1997, 11, 27),
      ...m(1997, 12, 30),
      ...m(1998, 1, 29),
      ...m(1998, 2, 26),
      ...m(1998, 3, 30),
    ],
    source: `${S} The second-to-last weekday of the month`,
  },
  {
    key: 'wkst-mo',
    start: '1997-08-05',
    rule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=MO',
    dates: [...m(1997, 8, 5, 10, 19, 24)],
    source: `${S} An example where the days generated makes a difference because of WKST (MO)`,
  },
  {
    key: 'wkst-su',
    start: '1997-08-05',
    rule: 'FREQ=WEEKLY;INTERVAL=2;COUNT=4;BYDAY=TU,SU;WKST=SU',
    dates: [...m(1997, 8, 5, 17, 19, 31)],
    source: `${S} An example where the days generated makes a difference because of WKST (SU)`,
  },
  {
    key: 'invalid-date-ignored',
    start: '2007-01-15',
    rule: 'FREQ=MONTHLY;BYMONTHDAY=15,30;COUNT=5',
    dates: [...m(2007, 1, 15, 30), ...m(2007, 2, 15), ...m(2007, 3, 15, 30)],
    source: `${S} An example where an invalid date (i.e., February 30) is ignored`,
  },
  {
    key: 'every-20-min-daily-form',
    start: '1997-09-02',
    rule: 'FREQ=DAILY;BYHOUR=9,10,11,12,13,14,15,16;BYMINUTE=0,20,40',
    times: true,
    forever: true,
    dates: [],
    source: `${S} Every 20 minutes from 9:00 AM to 4:40 PM every day (the DAILY rule)`,
  } as Row,
  {
    key: 'every-3-hours-erratum-3883-fixed',
    start: '1997-09-02',
    rule: 'FREQ=HOURLY;INTERVAL=3;UNTIL=19970902T210000Z',
    dates: ['1997-09-02T09:00', '1997-09-02T12:00', '1997-09-02T15:00'],
    source: 'RFC 5545 § 3.8.5.3 Every 3 hours, with erratum 3883 (UNTIL=…T210000Z)',
  },
  {
    key: 'every-3-hours-as-written',
    start: '1997-09-02',
    rule: 'FREQ=HOURLY;INTERVAL=3;UNTIL=19970902T170000Z',
    dates: ['1997-09-02T09:00', '1997-09-02T12:00'],
    source: 'RFC 5545 § 3.8.5.3 Every 3 hours; erratum 3883: 170000Z is 1:00 PM EDT',
  },
  {
    key: 'every-15-minutes',
    start: '1997-09-02',
    rule: 'FREQ=MINUTELY;INTERVAL=15;COUNT=6',
    dates: [
      '1997-09-02T09:00',
      '1997-09-02T09:15',
      '1997-09-02T09:30',
      '1997-09-02T09:45',
      '1997-09-02T10:00',
      '1997-09-02T10:15',
    ],
    source: `${S} Every 15 minutes for 6 occurrences`,
  },
  {
    key: 'every-hour-and-a-half',
    start: '1997-09-02',
    rule: 'FREQ=MINUTELY;INTERVAL=90;COUNT=4',
    dates: ['1997-09-02T09:00', '1997-09-02T10:30', '1997-09-02T12:00', '1997-09-02T13:30'],
    source: `${S} Every hour and a half for 4 occurrences`,
  },
  {
    key: 'every-20-min-minutely-form',
    start: '1997-09-02',
    rule: 'FREQ=MINUTELY;INTERVAL=20;BYHOUR=9,10,11,12,13,14,15,16',
    times: true,
    forever: true,
    dates: [],
    source: `${S} Every 20 minutes from 9:00 AM to 4:40 PM every day (the MINUTELY rule)`,
  },
]

function range(a: number, b: number): number[] {
  return Array.from({ length: b - a + 1 }, (_, i) => a + i)
}

const occurrencesOf = (row: Row): string[] => {
  const rec: Recurrence = {
    kind: 'recurrence',
    rule: row.rule,
    start: { kind: 'point', at: `${row.start}T09:00`, precision: 'minute', zone: ZONE },
  }
  const out = expandRecurrence(rec, {
    start: parseInstant('1990-01-01T00:00Z'),
    end: parseInstant('2010-01-01T00:00Z'),
  })
  return out.map((o) => {
    const c = toCivil(o.start, ZONE)
    const day = `${c.year}-${pad(c.month)}-${pad(c.day)}`
    return `${day}T${pad(c.hour)}:${pad(c.minute)}`
  })
}

checkRows(
  'rfc5545',
  rows,
  (r) => r.key,
  [
    'every-3-hours-erratum-3883-fixed',
    'every-3-hours-as-written',
    'every-15-minutes',
    'every-hour-and-a-half',
    'every-20-min-minutely-form',
    'daily-count-10',
    'wkst-su',
    'invalid-date-ignored',
  ],
  (row) => {
    if (row.refused) {
      try {
        occurrencesOf(row)
      } catch (e) {
        const code = e instanceof TimeError ? e.code : String(e)
        return code === row.refused ? null : miss(row.refused, code, row.source)
      }
      return miss(row.refused, 'occurrences', row.source)
    }
    const got = occurrencesOf(row)
    if (row.times) {
      // 8 hours 9:00 to 16:40 every 20 minutes: 24 per day; the first day
      const day = got.filter((t) => t.startsWith('1997-09-02'))
      const want = range(9, 16).flatMap((h) =>
        [0, 20, 40].map((mi) => `1997-09-02T${pad(h)}:${pad(mi)}`),
      )
      return JSON.stringify(day) === JSON.stringify(want)
        ? null
        : miss(want.join(' '), day.join(' '), row.source)
    }
    const want = row.dates.map((d) => (d.includes('T') ? d : at9(d)))
    const compare = row.forever ? got.slice(0, want.length) : got
    return JSON.stringify(compare) === JSON.stringify(want)
      ? null
      : miss(want.join(' '), compare.join(' '), row.source)
  },
)

// "Every Friday the 13th" is left out: it needs EXDATE (unsupported here), and its start (2 September 1997) is not synchronised with its rule (RFC 5545: "is undefined").
