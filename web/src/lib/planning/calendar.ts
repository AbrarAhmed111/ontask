import { shiftDay, workspaceToday } from '@/lib/dailyUpdates'
import { parseTimeOfDay, zonedTimeToInstant } from '@/lib/dailyReportWindow'
import { compareDue } from '@/lib/tasks/planning'
import type { WorkspaceEvent, WorkspaceTask } from '@/types/workspace'

// The calendar's days. A day is a plain "2026-12-25": it belongs to no
// timezone, and a due date is one, so nothing here can shift a deadline to the
// day before or after. Only an event has a moment, which is put on the
// calendar's own clock.

export type CalendarSpan = 'month' | 'week'

function utc(day: string): Date {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date))
}

// 0 = Monday ... 6 = Sunday, as in Reports.
const weekday = (day: string) => (utc(day).getUTCDay() + 6) % 7

export const weekDays = (day: string): string[] => {
  const monday = shiftDay(day, -weekday(day))
  return Array.from({ length: 7 }, (_, i) => shiftDay(monday, i))
}

// The whole weeks a month touches.
export function monthDays(day: string): string[] {
  const first = `${day.slice(0, 7)}-01`
  const next = shiftMonth(first, 1)
  const days: string[] = []
  for (let monday = weekDays(first)[0]; monday < next;)
    for (let i = 0; i < 7; i++) {
      days.push(monday)
      monday = shiftDay(monday, 1)
    }
  return days
}

// The first day of the month `delta` months away.
function shiftMonth(day: string, delta: number): string {
  const [year, month] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1 + delta, 1))
    .toISOString()
    .slice(0, 10)
}

export const shiftSpan = (
  day: string,
  span: CalendarSpan,
  delta: number,
): string =>
  span === 'week' ? shiftDay(day, delta * 7) : shiftMonth(day, delta)

const format = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', ...options }).format(
    utc(day),
  )

export const dayName = (day: string) => format(day, { weekday: 'short' })

// "Friday, December 25"
export const fullDay = (day: string) =>
  format(day, { weekday: 'long', month: 'long', day: 'numeric' })

// "December 2026", or "Dec 21 – 27, 2026" for a week.
export function spanLabel(day: string, span: CalendarSpan): string {
  if (span === 'month') return format(day, { month: 'long', year: 'numeric' })
  const days = weekDays(day)
  const [from, to] = [days[0], days[6]]
  const sameYear = from.slice(0, 4) === to.slice(0, 4)
  const sameMonth = from.slice(0, 7) === to.slice(0, 7)
  const start = format(from, {
    month: 'short',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  })
  const end = sameMonth
    ? String(Number(to.slice(8)))
    : format(to, { month: 'short', day: 'numeric' })
  return `${start} – ${end}, ${to.slice(0, 4)}`
}

// ── events ──────────────────────────────────────────────────────────────────
// The server sends an event's next few occurrences, which is not enough for a
// month that can lie anywhere, so the calendar works them out. Keep in step
// with workspace_event_occurs_on
// (supabase/migrations/20260926220000_workspace_events.sql).
function occursOn(
  event: Pick<WorkspaceEvent, 'startsOn' | 'recurrence'>,
  day: string,
): boolean {
  if (day < event.startsOn) return false
  switch (event.recurrence) {
    case 'none':
      return day === event.startsOn
    case 'daily':
      return true
    case 'weekdays':
      return weekday(day) < 5
    case 'weekly':
      return weekday(day) === weekday(event.startsOn)
    case 'monthly': {
      // The 31st falls on the last day of a shorter month.
      const last = Number(shiftDay(shiftMonth(day, 1), -1).slice(8))
      const date = Math.min(Number(event.startsOn.slice(8)), last)
      return Number(day.slice(8)) === date
    }
    default:
      return false
  }
}

export type CalendarEvent = { event: WorkspaceEvent; at: string; day: string }

// Every time an event happens from `from` to `to` (days on `timeZone`'s
// calendar, both included). The event keeps its own clock: 9:00 PM in New York
// is on the next day of a calendar in Karachi.
export function occurrencesBetween(
  event: WorkspaceEvent,
  from: string,
  to: string,
  timeZone: string,
): CalendarEvent[] {
  if (event.status !== 'scheduled') return []
  const { hour, minute } = parseTimeOfDay(event.startTime)
  const found: CalendarEvent[] = []
  for (let day = shiftDay(from, -1); day <= shiftDay(to, 1);) {
    if (occursOn(event, day)) {
      const [year, month, date] = day.split('-').map(Number)
      const at = zonedTimeToInstant(
        year,
        month,
        date,
        hour,
        minute,
        0,
        event.timezone,
      )
      const shown = workspaceToday(timeZone, at)
      if (shown >= from && shown <= to)
        found.push({ event, at: at.toISOString(), day: shown })
    }
    day = shiftDay(day, 1)
  }
  return found
}

// Everything the events put on these days (consecutive, in order).
export const eventsOn = (
  days: string[],
  events: WorkspaceEvent[],
  timeZone: string,
): CalendarEvent[] =>
  events.flatMap(event =>
    occurrencesBetween(event, days[0], days[days.length - 1], timeZone),
  )

// ── a calendar's days ───────────────────────────────────────────────────────
export type CalendarDay = {
  day: string
  events: CalendarEvent[]
  tasks: WorkspaceTask[]
}

export function calendarDays(
  days: string[],
  tasks: WorkspaceTask[],
  events: CalendarEvent[],
): CalendarDay[] {
  const byDay = new Map<string, CalendarDay>(
    days.map(day => [day, { day, events: [], tasks: [] }]),
  )
  for (const task of tasks)
    if (task.dueOn) byDay.get(task.dueOn)?.tasks.push(task)
  for (const event of events) byDay.get(event.day)?.events.push(event)
  for (const day of byDay.values()) {
    day.tasks.sort(compareDue)
    day.events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0))
  }
  return [...byDay.values()]
}
