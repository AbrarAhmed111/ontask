import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useTimer } from '@/hooks/useTimer'
import { useWorkspaceTaskActions } from '@/hooks/useWorkspaceTaskActions'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useTaskAutoCompletion } from '@/hooks/useTaskAutoCompletion'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import { loadTaskList } from '@/lib/tasks/loadTaskLists'
import { saveTaskOrder } from '@/lib/tasks/saveTaskOrder'
import { watchTasks } from '@/lib/tasks/taskFeed'
import {
  WorkspaceTaskRow,
  getWorkspaceLiveSeconds,
  rowToTask,
} from '@/lib/tasks/workspaceMappers'
import type { AuthUser } from '@/hooks/useAuth'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { onResync } from '@/lib/realtime/onResync'

export { getWorkspaceLiveSeconds }

// Ordinary (non-Goal) workspace tasks — permanently flat: hierarchy and
// dependencies only exist inside Goals (useGoalDetail.ts). Realtime via
// Supabase, following the same pattern as useWorkspaceActivity.ts etc.
//
// The list is also cached on this device (namespaced by user AND workspace) and
// shown from there on a repeat visit while the real list is fetched. What the
// cache may and may not do is the point of useWorkspaceSnapshot: it fills the
// screen sooner, but only a list the server has confirmed this session is
// handed to anything that acts on it -- auto-completing a task included (see
// useTaskAutoCompletion). A cached "working" task that ran out of time while the
// app was closed is shown, and is completed only if Supabase says it still is.
const NO_TASKS: WorkspaceTask[] = []
// The flat list holds goal-less tasks only; goal tasks are useGoalDetail's.
const isFlatTask = (task: WorkspaceTask) => task.goalId === null

export function useWorkspaceTasks(
  workspaceId: string,
  user: AuthUser | null,
  members: WorkspaceMember[],
  onComplete?: (task: WorkspaceTask) => void,
  isPersonal = false,
) {
  const userId = user?.id
  const snapshot = useWorkspaceSnapshot<WorkspaceTask[]>({
    userId,
    workspaceId,
    descriptor: SNAPSHOTS.tasks,
    initial: NO_TASKS,
  })
  const { data: tasks, setData: setTasks, confirm } = snapshot
  const [actionError, setError] = useState<string | null>(null)
  const now = useTimer()
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const status = useFetchStatus(snapshot, fetchKey, {
    load: "Couldn't load workspace tasks.",
    refresh: "Couldn't refresh tasks — you may be seeing an out-of-date list.",
  })
  const { failed: markFailed, succeeded: markSucceeded } = status
  const { ready } = status
  // A failed refresh, or a failed action (add, start, ...).
  const error = status.error ?? actionError

  useEffect(() => {
    if (!userId || !workspaceId || !fetchKey) return
    let cancelled = false
    const supabase = createClient()

    let latest = 0
    const fetchTasks = async () => {
      const request = ++latest
      const loaded = await loadTaskList(supabase, workspaceId, null)
      // Only the newest answer counts: an older one can arrive after it.
      if (cancelled || request !== latest) return
      if (!loaded) {
        // Whatever is already shown (cached) stays: a failed refresh must
        // not blank the list, and must not pretend it is current.
        markFailed()
        return
      }
      confirm(loaded)
      markSucceeded()
    }

    void fetchTasks()

    // Timer state is never trusted from memory alone across a reconnect —
    // a dropped websocket (laptop sleep, network blip) can silently miss
    // postgres_changes events, so coming back online, or back into the tab
    // after long enough for the socket to have dropped (see onResync),
    // re-derives the full task list from the database.
    const stopResync = onResync(() => void fetchTasks())

    const stopWatching = watchTasks(supabase, workspaceId, {
      onPeople: () => void fetchTasks(),
      onTask: change => {
        const id = (
          (change.eventType === 'DELETE' ? change.old : change.new) as {
            id?: string
          }
        ).id
        const row = change.new as WorkspaceTaskRow
        // A task in a Goal belongs to useGoalDetail's list, not this one.
        if (change.eventType === 'DELETE' || row.goal_id) {
          setTasks(current =>
            current.some(t => t.id === id)
              ? current.filter(t => t.id !== id)
              : current,
          )
          return
        }
        const incoming = rowToTask(row)
        setTasks(current => {
          const exists = current.some(t => t.id === incoming.id)
          return exists
            ? current.map(t =>
                t.id === incoming.id
                  ? {
                      ...incoming,
                      collaborators: t.collaborators ?? [],
                      totalFocusSeconds: t.totalFocusSeconds,
                    }
                  : t,
              )
            : [...current, incoming]
        })
      },
    })

    return () => {
      cancelled = true
      stopResync()
      stopWatching()
    }
  }, [
    userId,
    workspaceId,
    fetchKey,
    confirm,
    setTasks,
    markFailed,
    markSucceeded,
  ])

  // A new task that goes in a Goal is not shown in this list.
  const setFlatTasks: typeof setTasks = useCallback(
    next =>
      setTasks(current =>
        (typeof next === 'function' ? next(current) : next).filter(isFlatTask),
      ),
    [setTasks],
  )
  const {
    addTask: addTaskAction,
    updateTask,
    startTask,
    pauseTask,
    emergencyStopTask,
    finishTask,
    reopenTask,
    clearCompletedTasks,
    deleteTask,
    reassignTask,
    blockerActions,
  } = useWorkspaceTaskActions({
    workspaceId,
    userId,
    members,
    tasks,
    setTasks: setFlatTasks,
    setError,
    onComplete: task => onCompleteRef.current?.(task),
    now,
    isPersonal,
  })

  // Flat tasks never have a parent, so that one is fixed at null here. With a
  // goal, the task is created there and arrives through that Goal's own list.
  const addTask = (
    event: Parameters<typeof addTaskAction>[0],
    form: Parameters<typeof addTaskAction>[1],
    _parentTaskId: string | null = null,
    assignedTo: string | string[] | null = null,
    goalId: string | null = null,
    ideaId: string | null = null,
    onSaved?: (taskId: string) => void,
  ) => addTaskAction(event, form, null, assignedTo, goalId, ideaId, onSaved)

  const reorderTasks = (fromIndex: number, toIndex: number) => {
    if (!userId) return
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= tasks.length ||
      toIndex >= tasks.length
    )
      return

    const reordered = [...tasks]
    const [movedTask] = reordered.splice(fromIndex, 1)
    reordered.splice(toIndex, 0, movedTask)
    setTasks(reordered)

    void saveTaskOrder(reordered.map(task => task.id)).then(saved => {
      if (!saved) setError("Couldn't save the new order.")
    })
  }

  // Completing a task whose planned time ran out. Fed only server-confirmed
  // data (`snapshot.authoritative` is null while the list is cache-only), and
  // de-duplicated per timer run -- see hooks/useTaskAutoCompletion.ts.
  useTaskAutoCompletion({
    tasks: snapshot.authoritative,
    userId,
    isPersonal,
    now,
    setTasks,
    setError,
    onComplete,
    belongsInList: isFlatTask,
  })

  const activeTask = tasks.find(task => task.status === 'working')

  return {
    tasks,
    ready,
    error,
    activeTask,
    addTask,
    updateTask,
    startTask,
    pauseTask,
    emergencyStopTask,
    finishTask,
    reopenTask,
    clearCompletedTasks,
    deleteTask,
    reassignTask,
    reorderTasks,
    blockerActions,
    getLiveSeconds: (task: WorkspaceTask) => getWorkspaceLiveSeconds(task, now),
  }
}
