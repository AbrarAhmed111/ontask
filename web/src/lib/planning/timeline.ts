import { workspaceToday } from '@/lib/dailyUpdates'
import {
  formatTimeOfDay,
  partsInZone,
  zonedTimeToInstant,
} from '@/lib/dailyReportWindow'
import type { WorkspaceTask } from '@/types/workspace'

// One day as minutes since its midnight, 0 to 1440, by the clock on the wall
// where the person is. Blocks move and grow in quarters of an hour.

export const STEP = 15
export const DAY_END = 24 * 60
export const DEFAULT_LENGTH = 60
// A task planned for days still gets a block that fits one.
const LONGEST_FIRST_BLOCK = 4 * 60

export type Span = { start: number; end: number }

// Time set aside, for a task or for something with a title of its own. Only its
// owner ever sees it.
export type TimeBlock = {
  id: string
  taskId: string | null
  title: string | null
  startsAt: string
  endsAt: string
  // The task's name and where it is; null for a block without a task.
  task: { name: string; slug: string; accent: string } | null
}

export const blockName = (block: Pick<TimeBlock, 'title' | 'task'>): string =>
  block.task?.name ?? block.title ?? 'Task'

export const snap = (minutes: number): number =>
  Math.round(minutes / STEP) * STEP
const floor = (minutes: number) => Math.floor(minutes / STEP) * STEP
const ceil = (minutes: number) => Math.ceil(minutes / STEP) * STEP
const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(max, value))

// ── the clock ───────────────────────────────────────────────────────────────
export function minutesToInstant(
  day: string,
  minutes: number,
  timeZone: string,
): string {
  const [year, month, date] = day.split('-').map(Number)
  // Date.UTC, underneath, turns 24:00 into the next day's 00:00.
  return zonedTimeToInstant(
    year,
    month,
    date,
    Math.floor(minutes / 60),
    minutes % 60,
    0,
    timeZone,
  ).toISOString()
}

// Where an instant falls on the day: at its edge when it is on another one.
export function instantToMinutes(
  instant: string | number,
  day: string,
  timeZone: string,
): number {
  const at = new Date(instant)
  const on = workspaceToday(timeZone, at)
  if (on !== day) return on < day ? 0 : DAY_END
  const { hour, minute } = partsInZone(at, timeZone)
  return hour * 60 + minute
}

const pad = (value: number) => String(value).padStart(2, '0')
// "09:30", and "00:00" for the end of the day as well as its start.
export const toTimeOfDay = (minutes: number): string =>
  `${pad(Math.floor(minutes / 60) % 24)}:${pad(minutes % 60)}`
export const clock = (minutes: number): string =>
  formatTimeOfDay(toTimeOfDay(minutes))
export const spanText = ({ start, end }: Span): string =>
  `${clock(start)} to ${clock(end)}`

export function lengthText(minutes: number): string {
  const hours = Math.floor(minutes / 60)
  return [hours && `${hours}h`, minutes % 60 && `${minutes % 60}m`]
    .filter(Boolean)
    .join(' ')
}

// ── pointing ────────────────────────────────────────────────────────────────
export type Gesture = 'create' | 'move' | 'resize'

// The span after dragging from one minute to another. `origin` is the block's
// span when the drag began; a new block has none.
export function dragSpan(
  gesture: Gesture,
  origin: Span,
  from: number,
  to: number,
): Span {
  if (gesture === 'create') {
    const start = clamp(floor(Math.min(from, to)), 0, DAY_END - STEP)
    const end = clamp(ceil(Math.max(from, to)), start + STEP, DAY_END)
    return { start, end }
  }
  if (gesture === 'move') return moveSpan(origin, snap(to - from))
  return resizeSpan(origin, snap(to - from))
}

export function moveSpan({ start, end }: Span, by: number): Span {
  const length = end - start
  const moved = clamp(start + by, 0, DAY_END - length)
  return { start: moved, end: moved + length }
}

export const resizeSpan = ({ start, end }: Span, by: number): Span => ({
  start,
  end: clamp(end + by, Math.min(start + STEP, DAY_END), DAY_END),
})

// A span of this length that begins in the quarter pointed at.
export const spanAt = (minute: number, length: number): Span =>
  moveSpan({ start: 0, end: length }, floor(minute))

// ── how long, and where ─────────────────────────────────────────────────────
// What is left of the task's planned time, or an hour when it has none.
export function lengthForTask(
  task: Pick<WorkspaceTask, 'plannedMinutes' | 'workedSeconds'>,
): number {
  const left = (task.plannedMinutes ?? 0) - task.workedSeconds / 60
  return left > 0
    ? clamp(ceil(left), STEP, LONGEST_FIRST_BLOCK)
    : DEFAULT_LENGTH
}

// The first gap from `from` on that is long enough, or null when the rest of
// the day has none.
export function freeSpan(
  busy: Span[],
  from: number,
  length: number,
): Span | null {
  let start = ceil(from)
  for (const taken of [...busy].sort((a, b) => a.start - b.start)) {
    if (taken.end <= start) continue
    if (taken.start >= start + length) break
    start = ceil(taken.end)
  }
  return start + length <= DAY_END ? { start, end: start + length } : null
}

// ── overlaps ────────────────────────────────────────────────────────────────
export type Lane = { lane: number; lanes: number }

// Spans that overlap sit side by side: each gets a lane, and every span in the
// same tangle is as wide as the others.
export function layoutBlocks(
  spans: (Span & { id: string })[],
): Map<string, Lane> {
  const sorted = [...spans].sort(
    (a, b) => a.start - b.start || b.end - a.end || (a.id < b.id ? -1 : 1),
  )
  const result = new Map<string, Lane>()
  let tangle: { id: string; lane: number }[] = []
  let ends: number[] = []
  const close = () => {
    for (const { id, lane } of tangle)
      result.set(id, { lane, lanes: ends.length })
    tangle = []
    ends = []
  }
  for (const span of sorted) {
    if (ends.length > 0 && ends.every(end => end <= span.start)) close()
    const free = ends.findIndex(end => end <= span.start)
    const lane = free < 0 ? ends.length : free
    ends[lane] = span.end
    tangle.push({ id: span.id, lane })
  }
  close()
  return result
}
