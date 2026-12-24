'use client'

import { useEffect, useState } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import { joinPresence } from '@/lib/realtime/presenceChannel'

// Who currently has this workspace open — a Supabase Realtime Presence
// channel, purely ephemeral/in-memory on Supabase's side (no table, no
// migration). "Online" means "has this workspace's tab open right now",
// not last-seen — the presence set is cleared the moment a tab closes or
// loses its connection.
export function useWorkspacePresence(
  workspaceId: string,
  user: AuthUser | null,
) {
  const userId = user?.id
  const [onlineUserIds, setOnlineUserIds] = useState<Set<string>>(new Set())

  useEffect(() => {
    if (!userId || !workspaceId) {
      setOnlineUserIds(new Set())
      return
    }
    const connection = joinPresence(
      `presence:workspace:${workspaceId}`,
      userId,
      { online_at: new Date().toISOString() },
      state => setOnlineUserIds(new Set(Object.keys(state))),
    )

    return () => {
      setOnlineUserIds(new Set())
      connection.leave()
    }
  }, [userId, workspaceId])

  return onlineUserIds
}
