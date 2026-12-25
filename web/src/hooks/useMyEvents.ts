import { useEffect } from 'react'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import { EventRow, rowToEvent } from '@/lib/events'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import type { WorkspaceEvent } from '@/types/workspace'

const NO_EVENTS: WorkspaceEvent[] = []
// In memory only, like My Work: it mixes workspaces.
const MY_EVENTS: SnapshotDescriptor<WorkspaceEvent[]> = {
  entity: 'my-events',
  validate: (value): value is WorkspaceEvent[] => value === NO_EVENTS,
}

// The scheduled events meant for the signed-in person, in every workspace they
// belong to, kept live: their own and the ones they are invited to.
export function useMyEvents(userId: string | undefined): WorkspaceEvent[] {
  const { data, confirm } = useWorkspaceSnapshot<WorkspaceEvent[]>({
    userId,
    scope: 'mine',
    descriptor: MY_EVENTS,
    initial: NO_EVENTS,
    persist: false,
  })

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const supabase = createClient()
    const fetchEvents = async () => {
      const { data: rows, error } = await supabase.rpc('list_my_events')
      if (cancelled || error) return
      confirm(((rows ?? []) as EventRow[]).map(rowToEvent))
    }
    const refetch = coalesce(() => void fetchEvents(), REALTIME_COALESCE_MS)
    refetch.run()
    const stopResync = onResync(refetch.run)
    const name = `my-events-${userId}`
    const channel = supabase
      .channel(name)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_events' },
        refetch.run,
      )
      .subscribe(trackChannelStatus(name))
    return () => {
      cancelled = true
      refetch.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, confirm])

  return data
}
