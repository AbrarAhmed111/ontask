'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  HEARTBEAT_MS,
  PresenceChoice,
  PresenceRow,
  isDoNotDisturb,
} from '@/lib/messages/presence'
import { setChatQuiet } from '@/lib/messages/openConversation'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

// Nobody at the keyboard for this long, or the tab out of sight, is away.
const IDLE_MS = 10 * 60_000
const HIDDEN_MS = 3 * 60_000
const COLUMNS = 'user_id, state, choice, dnd_until, seen_at'

// Says that this person is here, and knows who else is. The database only hands
// out the people somebody is connected with (can_see_person).
export function useChatPresence(userId: string, enabled: boolean) {
  const [rows, setRows] = useState<ReadonlyMap<string, PresenceRow>>(new Map())
  const [now, setNow] = useState(() => Date.now())
  const beat = useRef<() => void>(() => {})
  const load = useRef<() => void>(() => {})

  useEffect(() => {
    if (!enabled || !userId) return
    let cancelled = false
    const supabase = createClient()
    const read = async () => {
      const { data } = await supabase.from('chat_presence').select(COLUMNS)
      if (cancelled || !data) return
      setRows(new Map((data as PresenceRow[]).map(row => [row.user_id, row])))
      setNow(Date.now())
    }
    load.current = () => void read()
    void read()
    const channel = supabase
      .channel(`chat-presence-${userId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_presence' },
        payload => {
          const row = payload.new as PresenceRow
          if (!row?.user_id) return
          setRows(current => new Map(current).set(row.user_id, row))
          // Another tab was closed and said goodbye for this one too.
          if (row.user_id === userId && row.state === 'offline')
            window.setTimeout(() => beat.current(), 500)
        },
      )
      .subscribe(trackChannelStatus(`chat-presence-${userId}`))
    const stopResync = onResync(() => void read())
    // Somebody whose laptop was shut goes offline by the clock alone.
    const clock = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => {
      cancelled = true
      load.current = () => {}
      stopResync()
      window.clearInterval(clock)
      void supabase.removeChannel(channel)
    }
  }, [userId, enabled])

  useEffect(() => {
    if (!enabled || !userId) return
    const supabase = createClient()
    let lastInput = Date.now()
    let hiddenSince = document.visibilityState === 'hidden' ? Date.now() : null
    let said = ''
    let saidAt = 0
    let token = ''
    const state = () => {
      const isAway =
        Date.now() - lastInput > IDLE_MS ||
        (hiddenSince !== null && Date.now() - hiddenSince > HIDDEN_MS)
      return isAway ? 'away' : 'online'
    }
    const say = (force = false) => {
      const next = state()
      if (!force && next === said && Date.now() - saidAt < HEARTBEAT_MS - 5000)
        return
      said = next
      saidAt = Date.now()
      void supabase.rpc('set_presence', { p_state: next }).then(
        () => {},
        () => {},
      )
      void supabase.auth.getSession().then(({ data }) => {
        token = data.session?.access_token ?? ''
      })
    }
    beat.current = () => say(true)
    say()
    const timer = window.setInterval(say, 60_000)
    const onInput = () => {
      const wasIdle = said === 'away'
      lastInput = Date.now()
      if (wasIdle && hiddenSince === null) say()
    }
    const onVisibility = () => {
      hiddenSince = document.visibilityState === 'hidden' ? Date.now() : null
      if (hiddenSince === null) onInput()
    }
    // The page is going: only a request that outlives it gets through.
    const onLeave = () => {
      if (!token) return
      said = ''
      void fetch(
        `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/set_presence`,
        {
          method: 'POST',
          keepalive: true,
          headers: {
            'Content-Type': 'application/json',
            apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ p_state: 'offline' }),
        },
      ).catch(() => {})
    }
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) say(true)
    }
    window.addEventListener('pointerdown', onInput, { passive: true })
    window.addEventListener('keydown', onInput)
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pagehide', onLeave)
    window.addEventListener('pageshow', onShow)
    return () => {
      beat.current = () => {}
      window.clearInterval(timer)
      window.removeEventListener('pointerdown', onInput)
      window.removeEventListener('keydown', onInput)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pagehide', onLeave)
      window.removeEventListener('pageshow', onShow)
    }
  }, [userId, enabled])

  const mine = rows.get(userId)
  const quiet = isDoNotDisturb(mine, now)
  useEffect(() => {
    setChatQuiet(quiet)
    return () => setChatQuiet(false)
  }, [quiet])

  const setChoice = useCallback(
    async (choice: PresenceChoice, until: string | null = null) => {
      const { error } = await createClient().rpc('set_presence_choice', {
        p_choice: choice,
        p_until: until,
      })
      if (error) return false
      setRows(current => {
        const row = current.get(userId)
        return new Map(current).set(userId, {
          user_id: userId,
          state: row?.state ?? 'online',
          seen_at: new Date().toISOString(),
          choice,
          dnd_until: until,
        })
      })
      setNow(Date.now())
      return true
    },
    [userId],
  )

  // Somebody new may be seen, or somebody no longer.
  const refresh = useCallback(() => load.current(), [])

  return useMemo(
    () => ({ rows, now, mine, quiet, setChoice, refresh }),
    [rows, now, mine, quiet, setChoice, refresh],
  )
}
