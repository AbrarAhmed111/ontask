'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import {
  CalendarDays,
  ChartGantt,
  CirclePlus,
  List,
  SquareKanban,
  UsersRound,
} from 'lucide-react'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { DevelopmentDataProvider } from '@/components/development/DevelopmentDataContext'
import type { BoardCardData } from '@/components/planning/BoardCard'
import { personName } from '@/components/planning/PeopleOnTask'
import { PhoneBoard } from '@/components/planning/PhoneBoard'
import { TaskBoard } from '@/components/planning/TaskBoard'
import { TaskCalendar } from '@/components/planning/TaskCalendar'
import { BulkActions, TaskTable } from '@/components/planning/TaskTable'
import { TaskTimeline } from '@/components/planning/TaskTimeline'
import { TeamWorkload } from '@/components/planning/TeamWorkload'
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
import { assignRule, canDeleteTask, canEditTask } from '@/lib/access'
import { takeTaskDraft } from '@/lib/tasks/draft'
import { workspaceToday } from '@/lib/dailyUpdates'
import { workOf } from '@/lib/planning/attention'
import { teamLoad } from '@/lib/planning/teamLoad'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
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
  { id: 'list', label: 'List', icon: List },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'timeline', label: 'Timeline', icon: ChartGantt },
  { id: 'people', label: 'Workload', icon: UsersRound },
] as const
type View = (typeof VIEWS)[number]['id']
// Too wide for a phone.
const NOT_ON_PHONE: View[] = ['timeline', 'people']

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
  const [asked, setView] = useUrlChoice<View>('view', [
    'board',
    'list',
    'calendar',
    'timeline',
    'people',
  ])
  const views = VIEWS.filter(
    ({ id }) =>
      !(isPhone && NOT_ON_PHONE.includes(id)) &&
      // One person's work has nobody to compare it with.
      !(isPersonal && id === 'people'),
  )
  const view = views.some(({ id }) => id === asked) ? asked : 'board'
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
  const { contextOf, move, editor, delays, open } = details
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

  const goalNames = useMemo(
    () => new Map(goals.map(goal => [goal.id, goal.name])),
    [goals],
  )
  const listed = BOARD_COLUMNS.flatMap(column =>
    columns[column].map(card => card.task),
  )
  // Says what was done and what was left alone, and why.
  const report = (done: number, all: number, what: string) => {
    const tasksText = (count: number) =>
      `${count} task${count === 1 ? '' : 's'}`
    const left = all - done
    if (done > 0)
      showSuccessToast(
        `${tasksText(done)} ${what}.${left ? ` ${left} left alone.` : ''}`,
      )
    else
      showErrorToast(
        `None of them could be ${what}. You may not change them, or they are not ready for it.`,
        { id: 'bulk' },
      )
  }
  const bulk: BulkActions = {
    plan: (chosen, update) => {
      const mine = chosen.filter(task => canEditTask(task, userId, can))
      board.planTasks(
        mine.map(task => task.id),
        update,
      )
      report(mine.length, chosen.length, 'changed')
    },
    assign: (chosen, person) => {
      const may = assignRule(userId, can)
      const allowed = chosen.filter(
        task =>
          (person === null || may(person)) && assigneeIdsOf(task).every(may),
      )
      for (const task of allowed)
        board.reassignTask(task.id, person ? [person] : [])
      report(
        allowed.length,
        chosen.length,
        person ? 'assigned' : 'taken off everybody',
      )
    },
    finish: chosen => {
      const ready = chosen.filter(task => {
        const result = moveFor(task, 'done', contextOf(task))
        return result && 'action' in result && result.action === 'finish'
      })
      for (const task of ready) board.finishTask(task)
      report(ready.length, chosen.length, 'finished')
    },
    remove: chosen => {
      const mine = chosen.filter(task => canDeleteTask(task, userId, can))
      // The message about them comes with a way back.
      if (mine.length) board.deleteTasks(mine.map(task => task.id))
      if (mine.length < chosen.length)
        showErrorToast(
          `${chosen.length - mine.length} not deleted: they are not yours to delete.`,
          { id: 'bulk' },
        )
    },
  }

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
    openAdd.current(takeTaskDraft())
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
            options={views}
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
      ) : view === 'list' ? (
        <TaskTable
          tasks={listed}
          goalNames={goalNames}
          members={members}
          labels={labels}
          timeZone={timeZone}
          now={minute}
          isPersonal={isPersonal}
          actions={bulk}
          onOpen={open}
        />
      ) : view === 'timeline' ? (
        <TaskTimeline
          tasks={matching}
          goals={goals}
          delays={delays}
          nameOfTask={id => byId.get(id)?.name}
          timeZone={timeZone}
          now={minute}
          canMove={task => canEditTask(task, userId, can)}
          onMove={(task, dates) => board.updateTask(task.id, dates)}
          onOpen={open}
        />
      ) : view === 'people' ? (
        <TeamWorkload
          loads={teamLoad(
            workOf(matching, goals),
            filters === NO_FILTERS || !planning?.filtering
              ? members.map(member => member.userId)
              : [],
            workspaceToday(timeZone, new Date(minute)),
          )}
          members={members}
          timeZone={timeZone}
          now={minute}
          onOpen={open}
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
