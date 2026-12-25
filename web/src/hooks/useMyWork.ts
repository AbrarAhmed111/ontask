import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useTaskAutoCompletion } from '@/hooks/useTaskAutoCompletion'
import { useTimer } from '@/hooks/useTimer'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useWorkspaceTaskActions } from '@/hooks/useWorkspaceTaskActions'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import {
  MyTask,
  MyTaskWorkspace,
  MyWorkRow,
  isMyOpenTask,
  rowToMyTask,
} from '@/lib/planning/myWork'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { mapAuthoritative } from '@/lib/snapshots/snapshotState'
import { isMissingFunctionError } from '@/lib/tasks/autoCompletion'
import { getWorkspaceLiveSeconds } from '@/lib/tasks/workspaceMappers'
import type { AuthUser } from '@/hooks/useAuth'
import type { WorkspaceMember, WorkspaceTask } from '@/types/workspace'

const NO_ITEMS: MyTask[] = []
// Kept in memory only. It mixes workspaces, so a copy on disk could outlive the
// access to one of them.
const MY_WORK: SnapshotDescriptor<MyTask[]> = {
  entity: 'my-work',
  validate: (value): value is MyTask[] => value === NO_ITEMS,
}

// Every open task the signed-in person is on, in all their workspaces, kept
// live, with the same changes the other task lists make
// (useWorkspaceTaskActions). `home` is their Personal Workspace: a task added
// here goes there. `members` are the people of the workspace whose task is
// being edited, for handing it to someone.
export function useMyWork(
  user: AuthUser | null,
  home: MyTaskWorkspace | null,
  members: WorkspaceMember[],
  onComplete?: (task: WorkspaceTask) => void,
) {
  const userId = user?.id
  const snapshot = useWorkspaceSnapshot<MyTask[]>({
    userId,
    scope: 'mine',
    descriptor: MY_WORK,
    initial: NO_ITEMS,
    persist: false,
  })
  const { data: all, setData: setAll, confirm } = snapshot
  const [actionError, setError] = useState<string | null>(null)
  // The database function arrives with a migration that may not be applied yet.
  const [available, setAvailable] = useState(true)
  const now = useTimer()

  const fetchKey = userId ?? null
  const {
    ready,
    error: fetchError,
    failed,
    succeeded,
  } = useFetchStatus(snapshot, fetchKey, {
    load: "Couldn't load your work.",
    refresh: "Couldn't refresh your work — this list may be out of date.",
  })

  const homeRef = useRef(home)
  homeRef.current = home
  // The task actions think in tasks; everything else about a task stays with it.
  const setTasks = useCallback(
    (updater: (current: WorkspaceTask[]) => WorkspaceTask[]) =>
      setAll(current => {
        const byId = new Map(current.map(item => [item.task.id, item]))
        return updater(current.map(item => item.task)).flatMap(task => {
          const item = byId.get(task.id)
          if (item) return [item.task === task ? item : { ...item, task }]
          const workspace = homeRef.current
          return workspace && task.workspaceId === workspace.id
            ? [
                {
                  task,
                  workspace,
                  goalName: null,
                  parentName: null,
                  subtasks: 0,
                  openSubtasks: 0,
                  waitingOn: [],
                  people: [],
                  labels: [],
                },
              ]
            : []
        })
      }),
    [setAll],
  )

  const allRef = useRef(all)
  allRef.current = all
  useEffect(() => {
    if (!fetchKey) return
    let cancelled = false
    const supabase = createClient()

    let latest = 0
    const fetchWork = async () => {
      const request = ++latest
      const { data, error } = await supabase.rpc('list_my_work')
      // Only the newest answer counts: an older one can arrive after it.
      if (cancelled || request !== latest) return
      if (error) {
        if (isMissingFunctionError(error)) setAvailable(false)
        failed()
        return
      }
      setAvailable(true)
      confirm(((data ?? []) as MyWorkRow[]).map(rowToMyTask))
      succeeded()
    }
    const refetch = coalesce(() => void fetchWork(), REALTIME_COALESCE_MS)
    refetch.run()
    const stopResync = onResync(refetch.run)

    // A change to a task on the list, to its subtasks, to one it waits for, or
    // anything in the Personal Workspace, where a task needs nobody on it to be
    // yours. Being put on a task elsewhere changes `task_collaborators`.
    type Row = { id?: string; workspace_id?: string; parent_task_id?: string }
    const concernsMe = ({ id, workspace_id, parent_task_id }: Row) =>
      (workspace_id !== undefined && workspace_id === homeRef.current?.id) ||
      allRef.current.some(
        ({ task, waitingOn }) =>
          task.id === id ||
          task.id === parent_task_id ||
          task.parentTaskId === id ||
          waitingOn.some(blocking => blocking.id === id),
      )
    const name = `my-work-${fetchKey}`
    const channel = supabase
      .channel(name)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_tasks' },
        payload => {
          const row = payload.eventType === 'DELETE' ? payload.old : payload.new
          if (concernsMe(row as Row)) refetch.run()
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_collaborators' },
        payload => {
          const part = payload.new as { user_id?: string; task_id?: string }
          if (part.user_id === fetchKey || concernsMe({ id: part.task_id }))
            refetch.run()
        },
      )
      .subscribe(trackChannelStatus(name))

    return () => {
      cancelled = true
      refetch.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [fetchKey, confirm, failed, succeeded])

  const items = useMemo(
    () => all.filter(item => isMyOpenTask(item, userId)),
    [all, userId],
  )
  const tasks = useMemo(() => all.map(item => item.task), [all])

  const actions = useWorkspaceTaskActions({
    workspaceId: home?.id ?? '',
    userId,
    members,
    tasks,
    setTasks,
    setError,
    onComplete,
    now,
  })

  const authoritative = useMemo(
    () =>
      mapAuthoritative(snapshot.authoritative, confirmed =>
        confirmed.map(item => item.task),
      ),
    [snapshot.authoritative],
  )
  useTaskAutoCompletion({
    tasks: authoritative,
    userId,
    // Only says who may run the timer of a task nobody is on, which this list
    // has only for the Personal Workspace.
    isPersonal: true,
    now,
    setTasks,
    setError,
    onComplete,
    belongsInList: () => true,
  })

  const clearError = useCallback(() => setError(null), [])
  return {
    ...actions,
    items,
    tasks,
    ready,
    available,
    error: available ? (fetchError ?? actionError) : null,
    clearError,
    now,
    getLiveSeconds: (task: WorkspaceTask) => getWorkspaceLiveSeconds(task, now),
  }
}
