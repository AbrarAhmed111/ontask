'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { personName } from '@/components/planning/PeopleOnTask'
import { TaskChain } from '@/components/planning/TaskChain'
import { TaskDetailsModal } from '@/components/planning/TaskDetailsModal'
import { TaskTitleField } from '@/components/tasks/TaskFields'
import { useTaskEditor } from '@/components/planning/useTaskEditor'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { useIsPhone } from '@/hooks/useIsPhone'
import type { useBoardTasks } from '@/hooks/useBoardTasks'
import { canEditTask } from '@/lib/access'
import {
  BoardColumn,
  BoardContext,
  moveFor,
  sharedMoveNote,
} from '@/lib/planning/board'
import { workspaceToday } from '@/lib/dailyUpdates'
import { chainOf, findDelays } from '@/lib/planning/delays'
import { withMyPart } from '@/lib/tasks/participation'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { workspacePath } from '@/lib/workspaces'
import type { Goal, WorkspaceTask } from '@/types/workspace'

const isOver = (task: WorkspaceTask) =>
  task.status === 'completed' || task.status === 'skipped'

// Opening, moving, adding and editing the tasks of one workspace, for a page
// that lists them. Render `dialogs` once.
export function useTaskDetails(
  board: ReturnType<typeof useBoardTasks>,
  goals: Goal[],
) {
  const { workspace, user, members, can, isPersonal } = useWorkspaceDetail()
  const { tasks, byId, waitingOn } = board
  const planning = useTaskPlanning()
  const userId = user?.id
  const isPhone = useIsPhone()
  const nameOf = useCallback(
    (id: string) => personName(members.find(m => m.userId === id)),
    [members],
  )
  const subtasksOf = useMemo(() => {
    const byParent = new Map<string, WorkspaceTask[]>()
    for (const task of tasks) {
      if (!task.parentTaskId) continue
      const list = byParent.get(task.parentTaskId) ?? []
      list.push(task)
      byParent.set(task.parentTaskId, list)
    }
    return (id: string) => byParent.get(id) ?? []
  }, [tasks])
  const contextOf = useCallback(
    (task: WorkspaceTask): BoardContext => {
      const subtasks = subtasksOf(task.id)
      return {
        userId,
        isPersonal,
        waitingOn: waitingOn(task.id),
        subtasks: subtasks.length,
        openSubtasks: subtasks.filter(t => !isOver(t)).length,
        nameOf,
      }
    },
    [userId, isPersonal, waitingOn, subtasksOf, nameOf],
  )

  // Tasks of a completed or archived Goal are no longer work to do.
  const activeGoals = useMemo(
    () => goals.filter(goal => goal.status === 'active'),
    [goals],
  )
  const move = (task: WorkspaceTask, column: BoardColumn) => {
    const context = contextOf(task)
    const result = moveFor(task, column, context)
    if (!result) return
    if ('refused' in result) {
      showErrorToast(result.refused, { id: 'board-move' })
      return
    }
    const note = sharedMoveNote(task, result.action, context)
    if (result.action === 'start') board.startTask(task.id)
    if (result.action === 'finish') board.finishTask(task)
    if (result.action === 'reopen') board.reopenTask(task)
    if (result.action === 'queue') board.returnToQueue(task)
    if (result.action === 'finish')
      showSuccessToast(note ?? `${task.name} finished.`, {
        // A swipe is done sooner than meant.
        action:
          isPhone && userId
            ? {
                label: 'Undo',
                run: () =>
                  board.reopenTask(
                    withMyPart(task, userId, 'completed', Date.now()),
                  ),
              }
            : undefined,
      })
    else if (note) showSuccessToast(note)
  }

  const editor = useTaskEditor({
    tasks,
    actions: board,
    user,
    members,
    isPersonal,
    goals: activeGoals,
  })

  const [openId, setOpenId] = useState<string | null>(null)
  const openTask = openId ? byId.get(openId) : undefined
  const openGoal = openTask?.goalId
    ? goals.find(goal => goal.id === openTask.goalId)
    : undefined
  // `?task=<id>` opens that task, once.
  const focus = useAnyTaskFocus()
  const handledFocus = useRef<typeof focus>(null)
  useEffect(() => {
    if (!focus || handledFocus.current === focus) return
    if (!byId.has(focus.id)) return
    handledFocus.current = focus
    setOpenId(focus.id)
  }, [focus, byId])

  const { dependencies } = board
  const today = workspaceToday(
    workspace?.timezone ?? 'UTC',
    // To the minute is enough, and saves working it out every second.
    new Date(Math.floor(board.now / 60_000) * 60_000),
  )
  const delays = useMemo(
    () => findDelays(tasks, dependencies, today),
    [tasks, dependencies, today],
  )
  const chain = openTask ? chainOf(openTask.id, dependencies) : null
  const tasksOf = (ids: string[]) =>
    ids.flatMap(id => {
      const task = byId.get(id)
      return task ? [task] : []
    })

  const orderOfWork = openTask &&
    chain &&
    chain.before.length + chain.after.length > 0 && (
      <TaskChain
        task={openTask}
        before={tasksOf(chain.before)}
        after={tasksOf(chain.after)}
        delays={delays}
        onOpen={setOpenId}
      />
    )

  const dialogs = (
    <>
      {openTask && (
        <TaskDetailsModal
          task={openTask}
          subtasks={subtasksOf(openTask.id)}
          goal={
            openGoal && workspace
              ? {
                  name: openGoal.name,
                  href: `${workspacePath(workspace)}?goal=${openGoal.id}`,
                }
              : null
          }
          parentName={
            openTask.parentTaskId
              ? (byId.get(openTask.parentTaskId)?.name ?? null)
              : null
          }
          context={contextOf(openTask)}
          members={members}
          labels={planning?.labels.labels ?? []}
          timeZone={workspace?.timezone ?? 'UTC'}
          onMove={move}
          onEdit={
            canEditTask(openTask, userId, can) ? editor.openEdit : undefined
          }
          onOpenTask={setOpenId}
          onClose={() => setOpenId(null)}
          orderOfWork={orderOfWork}
          heading={
            canEditTask(openTask, userId, can) ? (
              <TaskTitleField
                name={openTask.name}
                onSave={name => board.updateTask(openTask.id, { name })}
              />
            ) : undefined
          }
        >
          <WorkspaceTaskCard
            inPanel
            task={openTask}
            workedSeconds={Math.round(board.getLiveSeconds(openTask))}
            members={members}
            user={user}
            onStart={() => board.startTask(openTask.id)}
            onPause={() => board.pauseTask(openTask)}
            onEmergencyStop={() => board.emergencyStopTask(openTask)}
            onFinish={() => move(openTask, 'done')}
            onReopen={() => {
              board.reopenTask(openTask)
              showSuccessToast(`${openTask.name} reopened.`)
            }}
            onEdit={() => editor.openEdit(openTask)}
            onUpdate={update => board.updateTask(openTask.id, update)}
            onDelete={() => {
              board.deleteTask(openTask.id)
              setOpenId(null)
            }}
            onReassign={userIds => board.reassignTask(openTask.id, userIds)}
            blockedBy={waitingOn(openTask.id)}
            orderOfWork={orderOfWork}
          />
        </TaskDetailsModal>
      )}
      {editor.dialog}
    </>
  )

  return { contextOf, move, editor, delays, open: setOpenId, dialogs }
}
