'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import { refreshAlerts } from '@/lib/alerts/badge'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast } from '@/lib/toast'
import {
  NotificationRow,
  notificationsByPlace,
} from '@/lib/workspaceNotifications'

const MAX_UNREAD = 1000
// They go into the address of the request.
const IDS_PER_REQUEST = 100

// What is unread behind each card of the workspaces page, which has no bell.
// Without an answer there are no numbers: the page works as well without them.
export function useUnreadByPlace(user: AuthUser) {
  const userId = user.id
  const [places, setPlaces] = useState<Record<string, string[]>>({})
  const latest = useRef(0)

  const load = useCallback(async () => {
    const request = ++latest.current
    const { data, error } = await createClient()
      .from('notifications')
      .select('*, workspaces(slug, type, name, accent)')
      .eq('user_id', userId)
      .is('read_at', null)
      .order('created_at', { ascending: false })
      .limit(MAX_UNREAD)
    if (error || request !== latest.current) return
    setPlaces(notificationsByPlace((data ?? []) as NotificationRow[]))
  }, [userId])

  useEffect(() => {
    void load()
    const requests = latest
    const supabase = createClient()
    const refresh = coalesce(() => {
      void load()
      void refreshAlerts(userId)
    }, REALTIME_COALESCE_MS)
    const name = `notifications-${userId}-by-place`
    const channel = supabase
      .channel(name)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'notifications',
          filter: `user_id=eq.${userId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(name))
    const stopResync = onResync(() => void load())
    return () => {
      // An answer that is still on its way is not for this page any more.
      requests.current++
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, load])

  const markRead = async (place: string) => {
    const ids = places[place] ?? []
    setPlaces(current => ({ ...current, [place]: [] }))
    const now = new Date().toISOString()
    for (let at = 0; at < ids.length; at += IDS_PER_REQUEST) {
      const { error } = await createClient()
        .from('notifications')
        .update({ read_at: now })
        .in('id', ids.slice(at, at + IDS_PER_REQUEST))
      if (error) {
        showErrorToast("Couldn't update notifications.")
        break
      }
    }
    void load()
    void refreshAlerts(userId)
  }

  return {
    unreadOf: (place: string) => places[place]?.length ?? 0,
    markRead,
  }
}
