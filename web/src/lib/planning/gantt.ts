import { daysBetween } from '@/lib/tasks/planning'
import type { WorkspaceTask } from '@/types/workspace'

// The arithmetic of the timeline view. Days are 'YYYY-MM-DD'.

export const addDays = (day: string, days: number): string => {
  const date = new Date(`${day}T00:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

type Dates = { startOn: string | null; dueOn: string | null }

// The first and last day a task takes, or null without any date.
export function spanOf(
  task: Pick<WorkspaceTask, 'startOn' | 'dueOn'>,
): { from: string; to: string } | null {
  const from = task.startOn ?? task.dueOn
  const to = task.dueOn ?? task.startOn
  return from && to ? { from, to } : null
}

// Where a span is in a window of `length` days that begins on `first`, in
// days from its edge and cut to it; null outside of it.
export function placeIn(
  span: { from: string; to: string },
  first: string,
  length: number,
): { left: number; width: number } | null {
  const start = daysBetween(first, span.from)
  const end = daysBetween(first, span.to) + 1
  const left = Math.max(0, start)
  const right = Math.min(length, end)
  return right > left ? { left, width: right - left } : null
}

// The dates after a bar is dragged by some days: as a whole, or by its end. A
// date the task does not have stays unset, except that pulling the end of a
// task with one date gives it a length.
export function dragged(
  task: Pick<WorkspaceTask, 'startOn' | 'dueOn'>,
  by: number,
  part: 'whole' | 'end',
): Dates {
  const startOn = task.startOn ?? null
  const dueOn = task.dueOn ?? null
  const span = spanOf(task)
  if (!span || by === 0) return { startOn, dueOn }
  if (part === 'whole')
    return {
      startOn: startOn && addDays(startOn, by),
      dueOn: dueOn && addDays(dueOn, by),
    }
  const end = addDays(span.to, by)
  return { startOn: span.from, dueOn: end < span.from ? span.from : end }
}
