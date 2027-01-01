import { useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useTimer } from '@/hooks/useTimer'
import { useWorkspaceTaskActions } from '@/hooks/useWorkspaceTaskActions'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useTaskLinks } from '@/hooks/useTaskLinks'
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

const NO_TASKS: WorkspaceTask[] = []

// A single Goal's tasks + subtasks (Task -> Subtask is the only hierarchy
// level a Goal allows). Mirrors useWorkspaceTasks.ts's realtime pattern,
// scoped by goal_id instead of "flat tasks in this workspace", and shares
// its mutation logic via useWorkspaceTaskActions so both views stay in sync.
export function useGoalDetail(
  goalId: string,
  workspaceId: string,
  user: AuthUser | null,
  members: WorkspaceMember[],
  onComplete?: (task: WorkspaceTask) => void,
  isPersonal = false,
  ideaId: string | null = null,
) {
  const userId = user?.id
  // Held with its origin, so the completion below only ever sees data the
  // server has confirmed. Goal tasks are not cached on this device (yet), so
  // nothing is read from or written to disk here.
  const snapshot = useWorkspaceSnapshot<WorkspaceTask[]>({
    userId,
    workspaceId,
    scope: goalId,
    descriptor: SNAPSHOTS.tasks,
    initial: NO_TASKS,
    persist: false,
  })
  const { data: tasks, setData: setTasks, confirm } = snapshot
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const now = useTimer()
  const onCompleteRef = useRef(onComplete)

  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  useEffect(() => {
    if (!userId || !goalId) {
      setReady(true)
      return
    }
    let cancelled = false
    const supabase = createClient()

    let latest = 0
    const fetchTasks = async (showLoading: boolean) => {
      const request = ++latest
      if (showLoading) setReady(false)
      const loaded = await loadTaskList(supabase, workspaceId, goalId)
      // Only the newest answer counts: an older one can arrive after it.
      if (cancelled || request !== latest) return
      if (loaded) confirm(loaded)
      else setError("Couldn't load this goal's tasks.")
      setReady(true)
    }

    void fetchTasks(true)

    const stopResync = onResync(() => void fetchTasks(false))

    const stopWatching = watchTasks(supabase, workspaceId, {
      onPeople: () => void fetchTasks(false),
      onTask: change => {
        const id = (
          (change.eventType === 'DELETE' ? change.old : change.new) as {
            id?: string
          }
        ).id
        const row = change.new as WorkspaceTaskRow
        // Gone, or now in another Goal (or in none).
        if (change.eventType === 'DELETE' || row.goal_id !== goalId) {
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
  }, [userId, goalId, workspaceId, confirm, setTasks])

  const { waitingFor } = useTaskLinks(workspaceId, userId)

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
    moveTask,
    reassignTask,
    blockerActions,
  } = useWorkspaceTaskActions({
    workspaceId,
    userId,
    members,
    tasks,
    setTasks,
    setError,
    onComplete: task => onCompleteRef.current?.(task),
    now,
    isPersonal,
  })

  const addTask = (
    event: Parameters<typeof addTaskAction>[0],
    form: Parameters<typeof addTaskAction>[1],
    parentTaskId: string | null = null,
    assignedTo: string | string[] | null = null,
  ) => addTaskAction(event, form, parentTaskId, assignedTo, goalId, ideaId)

  const reorderTasks = (fromIndex: number, toIndex: number) => {
    if (!userId) return
    const rootTasks = tasks.filter(task => task.parentTaskId === null)
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= rootTasks.length ||
      toIndex >= rootTasks.length
    )
      return

    const reorderedRoots = [...rootTasks]
    const [movedTask] = reorderedRoots.splice(fromIndex, 1)
    reorderedRoots.splice(toIndex, 0, movedTask)
    const positionById = new Map(
      reorderedRoots.map((task, index) => [task.id, (index + 1) * 1000]),
    )

    setTasks(current => {
      const remaining = current.filter(task => task.parentTaskId !== null)
      return [
        ...reorderedRoots,
        ...remaining.filter(task => !positionById.has(task.id)),
      ]
    })

    void saveTaskOrder(reorderedRoots.map(task => task.id)).then(saved => {
      if (!saved) setError("Couldn't save the new order.")
    })
  }

  // Same auto-complete-on-planned-time behavior as flat tasks (useWorkspaceTasks.ts) —
  // goal tasks use the identical execution model, and now the identical code.
  useTaskAutoCompletion({
    tasks: snapshot.authoritative,
    userId,
    isPersonal,
    now,
    setTasks,
    setError,
    onComplete,
    belongsInList: task => task.goalId === goalId,
  })

  return {
    tasks,
    ready,
    error,
    addTask,
    updateTask,
    startTask,
    pauseTask,
    emergencyStopTask,
    finishTask,
    reopenTask,
    clearCompletedTasks,
    deleteTask,
    moveTask,
    reorderTasks,
    reassignTask,
    blockerActions,
    getLiveSeconds: (task: WorkspaceTask) => getWorkspaceLiveSeconds(task, now),
    blockingTasksFor: waitingFor,
  }
}
