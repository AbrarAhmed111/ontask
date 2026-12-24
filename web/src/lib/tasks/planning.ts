import { workspaceToday } from '@/lib/dailyUpdates'
import { formatTimeOfDay, zonedTimeToInstant } from '@/lib/dailyReportWindow'
import type { TaskRecurrence, WorkspaceTask } from '@/types/workspace'

// When a task is due, how that reads, and which reminders it can have. Every
// date here is on the WORKSPACE's clock, so "Today" means the same thing to the
// whole team; the database schedules the reminders with the same rules
// (supabase/migrations/20261224180000_task_planning.sql).

type DuePlan = Pick<WorkspaceTask, 'dueOn' | 'dueTime'>

// Minutes before the due moment. Mirrors workspace_tasks_reminder_offsets_check.
export const REMINDER_OFFSETS = [0, 15, 60, 1440, 2880, 10080] as const
const DAY = 1440

// A whole day is counted from 9:00 AM, so "15 minutes before" has no meaning.
export function reminderOffsetsFor(hasTime: boolean): number[] {
  return REMINDER_OFFSETS.filter(
    offset => hasTime || offset === 0 || offset >= DAY,
  )
}

export function taskReminderLabel(offset: number, hasTime: boolean): string {
  switch (offset) {
    case 0:
      return hasTime ? 'At due time' : 'On the day'
    case 60:
      return '1 hour before'
    case DAY:
      return '1 day before'
    case 2 * DAY:
      return '2 days before'
    case 7 * DAY:
      return '1 week before'
    default:
      return `${offset} minutes before`
  }
}

export const RECURRENCE_SHORT_LABELS: Record<TaskRecurrence, string> = {
  none: '',
  daily: 'daily',
  weekdays: 'weekdays',
  weekly: 'weekly',
  monthly: 'monthly',
}

function parts(day: string) {
  const [year, month, date] = day.split('-').map(Number)
  return { year, month, date }
}

function utcDay(day: string): Date {
  const { year, month, date } = parts(day)
  return new Date(Date.UTC(year, month - 1, date))
}

// Whole days from `from` to `to`, both calendar days.
export function daysBetween(from: string, to: string): number {
  return Math.round(
    (utcDay(to).getTime() - utcDay(from).getTime()) / 86_400_000,
  )
}

// The moment a timed task falls due; null for a whole-day one.
function dueInstant(task: DuePlan, timeZone: string): number | null {
  if (!task.dueOn || !task.dueTime) return null
  const { year, month, date } = parts(task.dueOn)
  const [hour, minute] = task.dueTime.split(':').map(Number)
  return zonedTimeToInstant(
    year,
    month,
    date,
    hour,
    minute,
    0,
    timeZone || 'UTC',
  ).getTime()
}

// Whether the due date has passed. Says nothing about the task being finished.
export function isPastDue(
  task: DuePlan,
  timeZone: string,
  now: number,
): boolean {
  if (!task.dueOn) return false
  const instant = dueInstant(task, timeZone)
  return instant !== null
    ? now > instant
    : workspaceToday(timeZone, new Date(now)) > task.dueOn
}

function dayLabel(day: string, today: string): string {
  const diff = daysBetween(today, day)
  if (diff === 0) return 'Today'
  if (diff === 1) return 'Tomorrow'
  if (diff === -1) return 'Yesterday'
  const near = diff > 1 && diff < 7
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'UTC',
    ...(near
      ? { weekday: 'short' }
      : {
          month: 'short',
          day: 'numeric',
          ...(day.slice(0, 4) !== today.slice(0, 4) ? { year: 'numeric' } : {}),
        }),
  }).format(utcDay(day))
}

export type DueTone = 'overdue' | 'today' | 'later' | 'done'

// "Today 3:00 PM", "Tomorrow", "Fri", "Jan 12", "Overdue 2 days".
export function describeDue(
  task: DuePlan & Pick<WorkspaceTask, 'status'>,
  timeZone: string,
  now: number,
): { label: string; tone: DueTone } | null {
  if (!task.dueOn) return null
  const today = workspaceToday(timeZone, new Date(now))
  const time = task.dueTime ? ` ${formatTimeOfDay(task.dueTime)}` : ''
  const when = `${dayLabel(task.dueOn, today)}${time}`
  // A finished task is not late, however long ago it was due.
  if (task.status === 'completed' || task.status === 'skipped')
    return { label: when, tone: 'done' }
  if (isPastDue(task, timeZone, now)) {
    const days = daysBetween(task.dueOn, today)
    return {
      label:
        days === 0
          ? `Overdue since${time}`
          : `Overdue ${days} day${days === 1 ? '' : 's'}`,
      tone: 'overdue',
    }
  }
  return { label: when, tone: task.dueOn === today ? 'today' : 'later' }
}

// Sorts by due moment, soonest first; a whole-day task after that day's timed
// ones, and tasks with no due date last.
export function compareDue(a: DuePlan, b: DuePlan): number {
  if (!a.dueOn || !b.dueOn) return a.dueOn ? -1 : b.dueOn ? 1 : 0
  const key = (task: DuePlan) => `${task.dueOn} ${task.dueTime ?? '99:99'}`
  return key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0
}
