'use client'

import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import { onResync } from '@/lib/realtime/onResync'
import { TaskFilters, TaskView, readFilters } from '@/lib/tasks/taskFilters'

type TaskViewRow = {
  id: string
  workspace_id: string
  created_by: string
  name: string
  filters: unknown
  shared: boolean
  created_at: string
}

function rowToView(row: TaskViewRow): TaskView {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    createdBy: row.created_by,
    name: row.name,
    filters: readFilters(row.filters),
    shared: row.shared,
    createdAt: row.created_at,
  }
}

const byName = (a: TaskView, b: TaskView) =>
  a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })

const NO_VIEWS: TaskView[] = []

// The saved views this person can open here: their own, and the ones shared
// with the workspace. Who may see, change or delete one is row-level security.
export function useTaskViews(workspaceId: string, userId: string | undefined) {
  const snapshot = useWorkspaceSnapshot<TaskView[]>({
    userId,
    workspaceId,
    descriptor: SNAPSHOTS.taskViews,
    initial: NO_VIEWS,
  })
  const { data: views, setData: setViews, confirm } = snapshot
  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const { succeeded, failed } = useFetchStatus(snapshot, fetchKey, {
    load: "Couldn't load saved views.",
    refresh: "Couldn't refresh saved views.",
  })

  useEffect(() => {
    if (!fetchKey) return
    let cancelled = false
    const supabase = createClient()
    const fetchViews = () => {
      void supabase
        .from('task_views')
        .select('*')
        .eq('workspace_id', workspaceId)
        .then(({ data, error }) => {
          if (cancelled) return
          if (error) {
            failed()
            return
          }
          confirm(((data ?? []) as TaskViewRow[]).map(rowToView).sort(byName))
          succeeded()
        })
    }
    fetchViews()
    const stopResync = onResync(fetchViews)
    const channel = supabase
      .channel(`task-views-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'task_views',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        fetchViews,
      )
      // Not counted in the "Reconnecting…" health check: before the migration
      // is applied this subscription is refused, and that must not hold the
      // notice open. The page's other channels notice a dropped connection.
      .subscribe()
    return () => {
      cancelled = true
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [workspaceId, fetchKey, confirm, succeeded, failed])

  const put = (row: TaskViewRow) =>
    setViews(current =>
      [...current.filter(v => v.id !== row.id), rowToView(row)].sort(byName),
    )

  // Each returns whether it was saved.
  const saveView = async (
    name: string,
    filters: TaskFilters,
    shared: boolean,
  ): Promise<boolean> => {
    if (!userId || !name.trim()) return false
    const { data, error } = await createClient()
      .from('task_views')
      .insert({
        workspace_id: workspaceId,
        created_by: userId,
        name: name.trim(),
        filters,
        shared,
      })
      .select()
      .single()
    if (error || !data) return false
    put(data as TaskViewRow)
    return true
  }

  const updateView = async (
    id: string,
    patch: { filters?: TaskFilters; shared?: boolean },
  ): Promise<boolean> => {
    const { data, error } = await createClient()
      .from('task_views')
      .update(patch)
      .eq('id', id)
      .select()
      .single()
    if (error || !data) return false
    put(data as TaskViewRow)
    return true
  }

  const deleteView = async (id: string): Promise<boolean> => {
    const { data, error } = await createClient()
      .from('task_views')
      .delete()
      .eq('id', id)
      .select('id')
    if (error || !data?.length) return false
    setViews(current => current.filter(v => v.id !== id))
    return true
  }

  return {
    views,
    available: snapshot.origin !== 'empty',
    saveView,
    updateView,
    deleteView,
  }
}
