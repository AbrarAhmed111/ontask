import type { SupabaseClient } from '@supabase/supabase-js'
import { coalesce, REALTIME_COALESCE_MS } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'

// Live changes to a workspace's tasks, the people on them and what they wait
// for: one channel per workspace, however many lists on the page watch it. Each
// Goal used to open three of its own, and Supabase allows 100 on a connection.

type Change = {
  eventType: string
  new: unknown
  old: unknown
}

export type TaskWatcher = {
  onTask?: (change: Change) => void
  // Somebody was added to, taken off or moved on in some task. At most once per
  // REALTIME_COALESCE_MS.
  onPeople?: () => void
  onLinks?: () => void
}

type Feed = { watchers: Set<TaskWatcher>; stop: () => void }
const feeds = new Map<string, Feed>()

function openFeed(supabase: SupabaseClient, workspaceId: string): Feed {
  const watchers = new Set<TaskWatcher>()
  const tell = (call: (watcher: TaskWatcher) => void) =>
    [...watchers].forEach(call)
  const people = coalesce(() => tell(w => w.onPeople?.()), REALTIME_COALESCE_MS)
  const links = coalesce(() => tell(w => w.onLinks?.()), REALTIME_COALESCE_MS)

  const filter = `workspace_id=eq.${workspaceId}`
  const name = `workspace-task-feed-${workspaceId}`
  const channel = supabase
    .channel(name)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'workspace_tasks', filter },
      change => tell(w => w.onTask?.(change)),
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'task_collaborators', filter },
      people.run,
    )
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'task_dependencies', filter },
      links.run,
    )
    .subscribe(trackChannelStatus(name))

  return {
    watchers,
    stop: () => {
      people.cancel()
      links.cancel()
      void supabase.removeChannel(channel)
    },
  }
}

// Returns the function that stops watching.
export function watchTasks(
  supabase: SupabaseClient,
  workspaceId: string,
  watcher: TaskWatcher,
): () => void {
  let feed = feeds.get(workspaceId)
  if (!feed) {
    feed = openFeed(supabase, workspaceId)
    feeds.set(workspaceId, feed)
  }
  const mine = feed
  mine.watchers.add(watcher)
  return () => {
    mine.watchers.delete(watcher)
    if (mine.watchers.size > 0 || feeds.get(workspaceId) !== mine) return
    feeds.delete(workspaceId)
    mine.stop()
  }
}

// For tests: each starts with no feed open.
export const forgetTaskFeeds = () => feeds.clear()
