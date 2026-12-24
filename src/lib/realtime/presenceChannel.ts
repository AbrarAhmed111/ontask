import type { RealtimeChannel } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/client'

// One Realtime Presence connection per topic, however many components want it.
//
// The Supabase client hands back the channel that already exists for a topic,
// and adding a presence listener to one that has joined throws. So two places
// that show the same task (its notes panel and its edit form) must share a
// connection: the first to join opens it, the last to leave closes it.
//
// Channels are private: the policies on realtime.messages (migration
// 20261224120000) let only workspace members join. Presence is deliberately
// not reported to connectionStatus -- no list depends on it, and a refused
// channel must not hold the page in "reconnecting".

export type PresenceMeta = Record<string, string | number | boolean>
export type PresenceState = Record<string, PresenceMeta[]>

type Participant = {
  meta: PresenceMeta
  onSync: (state: PresenceState) => void
}

type Connection = {
  userId: string
  channel: RealtimeChannel | null
  joined: boolean
  lastSent: string | null
  participants: Set<Participant>
}

const connections = new Map<string, Connection>()

// What this tab shows others: a flag is up if any participant raised it.
function combine(participants: Iterable<Participant>): PresenceMeta {
  const combined: PresenceMeta = {}
  for (const { meta } of participants) {
    for (const [key, value] of Object.entries(meta)) {
      combined[key] =
        typeof value === 'boolean' ? combined[key] === true || value : value
    }
  }
  return combined
}

function send(connection: Connection) {
  if (!connection.channel || !connection.joined) return
  const meta = combine(connection.participants)
  const serialized = JSON.stringify(meta)
  if (serialized === connection.lastSent) return
  connection.lastSent = serialized
  void connection.channel.track(meta)
}

async function open(topic: string, connection: Connection) {
  const supabase = createClient()
  // A private channel is refused if it joins before the session's token is set.
  await supabase.realtime.setAuth()
  // Everyone left (or the user changed) while the token was being read.
  if (connections.get(topic) !== connection) return

  const channel = supabase.channel(topic, {
    config: { private: true, presence: { key: connection.userId } },
  })
  connection.channel = channel
  channel
    .on('presence', { event: 'sync' }, () => {
      const state = channel.presenceState() as unknown as PresenceState
      connection.participants.forEach(p => p.onSync(state))
    })
    .subscribe(status => {
      connection.joined = status === 'SUBSCRIBED'
      // A (re)joined channel knows nothing about this tab yet.
      connection.lastSent = null
      send(connection)
    })
}

export function joinPresence(
  topic: string,
  userId: string,
  meta: PresenceMeta,
  onSync: (state: PresenceState) => void,
) {
  const participant: Participant = { meta, onSync }
  let connection = connections.get(topic)
  if (connection && connection.userId === userId) {
    connection.participants.add(participant)
    if (connection.channel && connection.joined) {
      onSync(connection.channel.presenceState() as unknown as PresenceState)
    }
    send(connection)
  } else {
    if (connection) close(topic, connection)
    connection = {
      userId,
      channel: null,
      joined: false,
      lastSent: null,
      participants: new Set([participant]),
    }
    connections.set(topic, connection)
    void open(topic, connection).catch(() => {
      // Presence is a nicety: without it the page shows nobody else.
    })
  }
  const joinedConnection = connection

  return {
    update(next: PresenceMeta) {
      participant.meta = next
      send(joinedConnection)
    },
    leave() {
      if (!joinedConnection.participants.delete(participant)) return
      if (joinedConnection.participants.size > 0) send(joinedConnection)
      else close(topic, joinedConnection)
    },
  }
}

function close(topic: string, connection: Connection) {
  if (connections.get(topic) === connection) connections.delete(topic)
  connection.joined = false
  if (connection.channel) {
    void createClient().removeChannel(connection.channel)
    connection.channel = null
  }
}
