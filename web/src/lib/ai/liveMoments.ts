// Live commentary on the Workspace page ("Wow, Abrar just wrapped up a task!",
// "Looks like Iqra is going for a well-earned rest"). This module is shared by
// the browser (which notices moments) and the server (which checks them and
// writes the line).
//
// A moment is named by a SOURCE KEY that points at the database record it is
// about, so the server can check it really happened instead of trusting the
// browser's description:
//   task_event:<event id>
//   work_session:<session id>:<clock_in|break|back|clock_out>:<stamp>
// The stamp makes each break / return / clock-in its own moment.

export type LiveMomentKind =
  | 'completed'
  | 'started'
  | 'resumed'
  | 'paused'
  | 'clock_in'
  | 'break'
  | 'back'
  | 'clock_out'
  | 'goal_completed'
  | 'pr_merged'

// task_events.event_type -> moment. Anything else isn't commented on.
export const TASK_EVENT_MOMENTS: Record<string, LiveMomentKind> = {
  completed: 'completed',
  started: 'started',
  resumed: 'resumed',
  paused: 'paused',
  goal_completed: 'goal_completed',
  development_pr_merged: 'pr_merged',
}

const SESSION_MOMENTS = new Set(['clock_in', 'break', 'back', 'clock_out'])
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type ParsedSourceKey =
  | { kind: 'task_event'; eventId: string }
  | {
      kind: 'work_session'
      sessionId: string
      moment: 'clock_in' | 'break' | 'back' | 'clock_out'
      stamp: string
    }

export function parseSourceKey(key: string): ParsedSourceKey | null {
  if (typeof key !== 'string' || key.length > 200) return null
  const parts = key.split(':')
  if (parts[0] === 'task_event' && parts.length === 2 && UUID.test(parts[1])) {
    return { kind: 'task_event', eventId: parts[1] }
  }
  if (
    parts[0] === 'work_session' &&
    parts.length >= 4 &&
    UUID.test(parts[1]) &&
    SESSION_MOMENTS.has(parts[2])
  ) {
    return {
      kind: 'work_session',
      sessionId: parts[1],
      moment: parts[2] as 'clock_in' | 'break' | 'back' | 'clock_out',
      // ISO timestamps contain ':' too.
      stamp: parts.slice(3).join(':'),
    }
  }
  return null
}

export function taskEventKey(eventId: string) {
  return `task_event:${eventId}`
}

type SessionLike = {
  id: string
  status: 'working' | 'break'
  startedAt: string
  currentBreakStartedAt: string | null
  totalBreakSeconds: number
}

// What changed between two snapshots of one member's open work session
// (useWorkSessions keeps only open sessions: an ended one disappears).
export function workSessionMomentKey(
  before: SessionLike | undefined,
  after: SessionLike | undefined,
): string | null {
  if (!before && after) {
    return `work_session:${after.id}:clock_in:${after.startedAt}`
  }
  if (before && !after) {
    return `work_session:${before.id}:clock_out:${before.startedAt}`
  }
  if (!before || !after) return null
  if (before.id !== after.id) {
    return `work_session:${after.id}:clock_in:${after.startedAt}`
  }
  if (before.status === 'working' && after.status === 'break') {
    return `work_session:${after.id}:break:${after.currentBreakStartedAt ?? ''}`
  }
  if (before.status === 'break' && after.status === 'working') {
    return `work_session:${after.id}:back:${after.totalBreakSeconds}`
  }
  return null
}

// How long after it happened a moment may still get a line: commentary is
// about now, not a backlog.
export const MOMENT_FRESH_MS = 3 * 60 * 1000

export function timeOfDay(
  date: Date,
  timeZone: string,
): 'morning' | 'afternoon' | 'evening' | 'night' {
  let hour = date.getUTCHours()
  try {
    hour =
      Number(
        new Intl.DateTimeFormat('en-US', {
          timeZone,
          hour: 'numeric',
          hourCycle: 'h23',
        }).format(date),
      ) % 24
  } catch {
    // Unknown zone: UTC.
  }
  if (hour >= 5 && hour < 12) return 'morning'
  if (hour >= 12 && hour < 17) return 'afternoon'
  if (hour >= 17 && hour < 22) return 'evening'
  return 'night'
}

// The line used when the AI service isn't available (the service has its own
// richer set). Deterministic per key, so every browser shows the same one.
export function ruleLiveComment(
  moment: LiveMomentKind,
  name: string,
  key: string,
  taskTitle: string | null,
  onARoll = false,
): string {
  const title = taskTitle ? `"${taskTitle}"` : 'a task'
  const options: Record<LiveMomentKind, string[]> = {
    completed: onARoll
      ? [`${name} is on a roll today — another one done! 🔥`]
      : [
          `Wow, ${name} just wrapped up ${title}! 🎉`,
          `${name} crossed ${title} off the list. Onto the next one!`,
        ],
    started: [
      `${name} is diving into ${title}. Let's go! 🚀`,
      `Game on: ${name} just started ${title}.`,
    ],
    resumed: [`${name} is back on ${title}.`],
    paused: [`${name} hit pause on ${title} for a moment.`],
    clock_in: [
      `Good to see you, ${name}! ☀️`,
      `${name} just clocked in. The team is stronger already!`,
    ],
    break: [
      `Looks like ${name} is going for a well-earned rest. ☕`,
      `${name} is recharging the batteries. 🔋`,
    ],
    back: [`Welcome back, ${name}! Fully recharged? ⚡`],
    clock_out: [
      `${name} is finished for the day. Great work! 🌙`,
      `That's a wrap for ${name} today. See you tomorrow! 👋`,
    ],
    goal_completed: [`Huge! ${name} helped close out a goal. 🏆`],
    pr_merged: [`Code shipped! ${name}'s pull request just got merged. 🚢`],
  }
  const list = options[moment]
  let hash = 0
  for (let i = 0; i < key.length; i++)
    hash = (hash * 31 + key.charCodeAt(i)) | 0
  return list[Math.abs(hash) % list.length]
}

export function firstName(displayName: string | null | undefined) {
  const name = (displayName ?? '').trim()
  if (!name) return 'Someone'
  if (name.includes('@')) return name.split('@')[0]
  return name.split(/\s+/)[0]
}
