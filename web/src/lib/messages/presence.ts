// Whether somebody is there: what their browser last said, and what they chose.

export type PresenceState = 'online' | 'away' | 'dnd' | 'offline'
export type PresenceChoice = 'auto' | 'away' | 'dnd'

export type PresenceRow = {
  user_id: string
  state: 'online' | 'away' | 'offline'
  choice: PresenceChoice
  dnd_until: string | null
  seen_at: string
}

export const HEARTBEAT_MS = 2 * 60_000
// Two beats and a bit: a laptop that was shut does not say goodbye.
export const STALE_MS = 5 * 60_000

export const isDoNotDisturb = (
  row: Pick<PresenceRow, 'choice' | 'dnd_until'> | undefined,
  now = Date.now(),
) =>
  row?.choice === 'dnd' &&
  (row.dnd_until === null || Date.parse(row.dnd_until) > now)

export function presenceOf(
  row: PresenceRow | undefined,
  now = Date.now(),
): PresenceState {
  if (
    !row ||
    row.state === 'offline' ||
    now - Date.parse(row.seen_at) > STALE_MS
  )
    return 'offline'
  if (isDoNotDisturb(row, now)) return 'dnd'
  return row.choice === 'away' || row.state === 'away' ? 'away' : 'online'
}

export const PRESENCE_LABEL: Record<PresenceState, string> = {
  online: 'Online',
  away: 'Away',
  dnd: 'Do not disturb',
  offline: 'Offline',
}

export function presenceText(
  row: PresenceRow | undefined,
  now = Date.now(),
): string {
  const state = presenceOf(row, now)
  if (state !== 'offline' || !row) return PRESENCE_LABEL[state]
  const minutes = Math.max(
    1,
    Math.round((now - Date.parse(row.seen_at)) / 60_000),
  )
  if (minutes < 60) return `Active ${minutes} min ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `Active ${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 7)
    return days === 1 ? 'Active yesterday' : `Active ${days} days ago`
  return `Last seen ${new Date(row.seen_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`
}
