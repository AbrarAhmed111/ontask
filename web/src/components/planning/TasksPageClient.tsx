'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CalendarDays, CirclePlus, SquareKanban } from 'lucide-react'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { DevelopmentDataProvider } from '@/components/development/DevelopmentDataContext'
import type { BoardCardData } from '@/components/planning/BoardCard'
import { personName } from '@/components/planning/PeopleOnTask'
import { PhoneBoard } from '@/components/planning/PhoneBoard'
import { TaskBoard } from '@/components/planning/TaskBoard'
import { TaskCalendar } from '@/components/planning/TaskCalendar'
import { useTaskDetails } from '@/components/planning/useTaskDetails'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { CompletionModal } from '@/components/tasks/CompletionModal'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { TaskFilterBar } from '@/components/workspaces/TaskFilterBar'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useOptionalWorkspaceBlockers } from '@/components/workspaces/WorkspaceBlockersContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { WorkspaceTaskCard } from '@/components/workspaces/WorkspaceTaskCard'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useBoardTasks } from '@/hooks/useBoardTasks'
import { useCompletionAlert } from '@/hooks/useCompletionAlert'
import { useSettings } from '@/hooks/useSettings'
import { useUrlChoice } from '@/hooks/useUrlChoice'
import { useWorkspaceEvents } from '@/hooks/useWorkspaceEvents'
import { useWorkspaceGoals } from '@/hooks/useWorkspaceGoals'
import { canEditTask } from '@/lib/access'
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

const VIEWS = [
  { id: 'board', label: 'Board', icon: SquareKanban },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
] as const
type View = (typeof VIEWS)[number]['id']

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
  const { workspaceId, workspace, user, members, can, isPersonal, ready } =
    useWorkspaceDetail()
  const isPhone = useIsPhone()
  const [view, setView] = useUrlChoice<View>('view', ['board', 'calendar'])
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
  const details = useTaskDetails(board, goals)
  const { contextOf, move, editor, open } = details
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

  const Board = isPhone ? PhoneBoard : TaskBoard

  const loaded = ready && board.ready
  // `?new` (Ctrl+K's "Add a task") opens the form, once.
  const router = useRouter()
  const pathname = usePathname()
  const wantsNew = useSearchParams().has('new')
  const openAdd = useRef(editor.openAdd)
  useEffect(() => {
    openAdd.current = editor.openAdd
  })
  useEffect(() => {
    if (!wantsNew || !loaded) return
    openAdd.current()
    router.replace(pathname, { scroll: false })
  }, [wantsNew, loaded, router, pathname])

  return (
    <TaskBlockerActionsContext.Provider value={board.blockerActions}>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4 max-sm:w-full max-sm:justify-between">
          <h2 className="phone-title text-lg font-bold tracking-tight text-ink">
            Tasks
          </h2>
          <SegmentedControl
            label="View"
            options={VIEWS}
            value={view}
            onChange={setView}
          />
        </div>
        {/* On a phone it is among the tabs. */}
        <Button className="max-sm:hidden" onClick={() => editor.openAdd()}>
          <CirclePlus size={14} /> Add task
        </Button>
      </div>

      {loaded && current.length > 0 && (
        <TaskFilterBar
          members={members}
          isPersonal={isPersonal}
          canManageViews={can('manage_library')}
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
          canMove={task => canEditTask(task, userId, can)}
          onMove={(task, day) => board.updateTask(task.id, { dueOn: day })}
          onOpen={open}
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
        <Board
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
          onOpen={open}
          canEdit={task => canEditTask(task, userId, can)}
          onEdit={editor.openEdit}
          onToggleTimer={(task, to) =>
            to === 'start' ? board.startTask(task.id) : board.pauseTask(task)
          }
          doneAction={
            // Clearing covers every finished task, so not while some are
            // hidden, and not for somebody who may only change their own.
            !planning?.filtering &&
            can('edit_others_tasks') && (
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

      {details.dialogs}
      {completionAlert.task && (
        <CompletionModal
          taskName={completionAlert.task.name}
          onStop={completionAlert.dismiss}
        />
      )}
    </TaskBlockerActionsContext.Provider>
  )
}
