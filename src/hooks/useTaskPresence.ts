'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { AuthUser } from '@/hooks/useAuth'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'

// Who else has this task open right now, and whether they are editing it or
// typing a note on it. A Realtime Presence channel per task: in memory on
// Supabase's side, no table, and it is gone the moment a tab closes.

export type TaskViewer = {
  userId: string
  name: string
  editing: boolean
  typing: boolean
}

type PresenceMeta = {
  name: string
  editing: boolean
  typing: boolean
}

// How long a keystroke keeps the "typing" flag up after the last one.
export const TYPING_HOLD_MS = 3000

export function useTaskPresence(
  taskId: string | null,
  user: AuthUser | null,
  name: string,
) {
  const userId = user?.id
  const [viewers, setViewers] = useState<TaskViewer[]>([])
  const stateRef = useRef({ editing: false, typing: false })
  const nameRef = useRef(name)
  const publishRef = useRef<(() => void) | null>(null)
  const typingTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    nameRef.current = name
    publishRef.current?.()
  }, [name])

  useEffect(() => {
    if (!taskId || !userId) {
      setViewers([])
      return
    }
    const supabase = createClient()
    const channelName = `presence:task:${taskId}`
    const channel = supabase.channel(channelName, {
      config: { presence: { key: userId } },
    })
    const track = trackChannelStatus(channelName)

    const publish = () => {
      void channel.track({
        name: nameRef.current,
        editing: stateRef.current.editing,
        typing: stateRef.current.typing,
      } satisfies PresenceMeta)
    }
    publishRef.current = publish

    channel
      .on('presence', { event: 'sync' }, () => {
        const state = channel.presenceState<PresenceMeta>()
        const next: TaskViewer[] = []
        for (const [key, metas] of Object.entries(state)) {
          if (key === userId || metas.length === 0) continue
          const meta = metas[metas.length - 1]
          next.push({
            userId: key,
            name: meta.name,
            editing: meta.editing,
            typing: meta.typing,
          })
        }
        setViewers(next)
      })
      .subscribe(status => {
        track(status)
        if (status === 'SUBSCRIBED') publish()
      })

    return () => {
      publishRef.current = null
      setViewers([])
      void supabase.removeChannel(channel)
    }
  }, [taskId, userId])

  useEffect(() => {
    return () => {
      if (typingTimer.current) clearTimeout(typingTimer.current)
    }
  }, [])

  const setEditing = useCallback((editing: boolean) => {
    if (stateRef.current.editing === editing) return
    stateRef.current.editing = editing
    publishRef.current?.()
  }, [])

  const setTyping = useCallback((typing: boolean) => {
    if (stateRef.current.typing === typing) return
    stateRef.current.typing = typing
    publishRef.current?.()
  }, [])

  // Call on every keystroke: the flag stays up while typing and drops after a
  // short pause.
  const pulseTyping = useCallback(() => {
    setTyping(true)
    if (typingTimer.current) clearTimeout(typingTimer.current)
    typingTimer.current = setTimeout(() => {
      typingTimer.current = null
      setTyping(false)
    }, TYPING_HOLD_MS)
  }, [setTyping])

  return { viewers, setEditing, setTyping, pulseTyping }
}
