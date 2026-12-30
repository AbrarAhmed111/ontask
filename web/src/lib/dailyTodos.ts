// Daily Todo: a list for today and one for tomorrow. Days are calendar days
// (YYYY-MM-DD) on the clock of the Personal Workspace; the database moves what
// was not done to the new day (supabase/migrations/20270104120000_daily_todos.sql).

export type DailyTodo = {
  id: string
  title: string
  // The day it is on now; for a finished one, the day it was finished.
  day: string
  position: number
  completedAt: string | null
  // Every day it was on and was not done, oldest first.
  carriedFrom: string[]
  // The task that was made from it, which finishes it too.
  taskId: string | null
  createdAt: string
}

export const DAILY_TODO_LIMIT = 300

export function nextDay(day: string): string {
  const next = new Date(`${day}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + 1)
  return next.toISOString().slice(0, 10)
}

const byPlace = (a: DailyTodo, b: DailyTodo) =>
  a.day.localeCompare(b.day) ||
  a.position - b.position ||
  a.createdAt.localeCompare(b.createdAt)

// What is on the board on `today`. What was left open on an earlier day is
// already shown today, the way the database is about to have it, so midnight or
// a copy kept from yesterday never shows an old day.
export function boardFor(todos: DailyTodo[], today: string) {
  const sorted = [...todos].sort(byPlace)
  return {
    today: sorted.filter(todo =>
      todo.completedAt ? todo.day === today : todo.day <= today,
    ),
    // A day ahead of tomorrow is only possible after moving to a timezone that
    // is behind. It must not be lost from sight.
    tomorrow: sorted.filter(todo => !todo.completedAt && todo.day > today),
  }
}

export function moveInList<T>(list: T[], from: number, to: number): T[] {
  const next = [...list]
  next.splice(to, 0, ...next.splice(from, 1))
  return next
}

// One title a line, for a list that is pasted. Bullets and checkboxes in front
// are left out.
export function titlesFrom(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map(line =>
      line
        .replace(/^\s*(?:[-*•]\s+)?(?:\[[ xX]?\]\s+)?/, '')
        .trim()
        .slice(0, DAILY_TODO_LIMIT)
        .trim(),
    )
    .filter(Boolean)
}

const dayLabel = (day: string, options: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  )

export const longDay = (day: string) =>
  dayLabel(day, { weekday: 'long', month: 'long', day: 'numeric' })

// Since when a todo has been waiting: "yesterday", "Monday", "Dec 3".
export function carriedSince(todo: DailyTodo, today: string): string | null {
  const first =
    todo.carriedFrom[0] ??
    (!todo.completedAt && todo.day < today ? todo.day : undefined)
  if (!first) return null
  const days = Math.round((Date.parse(today) - Date.parse(first)) / 86_400_000)
  if (days <= 1) return 'yesterday'
  return days < 7
    ? dayLabel(first, { weekday: 'long' })
    : dayLabel(first, { month: 'short', day: 'numeric' })
}
