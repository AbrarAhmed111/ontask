import { useEffect, useState } from 'react'
import {
  ActivityEvent,
  TaskEventRow,
  rowToEvent,
} from '@/hooks/useWorkspaceActivity'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

const LIMIT = 20

// What has happened to one task, newest first, for its open panel. Null until
// it is known. `version` is anything that changes with the task: it is asked
// for again then, so the panel needs no channel of its own.
export function useTaskActivity(
  taskId: string,
  version: string,
): ActivityEvent[] | null {
  const [found, setFound] = useState<{
    taskId: string
    events: ActivityEvent[]
  } | null>(null)
  useEffect(() => {
    let cancelled = false
    const read = () => {
      void createClient()
        .from('task_events')
        .select('*')
        .eq('task_id', taskId)
        .order('created_at', { ascending: false })
        .limit(LIMIT)
        .then(({ data, error }) => {
          if (cancelled || error || !data) return
          setFound({ taskId, events: (data as TaskEventRow[]).map(rowToEvent) })
        })
    }
    // The change is written just after it shows on screen.
    const timer = setTimeout(read, 400)
    const stop = onResync(read)
    return () => {
      cancelled = true
      clearTimeout(timer)
      stop()
    }
  }, [taskId, version])
  return found?.taskId === taskId ? found.events : null
}
