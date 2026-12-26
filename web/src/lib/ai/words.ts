import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import { shortDayLabel } from '@/lib/reports/report'
import { daysBetween } from '@/lib/tasks/planning'

// Dates, counts and lists in words, for the facts a model reads and for the
// sentences we write ourselves. A model may only repeat a number it was given,
// so "2 days late" has to be said here.

export const count = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`

// "A", "A and B", "A, B and C".
export const listed = (items: string[]) =>
  items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`

export const day = (value: string) => shortDayLabel(value, true)

// Seen from `today`: "due tomorrow", "due in 3 days (Tue Dec 29)", "2 days late".
export function dueWords(
  dueOn: string,
  today: string,
  { late = false, time }: { late?: boolean; time?: string | null } = {},
): string {
  const left = daysBetween(today, dueOn)
  const at = time ? ` at ${formatTimeOfDay(time)}` : ''
  if (left < 0) return `${count(-left, 'day')} late (was due ${day(dueOn)})`
  if (left === 0) return late ? `late since today${at}` : `due today${at}`
  if (left === 1) return `due tomorrow${at}`
  return `due in ${left} days (${day(dueOn)}${at})`
}

// The same, short, for a list on the page.
export function dueShort(dueOn: string, today: string): string {
  const left = daysBetween(today, dueOn)
  if (left < 0) return `${count(-left, 'day')} late`
  if (left === 0) return 'due today'
  if (left === 1) return 'due tomorrow'
  return `due ${day(dueOn)}`
}
