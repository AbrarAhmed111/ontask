'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { CalendarDays, CirclePlus, SquareKanban } from 'lucide-react'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { DevelopmentDataProvider } from '@/components/development/DevelopmentDataContext'
import type { BoardCardData } from '@/components/planning/BoardCard'
import { personName } from '@/components/planning/PeopleOnTask'
import { TaskBoard } from '@/components/planning/TaskBoard'
import { TaskCalendar } from '@/components/planning/TaskCalendar'
import { TaskDetailsModal } from '@/components/planning/TaskDetailsModal'
import { useTaskEditor } from '@/components/planning/useTaskEditor'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { CompletionModal } from '@/components/tasks/CompletionModal'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { TaskFilterBar } from '@/components/workspaces/TaskFilterBar'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useOptionalWorkspaceBlockers } from '@/components/workspaces/WorkspaceBlockersContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { useBoardTasks } from '@/hooks/useBoardTasks'
import { useCompletionAlert } from '@/hooks/useCompletionAlert'
import { useSettings } from '@/hooks/useSettings'
import { useWorkspaceEvents } from '@/hooks/useWorkspaceEvents'
import { useWorkspaceGoals } from '@/hooks/useWorkspaceGoals'
import {
  BOARD_COLUMNS,
  BoardColumn,
  BoardContext,
  boardColumns,
  lockReason,
  moveFor,
  sharedMoveNote,
  timerButton,
} from '@/lib/planning/board'
import { NO_FILTERS, matchesFilters } from '@/lib/tasks/taskFilters'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { workspacePath } from '@/lib/workspaces'
import type { WorkspaceTask } from '@/types/workspace'

const MINUTE = 60_000
const isOver = (task: WorkspaceTask) =>
  task.status === 'completed' || task.status === 'skipped'

type View = 'board' | 'calendar'
const VIEWS = [
  { id: 'board', label: 'Board', icon: SquareKanban },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
] as const

// Which of the two is open lives in the URL, so a refresh, a bookmark and a
// shared link all keep it.
function useView(): [View, (view: View) => void] {
  const view =
    useSearchParams().get('view') === 'calendar' ? 'calendar' : 'board'
  const setView = (next: View) =>
    window.history.replaceState(
      null,
      '',
      next === 'calendar' ? '?view=calendar' : window.location.pathname,
    )
  return [view, setView]
}

// Every task of the workspace, in and out of Goals, on one page. Reads the URL,
// so it needs a Suspense boundary above it.
export function TasksPageClient() {
  return (
    <DevelopmentDataProvider>
      <TasksPage />
    </DevelopmentDataProvider>
  )
}

function TasksPage() {
  const { workspaceId, workspace, user, members, isOwner, isPersonal, ready } =
    useWorkspaceDetail()
  const [view, setView] = useView()
  const { settings } = useSettings()
  const completionAlert = useCompletionAlert<WorkspaceTask>(
    settings.soundEnabled,
  )
  const board = useBoardTasks(
    workspaceId,
    user,
    members,
    completionAlert.notify,
    isPersonal,
  )
  const { tasks, byId, waitingOn, error, clearError } = board
  const { goals } = useWorkspaceGoals(workspaceId, user)
  const { events } = useWorkspaceEvents(workspaceId, user, {
    isPersonal,
    enabled:
      view === 'calendar' &&
      Boolean(workspace) &&
      (isPersonal || workspace?.eventsEnabled !== false),
  })
  const blockers = useOptionalWorkspaceBlockers()?.blockers
  const planning = useTaskPlanning()
  const filters = planning?.filters ?? NO_FILTERS
  const labels = useMemo(
    () => planning?.labels.labels ?? [],
    [planning?.labels.labels],
  )
  const timeZone = workspace?.timezone ?? 'UTC'
  // What depends on the time of day changes once a minute, not every second.
  const minute = Math.floor(board.now / MINUTE) * MINUTE

  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])

  const userId = user?.id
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
  const current = useMemo(() => {
    const closed = new Set(
      goals.filter(goal => goal.status !== 'active').map(goal => goal.id),
    )
    return tasks.filter(
      task =>
        task.completedClearedAt == null &&
        !(task.goalId && closed.has(task.goalId)),
    )
  }, [tasks, goals])
  const matching = useMemo(() => {
    const context = {
      userId,
      timeZone,
      now: minute,
      labelIds: new Set(labels.map(label => label.id)),
    }
    return current.filter(task => matchesFilters(task, filters, context))
  }, [current, filters, userId, timeZone, minute, labels])

  const columns = useMemo(() => {
    const goalNames = new Map(goals.map(goal => [goal.id, goal.name]))
    const reasons = new Map(blockers?.map(b => [b.taskId, b.reason]))
    const card = (task: WorkspaceTask): BoardCardData => {
      const context = contextOf(task)
      return {
        task,
        goalName: task.goalId ? (goalNames.get(task.goalId) ?? null) : null,
        parentName: task.parentTaskId
          ? (byId.get(task.parentTaskId)?.name ?? null)
          : null,
        waitingOn: context.waitingOn,
        subtasks: context.subtasks,
        openSubtasks: context.openSubtasks,
        blockedReason:
          task.status === 'blocked' ? (reasons.get(task.id) ?? null) : null,
        timer: timerButton(task, context),
        locked: lockReason(task, context),
      }
    }
    const sorted = boardColumns(
      matching,
      filters.sort,
      goals.map(goal => goal.id),
    )
    return Object.fromEntries(
      BOARD_COLUMNS.map(column => [column, sorted[column].map(card)]),
    ) as Record<BoardColumn, BoardCardData[]>
  }, [matching, filters.sort, goals, blockers, byId, contextOf])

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
    if (note) showSuccessToast(note)
    else if (result.action === 'finish')
      showSuccessToast(`${task.name} finished.`)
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
    if (!focus || handledFocus.current === focus || !byId.has(focus.id)) return
    handledFocus.current = focus
    setOpenId(focus.id)
  }, [focus, byId])

  const loaded = ready && board.ready
  return (
    <TaskBlockerActionsContext.Provider value={board.blockerActions}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <h2 className="text-lg font-bold tracking-tight text-ink">Tasks</h2>
          <div
            role="group"
            aria-label="View"
            className="inline-flex rounded-lg border border-line bg-surface p-0.5"
          >
            {VIEWS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={view === id}
                onClick={() => setView(id)}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  view === id
                    ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                    : 'text-muted hover:text-ink'
                }`}
              >
                <Icon size={13} /> {label}
              </button>
            ))}
          </div>
        </div>
        <Button onClick={() => editor.openAdd()}>
          <CirclePlus size={14} /> Add task
        </Button>
      </div>

      {loaded && current.length > 0 && (
        <TaskFilterBar
          members={members}
          isPersonal={isPersonal}
          isOwner={isOwner}
        />
      )}
      {!loaded ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {BOARD_COLUMNS.map(column => (
            <Skeleton key={column} className="h-64 rounded-2xl" />
          ))}
        </div>
      ) : view === 'calendar' ? (
        <TaskCalendar
          tasks={matching}
          events={events}
          timeZone={timeZone}
          now={minute}
          onMove={(task, day) => board.updateTask(task.id, { dueOn: day })}
          onOpen={setOpenId}
          onAdd={day => editor.openAdd({ dueOn: day, reminderOffsets: [0] })}
        />
      ) : current.length === 0 ? (
        <EmptyState
          title="No tasks yet"
          size="lg"
          action={
            <Button onClick={() => editor.openAdd()}>
              <CirclePlus size={14} /> Add task
            </Button>
          }
        >
          Add one here, or inside a Goal on the Overview page.
        </EmptyState>
      ) : matching.length === 0 ? (
        <EmptyState
          title="No tasks match these filters"
          action={
            <Button
              variant="secondary"
              onClick={() => planning?.setFilters(NO_FILTERS)}
            >
              Clear filters
            </Button>
          }
        />
      ) : (
        <TaskBoard
          columns={columns}
          contextOf={contextOf}
          members={members}
          labels={labels}
          timeZone={timeZone}
          isPersonal={isPersonal}
          liveSecondsOf={task =>
            task.status === 'working'
              ? Math.floor(board.getLiveSeconds(task))
              : null
          }
          now={minute}
          onMove={move}
          onOpen={setOpenId}
          onToggleTimer={(task, to) =>
            to === 'start' ? board.startTask(task.id) : board.pauseTask(task)
          }
          doneAction={
            // Clearing covers every finished task, so not while some are
            // hidden.
            !planning?.filtering && (
              <ClearCompletedButton
                count={columns.done.length}
                onClear={() =>
                  board.clearDone(columns.done.map(card => card.task))
                }
              />
            )
          }
        />
      )}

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
          labels={labels}
          timeZone={timeZone}
          onMove={move}
          onEdit={editor.openEdit}
          onOpenTask={setOpenId}
          onClose={() => setOpenId(null)}
        >
          <WorkspaceTaskCard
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
            onDelete={() => {
              board.deleteTask(openTask.id)
              setOpenId(null)
              showSuccessToast('Task removed.')
            }}
            onReassign={userIds => board.reassignTask(openTask.id, userIds)}
            blockedBy={waitingOn(openTask.id)}
          />
        </TaskDetailsModal>
      )}
      {editor.dialog}
      {completionAlert.task && (
        <CompletionModal
          taskName={completionAlert.task.name}
          onStop={completionAlert.dismiss}
        />
      )}
    </TaskBlockerActionsContext.Provider>
  )
}
