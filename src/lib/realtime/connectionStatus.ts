// Whether the realtime channels this page opened are healthy. Every hook that
// subscribes passes its channel's status callback through trackChannelStatus;
// the shell shows a "reconnecting" notice while any of them is failing, and
// every live list re-reads once when they all recover (events sent while the
// socket was down are not replayed).
//
// A channel that is removed reports CLOSED, which drops it from the tally, so
// a page that unmounts never leaves a stale "reconnecting" behind.

export type RealtimeHealth = 'live' | 'reconnecting'

type Entry = { name: string; healthy: boolean }

const entries = new Map<number, Entry>()
let seq = 0
let health: RealtimeHealth = 'live'
const healthListeners = new Set<() => void>()
const recoveryListeners = new Set<() => void>()

function recompute() {
  const next: RealtimeHealth = [...entries.values()].some(e => !e.healthy)
    ? 'reconnecting'
    : 'live'
  if (next === health) return
  const recovered = health === 'reconnecting' && next === 'live'
  health = next
  healthListeners.forEach(listener => listener())
  if (recovered) recoveryListeners.forEach(listener => listener())
}

// Pass the result to channel.subscribe(...). `name` is for debugging only.
export function trackChannelStatus(name: string): (status: string) => void {
  const id = ++seq
  return status => {
    if (status === 'SUBSCRIBED') {
      entries.set(id, { name, healthy: true })
    } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') {
      entries.set(id, { name, healthy: false })
    } else {
      entries.delete(id)
    }
    recompute()
  }
}

export function getRealtimeHealth(): RealtimeHealth {
  return health
}

export function subscribeRealtimeHealth(listener: () => void): () => void {
  healthListeners.add(listener)
  return () => {
    healthListeners.delete(listener)
  }
}

// Called once each time realtime goes from reconnecting back to live.
export function onRealtimeRecovered(listener: () => void): () => void {
  recoveryListeners.add(listener)
  return () => {
    recoveryListeners.delete(listener)
  }
}
