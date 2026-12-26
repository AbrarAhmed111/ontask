'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { TYPING_HOLD_MS } from '@/hooks/useTaskPresence'
import { joinPresence } from '@/lib/realtime/presenceChannel'

// Who is writing in a conversation that is on screen. The topic is private:
// only those in the conversation may join it.
export function useTyping(conversationId: string, userId: string) {
  const [typing, setTyping] = useState<string[]>([])
  const publish = useRef<(isTyping: boolean) => void>(() => {})
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const isTyping = useRef(false)

  useEffect(() => {
    const connection = joinPresence(
      `presence:conversation:${conversationId}`,
      userId,
      { typing: false },
      state =>
        setTyping(previous => {
          const next = Object.entries(state)
            .filter(
              ([id, metas]) => id !== userId && metas.some(meta => meta.typing),
            )
            .map(([id]) => id)
            .sort()
          return next.join() === previous.join() ? previous : next
        }),
    )
    publish.current = value => connection.update({ typing: value })
    return () => {
      publish.current = () => {}
      if (timer.current) clearTimeout(timer.current)
      isTyping.current = false
      setTyping([])
      connection.leave()
    }
  }, [conversationId, userId])

  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    if (!isTyping.current) return
    isTyping.current = false
    publish.current(false)
  }, [])
  const pulse = useCallback(() => {
    if (!isTyping.current) {
      isTyping.current = true
      publish.current(true)
    }
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(stop, TYPING_HOLD_MS)
  }, [stop])

  return { typing, pulse, stop }
}
