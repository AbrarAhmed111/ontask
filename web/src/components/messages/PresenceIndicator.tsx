'use client'

import { useChatHere } from '@/components/messages/ChatContext'
import {
  PRESENCE_LABEL,
  PresenceState,
  presenceOf,
} from '@/lib/messages/presence'

const COLOUR: Record<PresenceState, string> = {
  online: 'bg-emerald-500',
  away: 'bg-amber-400',
  dnd: 'bg-rose-500',
  offline: 'bg-slate-300',
}

export function PresenceDot({
  state,
  className = '',
}: {
  state: PresenceState
  className?: string
}) {
  return (
    <span
      className={`inline-grid h-2.5 w-2.5 shrink-0 place-items-center rounded-full ${COLOUR[state]} ${className}`}
    >
      {state === 'dnd' && (
        <span className="h-[2px] w-1.5 rounded-full bg-surface" />
      )}
      <span className="sr-only">{PRESENCE_LABEL[state]}</span>
    </span>
  )
}

// On the corner of somebody's picture; nothing while they are offline.
export function PresenceIndicator({ userId }: { userId: string }) {
  const { presence } = useChatHere()
  const state = presenceOf(presence.rows.get(userId), presence.now)
  if (state === 'offline') return null
  return (
    <PresenceDot
      state={state}
      className="absolute -bottom-0.5 -right-0.5 ring-2 ring-panel"
    />
  )
}
