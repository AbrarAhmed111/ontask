import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { readAll } from '@/lib/supabase/readAll'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useTaskAutoCompletion } from '@/hooks/useTaskAutoCompletion'
import { useTimer } from '@/hooks/useTimer'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { useWorkspaceTaskActions } from '@/hooks/useWorkspaceTaskActions'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import {
  TaskDependencyRow,
  blockingTasksFor,
  rowToDependency,
  tasksById,
} from '@/lib/goals/dependencies'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import {
  TaskCollaboratorRow,
  TaskFocusTotalRow,
  WorkspaceTaskRow,
  attachTaskCollaborators,
  attachTaskFocusTotals,
  getWorkspaceLiveSeconds,
  rowToTask,
  rowToTaskCollaborator,
} from '@/lib/tasks/workspaceMappers'
import type { AuthUser } from '@/hooks/useAuth'
import type {
  TaskDependency,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

const NO_TASKS: WorkspaceTask[] = []
const isShown = (task: WorkspaceTask) => task.completedClearedAt == null

// Every task of a workspace that has not been cleared, inside a Goal or not,
// for the Tasks page. The overview loads the same tasks list by list
// (useWorkspaceTasks, useGoalDetail); here they are one list, so a card can
// move and a day can fill up whatever Goal the task is in. The changes
// themselves are the shared ones (useWorkspaceTaskActions).
export function useBoardTasks(
  workspaceId: string,
  user: AuthUser | null,
  members: WorkspaceMember[],
  onComplete?: (task: WorkspaceTask) => void,
  isPersonal = false,
  // False where the page already watches the same tasks for their time running
  // out.
  completesTasks = true,
) {
  const userId = user?.id
  const snapshot = useWorkspaceSnapshot<WorkspaceTask[]>({
    userId,
    workspaceId,
    // Not the overview's list, which holds only tasks outside a Goal.
    scope: 'all',
    descriptor: SNAPSHOTS.tasks,
    initial: NO_TASKS,
  })
  const { data: tasks, setData: setTasks, confirm } = snapshot
  const [dependencies, setDependencies] = useState<TaskDependency[]>([])
  const [actionError, setError] = useState<string | null>(null)
  const now = useTimer()
  const onCompleteRef = useRef(onComplete)
  useEffect(() => {
    onCompleteRef.current = onComplete
  }, [onComplete])

  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const {
    ready,
    error: fetchError,
    failed,
    succeeded,
  } = useFetchStatus(snapshot, fetchKey, {
    load: "Couldn't load this workspace's tasks.",
    refresh: "Couldn't refresh tasks — you may be seeing an out-of-date list.",
  })

  useEffect(() => {
    if (!fetchKey) return
    let cancelled = false
    const supabase = createClient()

    // How long each person has worked, asked for only where a card shows it:
    // the lists holding a task more than one person is on.
    const readFocusTotals = async (loaded: WorkspaceTask[]) => {
      const lists = new Set(
        loaded
          .filter(task => (task.collaborators?.length ?? 0) > 1)
          .map(task => task.goalId),
      )
      const results = await Promise.all(
        [...lists].map(goalId =>
          supabase.rpc('list_workspace_task_focus_totals', {
            p_workspace_id: workspaceId,
            p_goal_id: goalId,
          }),
        ),
      )
      return results.flatMap(({ data }) => (data ?? []) as TaskFocusTotalRow[])
    }

    let latest = 0
    const fetchTasks = async () => {
      const request = ++latest
      const [taskRows, collaboratorRows, dependencyRows] = await Promise.all([
        readAll<WorkspaceTaskRow>((from, to) =>
          supabase
            .from('workspace_tasks')
            .select('*')
            .eq('workspace_id', workspaceId)
            .is('completed_cleared_at', null)
            .order('position', { ascending: true })
            .order('id', { ascending: true })
            .range(from, to),
        ),
        readAll<TaskCollaboratorRow>((from, to) =>
          supabase
            .from('task_collaborators')
            .select('*')
            .eq('workspace_id', workspaceId)
            .is('removed_at', null)
            .order('id', { ascending: true })
            .range(from, to),
        ),
        readAll<TaskDependencyRow>((from, to) =>
          supabase
            .from('task_dependencies')
            .select('*')
            .eq('workspace_id', workspaceId)
            .order('id', { ascending: true })
            .range(from, to),
        ),
      ])
      // Only the newest answer counts: an older one can arrive after it.
      if (cancelled || request !== latest) return
      if (taskRows.error || collaboratorRows.error) {
        failed()
        return
      }
      const loaded = attachTaskCollaborators(
        taskRows.data.map(rowToTask),
        collaboratorRows.data.map(rowToTaskCollaborator),
      )
      const totals = await readFocusTotals(loaded)
      if (cancelled || request !== latest) return
      confirm(attachTaskFocusTotals(loaded, totals))
      if (!dependencyRows.error)
        setDependencies(dependencyRows.data.map(rowToDependency))
      succeeded()
    }

    const refetch = coalesce(() => void fetchTasks(), REALTIME_COALESCE_MS)
    refetch.run()
    const stopResync = onResync(refetch.run)

    const filter = `workspace_id=eq.${workspaceId}`
    const name = `workspace-board-${workspaceId}`
    const channel = supabase
      .channel(name)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'workspace_tasks', filter },
        payload => {
          if (cancelled) return
          if (payload.eventType === 'DELETE') {
            const deletedId = (payload.old as { id?: string }).id
            if (deletedId)
              setTasks(current => current.filter(t => t.id !== deletedId))
            return
          }
          const incoming = rowToTask(payload.new as WorkspaceTaskRow)
          setTasks(current => {
            if (!isShown(incoming))
              return current.filter(t => t.id !== incoming.id)
            return current.some(t => t.id === incoming.id)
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
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_collaborators', filter },
        refetch.run,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'task_dependencies', filter },
        refetch.run,
      )
      .subscribe(trackChannelStatus(name))

    return () => {
      cancelled = true
      refetch.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [workspaceId, fetchKey, confirm, setTasks, failed, succeeded])

  const actions = useWorkspaceTaskActions({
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

  useTaskAutoCompletion({
    tasks: completesTasks ? snapshot.authoritative : null,
    userId,
    isPersonal,
    now,
    setTasks,
    setError,
    onComplete,
    belongsInList: isShown,
  })

  const byId = useMemo(() => tasksById(tasks), [tasks])
  const waitingOn = useCallback(
    (taskId: string) =>
      blockingTasksFor(taskId, dependencies, byId).map(task => task.name),
    [dependencies, byId],
  )

  const clearError = useCallback(() => setError(null), [])

  // The database clears one list at a time: the tasks outside a Goal, or one
  // Goal's.
  const clearDone = (done: WorkspaceTask[]) => {
    for (const goalId of new Set(done.map(task => task.goalId)))
      actions.clearCompletedTasks(goalId)
  }

  return {
    ...actions,
    tasks,
    byId,
    ready,
    error: fetchError ?? actionError,
    clearError,
    waitingOn,
    clearDone,
    now,
    getLiveSeconds: (task: WorkspaceTask) => getWorkspaceLiveSeconds(task, now),
  }
}
