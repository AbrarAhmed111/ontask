import { FormEvent, useRef } from 'react'
import { createClient } from '@/lib/supabase/client'
import { deleteRow } from '@/lib/supabase/deleteRow'
import { showDeletedToast } from '@/lib/trash'
import { accessErrorMessage, isAdminRole } from '@/lib/access'
import { notifyTaskCompletion } from '@/lib/notifications'
import { markIdeaPlannedFromExecution } from '@/lib/ideas/status'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { TaskFormValues } from '@/types'
import { getWorkspaceLiveSeconds } from '@/lib/tasks/workspaceMappers'
import {
  canControlTimer,
  canEmergencyStop,
  canReopenTask,
} from '@/lib/tasks/timerPermissions'
import { shouldReopenOnExtend } from '@/lib/tasks/reopen'
import { myPart, withMyPart } from '@/lib/tasks/participation'
import { changedPlan, planOf, plannedMinutesOf } from '@/lib/tasks/taskForm'
import { useTaskBlockerActions } from '@/hooks/useTaskBlockerActions'

// The timer RPCs say why they turned a request down, in words meant to be read:
// 42501 for someone who isn't on the task, 55000 for a task in the wrong state
// (blocked, or already finished in another tab). Anything else is a fault and
// stays the generic fallback.
export function timerErrorMessage(
  error: { code?: string; message?: string },
  fallback: string,
) {
  if (error.code === '42501' && error.message) return error.message
  if (error.code === '55000' && error.message) {
    const reason = error.message.replace(' -- ', ': ')
    return `${reason.charAt(0).toUpperCase()}${reason.slice(1)}`
  }
  return fallback
}

// Shared task-mutation logic for both the flat workspace task list
// (useWorkspaceTasks.ts) and a single Goal's task/subtask list
// (useGoalDetail.ts) — the two views differ only in which tasks they hold
// and whether new tasks are created with a goalId, so the actual RPC calls,
// optimistic updates, and event logging live here once.
export function useWorkspaceTaskActions({
  workspaceId,
  userId,
  members,
  tasks,
  setTasks,
  setError,
  onComplete,
  now,
  isPersonal = false,
}: {
  workspaceId: string
  userId: string | undefined
  members: WorkspaceMember[]
  tasks: WorkspaceTask[]
  setTasks: (updater: (current: WorkspaceTask[]) => WorkspaceTask[]) => void
  setError: (error: string | null) => void
  onComplete?: (task: WorkspaceTask) => void
  now: number
  isPersonal?: boolean
}) {
  const timerActor = {
    userId,
    isPersonal,
    isAdmin: isAdminRole(members.find(m => m.userId === userId)?.role),
  }

  // Timer changes are applied optimistically, so a request the server turns
  // down (a stale tab that still thought it held the timer) has to put the
  // tasks it touched back the way they were.
  const restoreTasks = (snapshot: WorkspaceTask[]) =>
    setTasks(current =>
      current.map(task => snapshot.find(s => s.id === task.id) ?? task),
    )

  // Block / edit / resolve. Kept in their own hook (and returned as one object)
  // so this file doesn't grow a third concern; it lives here only because it
  // needs the same tasks, setTasks and rollback as the timer actions above.
  const blockerActions = useTaskBlockerActions({
    workspaceId,
    userId,
    members,
    tasks,
    setTasks,
    setError,
    now,
    isPersonal,
    restoreTasks,
  })

  // My Work holds tasks of several workspaces in one list.
  const workspaceOf = (taskId: string) =>
    tasks.find(task => task.id === taskId)?.workspaceId ?? workspaceId

  const logEvent = (
    taskId: string,
    eventType: string,
    metadata: Record<string, unknown>,
    goalId?: string | null,
  ) => {
    if (!userId) return
    const supabase = createClient()
    void supabase.from('task_events').insert({
      task_id: taskId,
      workspace_id: workspaceOf(taskId),
      goal_id: goalId ?? null,
      actor_id: userId,
      event_type: eventType,
      metadata,
    })
  }

  const lastAdded = useRef<PromiseLike<unknown> | null>(null)
  const addTask = (
    event: FormEvent,
    form: TaskFormValues,
    parentTaskId: string | null = null,
    assignedTo: string | string[] | null = null,
    goalId: string | null = null,
    ideaId: string | null = null,
    // Once the database has it.
    onSaved?: (taskId: string) => void,
  ) => {
    event.preventDefault()
    if (!userId || !form.name.trim()) return false

    const plannedMinutes = plannedMinutesOf(form)
    const description = form.description?.trim() || null

    const id = crypto.randomUUID()
    const name = form.name.trim()
    const progressLabel = form.trackGoal
      ? form.goal.trim() || undefined
      : undefined
    const progressPercentage = form.trackGoal
      ? Math.min(100, Math.max(0, Number(form.progress) || 0))
      : undefined
    const effectiveIdeaId = form.ideaId || ideaId || null
    const assigneeIds = Array.isArray(assignedTo)
      ? assignedTo
      : assignedTo
        ? [assignedTo]
        : []
    const primaryAssignee = assigneeIds[0] ?? null

    setTasks(current => [
      ...current,
      {
        id,
        workspaceId,
        parentTaskId,
        goalId,
        ideaId: effectiveIdeaId,
        createdBy: userId,
        assignedTo: primaryAssignee,
        name,
        description,
        plannedMinutes,
        workedSeconds: 0,
        status: 'queued',
        startedAt: null,
        completedAt: null,
        collaborators: assigneeIds.map(assigneeId => ({
          id: `${id}:${assigneeId}`,
          taskId: id,
          workspaceId,
          userId: assigneeId,
          participationStatus: 'queued',
          focusedSeconds: 0,
          startedAt: null,
          completedAt: null,
          removedAt: null,
        })),
        progressLabel,
        progressPercentage,
        ...planOf(form),
      },
    ])

    // The planning arguments are optional, and sent only when used, so adding a
    // plain task works whether or not their migration is applied.
    const plan = planOf(form)
    const planArguments =
      Object.keys(changedPlan(form)).length > 0
        ? {
            p_priority: plan.priority,
            p_label_ids: plan.labelIds,
            p_due_on: plan.dueOn,
            p_due_time: plan.dueTime,
            p_reminder_offsets: plan.reminderOffsets,
            p_recurrence: plan.recurrence,
          }
        : {}

    const supabase = createClient()
    const save = () =>
      supabase
        .rpc('create_workspace_task_with_collaborators', {
          p_id: id,
          p_workspace_id: workspaceId,
          p_parent_task_id: parentTaskId,
          p_goal_id: goalId,
          p_idea_id: effectiveIdeaId,
          p_title: name,
          p_description: description,
          p_planned_seconds:
            plannedMinutes !== null ? plannedMinutes * 60 : null,
          p_progress_label: progressLabel ?? null,
          p_progress_percentage: progressPercentage ?? null,
          p_user_ids: assigneeIds,
          ...planArguments,
        })
        .then(({ error: insertError }) => {
          if (insertError) {
            setError(accessErrorMessage(insertError, "Couldn't add the task."))
            setTasks(current => current.filter(task => task.id !== id))
            return
          }
          // Adding a task has no argument for it.
          if (plan.startOn)
            void supabase
              .from('workspace_tasks')
              .update({ start_on: plan.startOn })
              .eq('id', id)
              .then(({ error: startError }) => {
                if (startError)
                  setError('The task was added, but not its start date.')
              })
          onSaved?.(id)
          void markIdeaPlannedFromExecution(
            supabase,
            effectiveIdeaId,
            workspaceId,
          )
        })
    // One after the other: the database puts each at the end of the list, so
    // several added at once stay in order.
    const saving = lastAdded.current
      ? lastAdded.current.then(save, save)
      : save()
    lastAdded.current = saving
    void saving.then(() => {
      if (lastAdded.current === saving) lastAdded.current = null
    })

    return true
  }

  const updateTask = (id: string, update: Partial<WorkspaceTask>) => {
    if (!userId) return
    const before = tasks.find(task => task.id === id)
    // More time on a completed task means it has work left, so it goes back to
    // paused (resumable). The database makes the same change in the same write
    // — status isn't client-writable, see reopen_workspace_task_on_extend in
    // 0037 — so this only mirrors it for an instant UI update. It's also why
    // `row` below never carries a status.
    const reopens = before
      ? shouldReopenOnExtend(before, update.plannedMinutes)
      : false
    setTasks(current =>
      current.map(task =>
        task.id === id
          ? {
              ...task,
              ...update,
              ...(reopens
                ? {
                    status: 'paused' as const,
                    startedAt: null,
                    completedAt: null,
                  }
                : {}),
            }
          : task,
      ),
    )
    const row: Record<string, unknown> = {}
    if (update.name !== undefined) row.title = update.name
    if (update.description !== undefined)
      row.description = update.description ?? null
    if (update.plannedMinutes !== undefined)
      row.planned_seconds =
        update.plannedMinutes !== null ? update.plannedMinutes * 60 : null
    if (update.progressLabel !== undefined)
      row.progress_label = update.progressLabel ?? null
    if (update.progressPercentage !== undefined)
      row.progress_percentage = update.progressPercentage ?? null
    if (update.ideaId !== undefined) row.idea_id = update.ideaId ?? null
    if (update.priority !== undefined) row.priority = update.priority ?? null
    if (update.dueOn !== undefined) row.due_on = update.dueOn
    if (update.startOn !== undefined) row.start_on = update.startOn
    if (update.dueTime !== undefined) row.due_time = update.dueTime
    if (update.reminderOffsets !== undefined)
      row.reminder_offsets = update.reminderOffsets
    if (update.recurrence !== undefined) row.recurrence = update.recurrence
    if (update.labelIds !== undefined) row.label_ids = update.labelIds
    if (Object.keys(row).length === 0) return
    const supabase = createClient()
    void supabase
      .from('workspace_tasks')
      .update(row)
      .eq('id', id)
      .then(({ error: updateError }) => {
        if (updateError) {
          // Don't leave a task showing as reopened when the save that would
          // have reopened it failed, nor showing a due date nobody will be
          // reminded of: put back exactly what this edit touched.
          if (reopens && before) restoreTasks([before])
          else if (before)
            setTasks(current =>
              current.map(task =>
                task.id === id
                  ? {
                      ...task,
                      ...Object.fromEntries(
                        Object.keys(update).map(key => [
                          key,
                          before[key as keyof WorkspaceTask],
                        ]),
                      ),
                    }
                  : task,
              ),
            )
          setError(
            accessErrorMessage(updateError, "Couldn't save your changes."),
          )
          return
        }
        if (update.ideaId !== undefined) {
          void markIdeaPlannedFromExecution(
            supabase,
            update.ideaId,
            workspaceOf(id),
          )
        }
        const parentTitle = before?.parentTaskId
          ? tasks.find(t => t.id === before.parentTaskId)?.name
          : undefined
        // Progress is logged separately from a plain edit — the aggregator
        // reconstructs progress_start/progress_end for the AI summary from
        // this event's from/to, never from the task's current value, so a
        // later edit can't rewrite what progress looked like that day.
        if (
          update.progressPercentage !== undefined &&
          update.progressPercentage !== before?.progressPercentage
        ) {
          logEvent(
            id,
            'progress_changed',
            {
              title: update.name ?? before?.name,
              parent_title: parentTitle,
              from: before?.progressPercentage ?? null,
              to: update.progressPercentage ?? null,
            },
            before?.goalId,
          )
        }
        if (update.name !== undefined || update.plannedMinutes !== undefined) {
          logEvent(
            id,
            'edited',
            {
              title: update.name ?? before?.name,
              parent_title: parentTitle,
            },
            before?.goalId,
          )
        }
      })
  }

  // The same plan for many tasks at once, in one write.
  const planTasks = (
    ids: string[],
    update: Partial<Pick<WorkspaceTask, 'dueOn' | 'startOn' | 'priority'>>,
  ) => {
    if (!userId || ids.length === 0) return
    const before = new Map(
      tasks.filter(task => ids.includes(task.id)).map(task => [task.id, task]),
    )
    const keys = Object.keys(update) as (keyof typeof update)[]
    setTasks(current =>
      current.map(task =>
        before.has(task.id) ? { ...task, ...update } : task,
      ),
    )
    void createClient()
      .from('workspace_tasks')
      .update({
        ...(update.dueOn !== undefined && { due_on: update.dueOn }),
        ...(update.startOn !== undefined && { start_on: update.startOn }),
        ...(update.priority !== undefined && { priority: update.priority }),
      })
      .in('id', ids)
      .then(({ error: updateError }) => {
        if (!updateError) return
        setTasks(current =>
          current.map(task => {
            const old = before.get(task.id)
            return old
              ? {
                  ...task,
                  ...Object.fromEntries(keys.map(key => [key, old[key]])),
                }
              : task
          }),
        )
        setError(accessErrorMessage(updateError, "Couldn't save your changes."))
      })
  }

  const deleteTasks = (ids: string[]) => {
    if (!userId || ids.length === 0) return
    const touched = tasks.filter(
      task =>
        ids.includes(task.id) ||
        (task.parentTaskId && ids.includes(task.parentTaskId)),
    )
    setTasks(current =>
      current
        .filter(task => !ids.includes(task.id))
        .map(task =>
          task.parentTaskId && ids.includes(task.parentTaskId)
            ? { ...task, parentTaskId: null }
            : task,
        ),
    )
    void deleteRow('workspace_tasks', ids, "Couldn't remove the tasks.").then(
      ({ deleted, problem }) => {
        if (problem) {
          setError(problem)
          restoreTasks(touched)
          return
        }
        if (!deleted) return
        // They went together and come back together.
        showDeletedToast(
          ids.length === 1 ? 'Task deleted.' : `${ids.length} tasks deleted.`,
          ids[0],
        )
        for (const task of touched)
          if (ids.includes(task.id))
            logEvent(task.id, 'deleted', { title: task.name }, task.goalId)
      },
    )
  }

  const startTask = (id: string) => {
    if (!userId) return
    const target = tasks.find(task => task.id === id)
    // A blocked task is started again only after its blocker is resolved (the
    // server refuses it too); don't flash it as working in the meantime.
    if (
      !target ||
      target.status === 'blocked' ||
      !canControlTimer(target, timerActor)
    )
      return
    const isParent = tasks.some(task => task.parentTaskId === id)
    if (isParent) return
    // Starting a task only ever ends the caller's OWN running timer (they have
    // one, whatever the workspace) — never a teammate's task that happens to be
    // in the same list.
    const isMyRunningTimer = (task: WorkspaceTask) =>
      task.status === 'working' &&
      (task.collaborators?.length
        ? myPart(task, userId)?.participationStatus === 'working'
        : canControlTimer(task, timerActor))
    const touched = tasks.filter(
      task => task.id === id || isMyRunningTimer(task),
    )
    setTasks(current =>
      current.map(task => {
        if (task.id === id)
          return withMyPart(task, userId, 'working', Date.now())
        if (isMyRunningTimer(task))
          return withMyPart(task, userId, 'paused', Date.now())
        return task
      }),
    )
    const supabase = createClient()
    void supabase
      .rpc('start_workspace_task', { p_task_id: id })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks(touched)
        setError(timerErrorMessage(rpcError, "Couldn't start the timer."))
      })
  }

  const pauseTask = (task: WorkspaceTask) => {
    if (!userId || !canControlTimer(task, timerActor)) return
    setTasks(current =>
      current.map(t =>
        t.id === task.id ? withMyPart(t, userId, 'paused', Date.now()) : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('pause_workspace_task', { p_task_id: task.id })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks([task])
        setError(timerErrorMessage(rpcError, "Couldn't pause the timer."))
      })
  }

  // The Owner's or an Admin's override for someone else's running timer: stops it (the
  // task is paused, not completed, and keeps its assignee and every second
  // recorded so far). It never starts anything.
  const emergencyStopTask = (task: WorkspaceTask) => {
    if (!userId || !canEmergencyStop(task, timerActor)) return
    const workedSeconds = Math.round(getWorkspaceLiveSeconds(task, now))
    setTasks(current =>
      current.map(t =>
        t.id === task.id
          ? { ...t, status: 'paused', workedSeconds, startedAt: null }
          : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('emergency_stop_workspace_task', { p_task_id: task.id })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks([task])
        setError(timerErrorMessage(rpcError, "Couldn't stop the timer."))
      })
  }

  const finishTask = (task: WorkspaceTask, early = false) => {
    if (!userId) return
    // Same as starting: a blocked task has to be unblocked before it can end.
    if (task.status === 'blocked') return
    // Finishing or skipping a task requires timer control permission.
    if (!canControlTimer(task, timerActor)) return
    setTasks(current =>
      current.map(t =>
        t.id === task.id
          ? withMyPart(t, userId, early ? 'skipped' : 'completed', Date.now())
          : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('complete_workspace_task', { p_task_id: task.id, p_skip: early })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks([task])
        setError(timerErrorMessage(rpcError, "Couldn't save task completion."))
      })
  }

  const reopenTask = (task: WorkspaceTask) => {
    if (!userId || !canReopenTask(task, timerActor)) return
    setTasks(current =>
      current.map(t =>
        t.id === task.id ? withMyPart(t, userId, 'queued', Date.now()) : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('reopen_workspace_task', { p_task_id: task.id })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks([task])
        setError(timerErrorMessage(rpcError, "Couldn't reopen task."))
      })
  }

  // Stops the caller's timer and puts their part back in the queue, keeping the
  // time already worked.
  const returnToQueue = (task: WorkspaceTask) => {
    if (!userId || !canControlTimer(task, timerActor)) return
    setTasks(current =>
      current.map(t =>
        t.id === task.id ? withMyPart(t, userId, 'queued', Date.now()) : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('return_workspace_task_to_queue', { p_task_id: task.id })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks([task])
        setError(
          timerErrorMessage(rpcError, "Couldn't move the task back to To do."),
        )
      })
  }

  const clearCompletedTasks = (goalId: string | null = null) => {
    if (!userId) return
    const completed = tasks.filter(
      task =>
        task.goalId === goalId &&
        task.completedClearedAt == null &&
        (task.status === 'completed' || task.status === 'skipped'),
    )
    if (completed.length === 0) return

    const clearedAt = Date.now()
    setTasks(current =>
      current.map(task =>
        completed.some(done => done.id === task.id)
          ? { ...task, completedClearedAt: clearedAt }
          : task,
      ),
    )

    const supabase = createClient()
    void supabase
      .rpc('clear_completed_workspace_tasks', {
        p_workspace_id: workspaceId,
        p_goal_id: goalId,
      })
      .then(({ error: rpcError }) => {
        if (!rpcError) return
        restoreTasks(completed)
        setError(
          accessErrorMessage(rpcError, "Couldn't clear completed tasks."),
        )
      })
  }

  // With `withSubtasks` they go together, and come back together.
  const deleteTask = (id: string, { withSubtasks = false } = {}) => {
    if (!userId) return
    const main = tasks.find(task => task.id === id)
    const removed = tasks.filter(
      task => task.id === id || (withSubtasks && task.parentTaskId === id),
    )
    const ids = [id, ...removed.map(task => task.id).filter(one => one !== id)]
    setTasks(current =>
      current
        .filter(task => !ids.includes(task.id))
        // The database sets the subtasks of a deleted task free.
        .map(task =>
          task.parentTaskId === id ? { ...task, parentTaskId: null } : task,
        ),
    )
    void deleteRow('workspace_tasks', ids, "Couldn't remove the task.").then(
      ({ deleted, problem }) => {
        if (problem) {
          setError(problem)
          restoreTasks(
            tasks.filter(t => ids.includes(t.id) || t.parentTaskId === id),
          )
          return
        }
        if (!deleted || !main) return
        showDeletedToast('Task deleted.', id)
        logEvent(
          id,
          'deleted',
          {
            title: main.name,
            parent_title: tasks.find(t => t.id === main.parentTaskId)?.name,
          },
          main.goalId,
        )
      },
    )
  }

  // A task can only move under a root task that isn't itself a child (one
  // level of nesting), and a task with children of its own can't become
  // someone else's child. Passing null makes it a top-level goal task again.
  // The DB trigger (enforce_goal_task_hierarchy) also requires the target to
  // share the same goal — irrelevant here since both tasks always come from
  // the same goal-scoped list, but still enforced server-side as a backstop.
  const moveTask = (id: string, parentTaskId: string | null) => {
    if (!userId || id === parentTaskId) return
    const hasChildren = tasks.some(task => task.parentTaskId === id)
    if (hasChildren && parentTaskId !== null) return
    if (parentTaskId !== null) {
      const target = tasks.find(task => task.id === parentTaskId)
      if (!target || target.parentTaskId !== null) return
    }
    const task = tasks.find(t => t.id === id)
    setTasks(current =>
      current.map(t => (t.id === id ? { ...t, parentTaskId } : t)),
    )
    const supabase = createClient()
    void supabase
      .from('workspace_tasks')
      .update({ parent_task_id: parentTaskId })
      .eq('id', id)
      .then(({ error: updateError }) => {
        if (updateError) {
          if (task) restoreTasks([task])
          setError(accessErrorMessage(updateError, "Couldn't move the task."))
          return
        }
        logEvent(
          id,
          'parent_changed',
          {
            title: task?.name,
            to: parentTaskId
              ? tasks.find(t => t.id === parentTaskId)?.name
              : 'Standalone',
            parent_title: parentTaskId
              ? tasks.find(t => t.id === parentTaskId)?.name
              : undefined,
          },
          task?.goalId,
        )
      })
  }

  const reassignTask = (
    id: string,
    newAssigneeId: string | string[] | null,
  ) => {
    if (!userId) return
    const task = tasks.find(t => t.id === id)
    const newAssigneeIds = Array.isArray(newAssigneeId)
      ? newAssigneeId
      : newAssigneeId
        ? [newAssigneeId]
        : []
    const primaryAssigneeId = newAssigneeIds[0] ?? null
    // Changing hands stops a running timer — the database does this in the
    // same write (time recorded so far is kept, and the new assignee can then
    // resume) — so the card mustn't keep counting under the new name while
    // waiting for the realtime update to land.
    const stopsTimer =
      task?.status === 'working' &&
      !newAssigneeIds.includes(task.assignedTo ?? '') &&
      !isPersonal
    setTasks(current =>
      current.map(t =>
        t.id === id
          ? {
              ...t,
              assignedTo: primaryAssigneeId,
              collaborators: newAssigneeIds.map(assigneeId => {
                const existing = t.collaborators?.find(
                  collaborator =>
                    collaborator.userId === assigneeId &&
                    collaborator.removedAt === null,
                )
                return (
                  existing ?? {
                    id: `${t.id}:${assigneeId}`,
                    taskId: t.id,
                    workspaceId: t.workspaceId,
                    userId: assigneeId,
                    participationStatus: 'queued' as const,
                    focusedSeconds: 0,
                    startedAt: null,
                    completedAt: null,
                    removedAt: null,
                  }
                )
              }),
              ...(stopsTimer
                ? {
                    status: 'paused' as const,
                    workedSeconds: Math.round(getWorkspaceLiveSeconds(t, now)),
                    startedAt: null,
                  }
                : {}),
            }
          : t,
      ),
    )
    const supabase = createClient()
    void supabase
      .rpc('set_workspace_task_collaborators', {
        p_task_id: id,
        p_user_ids: newAssigneeIds,
      })
      .then(({ error: updateError }) => {
        if (updateError) {
          if (task) restoreTasks([task])
          // Prefer the server's readable reason when it gives one.
          setError(
            accessErrorMessage(
              updateError,
              updateError.message
                ? updateError.message.charAt(0).toUpperCase() +
                    updateError.message.slice(1)
                : "Couldn't reassign the task.",
            ),
          )
        }
        // The function reports it in the activity itself.
      })
  }

  return {
    logEvent,
    addTask,
    updateTask,
    startTask,
    pauseTask,
    emergencyStopTask,
    finishTask,
    reopenTask,
    returnToQueue,
    clearCompletedTasks,
    deleteTask,
    deleteTasks,
    planTasks,
    moveTask,
    reassignTask,
    blockerActions,
  }
}
