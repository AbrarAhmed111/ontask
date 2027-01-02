'use client'

import { ReactNode, useEffect } from 'react'
import { Link } from '@/components/navigation/Link'
import { usePathname } from 'next/navigation'
import { ChevronRight, Pause } from 'lucide-react'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { personName } from '@/components/planning/PeopleOnTask'
import { TimerButton } from '@/components/planning/PhoneBoard'
import { TaskTouchRow } from '@/components/planning/TaskTouchRow'
import { useTaskDetails } from '@/components/planning/useTaskDetails'
import { PersonButton } from '@/components/profile/ProfileContext'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { Avatar } from '@/components/ui/Avatar'
import { Skeleton } from '@/components/ui/Skeleton'
import { FirstSteps } from '@/components/workspaces/FirstSteps'
import { NeedsAttention } from '@/components/workspaces/NeedsAttention'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useOptionalWorkspaceBlockers } from '@/components/workspaces/WorkspaceBlockersContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useBoardTasks } from '@/hooks/useBoardTasks'
import { canEditTask } from '@/lib/access'
import { needsAttention, workOf } from '@/lib/planning/attention'
import { phoneHome } from '@/lib/planning/phoneHome'
import { timerButton } from '@/lib/planning/board'
import { formatPlanned, formatTime } from '@/lib/time'
import { showErrorToast } from '@/lib/toast'
import { tourAnchor } from '@/lib/tourAnchors'
import type { Goal, WorkspaceTask } from '@/types/workspace'

const SHOWN = 6

const Heading = ({
  children,
  action,
}: {
  children: ReactNode
  action?: ReactNode
}) => (
  <div className="mb-2 flex items-center justify-between px-1">
    <h2 className="text-lg font-bold tracking-tight text-ink">{children}</h2>
    {action}
  </div>
)

// The top of a workspace's first page on a phone: what this person is on, what
// they have to do next, and who else is working. The Tasks page has the rest.
export function PhoneHome({ goals }: { goals: Goal[] }) {
  const { workspaceId, workspace, user, members, isPersonal, ready, can } =
    useWorkspaceDetail()
  const base = usePathname().split('/').slice(0, 3).join('/')
  const planning = useTaskPlanning()
  const blockers = useOptionalWorkspaceBlockers()
  // The page around this one watches the same tasks for their time running out.
  const board = useBoardTasks(
    workspaceId,
    user,
    members,
    undefined,
    isPersonal,
    false,
  )
  const { error, clearError } = board
  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])

  const details = useTaskDetails(board, goals)
  const { running, mine, others } = phoneHome(
    board.tasks,
    goals,
    user?.id,
    isPersonal,
  )
  const goalName = (task: WorkspaceTask) =>
    goals.find(goal => goal.id === task.goalId)?.name
  const toggle = (task: WorkspaceTask, to: 'start' | 'pause') =>
    to === 'start' ? board.startTask(task.id) : board.pauseTask(task)

  if (!ready || !board.ready)
    return (
      <div className="space-y-3">
        <Skeleton className="h-36 rounded-3xl" />
        <Skeleton className="h-52 rounded-2xl" />
      </div>
    )
  return (
    <TaskBlockerActionsContext.Provider value={board.blockerActions}>
      <div className="space-y-7">
        <FirstSteps tasks={board.tasks} goals={goals} />
        {running.map(task => (
          <FocusCard
            key={task.id}
            task={task}
            goalName={goalName(task)}
            seconds={Math.floor(board.getLiveSeconds(task))}
            onOpen={() => details.open(task.id)}
            onPause={() => board.pauseTask(task)}
            onFinish={() => details.move(task, 'done')}
          />
        ))}

        <section {...tourAnchor('today-tasks')}>
          <Heading
            action={
              <Link
                href={`${base}/tasks`}
                className="flex min-h-11 items-center gap-0.5 text-[15px] font-semibold text-[var(--ws-accent,#375b4b)]"
              >
                All tasks <ChevronRight size={17} />
              </Link>
            }
          >
            Your tasks
          </Heading>
          {mine.length === 0 ? (
            <p className="rounded-2xl border border-line bg-panel px-4 py-6 text-center text-[15px] text-muted">
              {running.length > 0
                ? 'Nothing else is waiting for you.'
                : 'Nothing is waiting for you.'}
            </p>
          ) : (
            <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-panel">
              {mine.slice(0, SHOWN).map(task => {
                const to = timerButton(task, details.contextOf(task))
                const goal = goalName(task)
                return (
                  <li key={task.id}>
                    <TaskTouchRow
                      task={task}
                      context={details.contextOf(task)}
                      onOpen={() => details.open(task.id)}
                      onToggleTimer={toggle}
                      onMove={column => details.move(task, column)}
                      onEdit={
                        canEditTask(task, user?.id, can)
                          ? () => details.editor.openEdit(task)
                          : undefined
                      }
                    >
                      <div className="relative flex min-h-[64px] items-center gap-1 bg-panel px-4 py-2.5 active:bg-slate-50">
                        <div className="min-w-0 flex-1">
                          {goal && (
                            <p className="truncate text-xs text-muted">
                              {goal}
                            </p>
                          )}
                          <button
                            type="button"
                            onClick={() => details.open(task.id)}
                            className="block max-w-full truncate text-left text-base font-semibold text-ink after:absolute after:inset-0"
                          >
                            {task.name}
                          </button>
                          <div className="mt-1 empty:hidden">
                            <TaskPlanMeta
                              task={task}
                              timeZone={workspace?.timezone ?? 'UTC'}
                              labels={planning?.labels.labels ?? []}
                              now={board.now}
                            />
                          </div>
                        </div>
                        {to && (
                          <TimerButton task={task} to={to} onToggle={toggle} />
                        )}
                      </div>
                    </TaskTouchRow>
                  </li>
                )
              })}
            </ul>
          )}
          {mine.length > SHOWN && (
            <p className="mt-2 px-1 text-sm text-muted">
              and {mine.length - SHOWN} more
            </p>
          )}
        </section>

        {others.length > 0 && (
          <section>
            <Heading>Working now</Heading>
            <ul className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-panel">
              {others.map(({ userId, task }) => {
                const member = members.find(m => m.userId === userId)
                return (
                  <li
                    key={`${userId}-${task.id}`}
                    className="relative flex min-h-[60px] items-center gap-3 px-4 py-2 active:bg-slate-50"
                  >
                    {/* Above the task, which is the rest of the row. */}
                    <PersonButton
                      userId={userId}
                      name={personName(member)}
                      className="relative z-10 shrink-0 rounded-full"
                    >
                      <Avatar
                        person={member ?? { fullName: 'Member' }}
                        className="h-10 w-10 text-base"
                      />
                    </PersonButton>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-semibold text-ink">
                        {personName(member)}
                      </p>
                      <button
                        type="button"
                        onClick={() => details.open(task.id)}
                        className="block max-w-full truncate text-left text-sm text-muted after:absolute after:inset-0"
                      >
                        {task.name}
                      </button>
                    </div>
                    <span
                      aria-hidden
                      className="h-2.5 w-2.5 rounded-full bg-emerald-500"
                    />
                  </li>
                )
              })}
            </ul>
          </section>
        )}

        <NeedsAttention
          items={needsAttention(
            workOf(board.tasks, goals),
            board.tasks,
            board.dependencies,
            {
              timeZone: workspace?.timezone ?? 'UTC',
              now: board.now,
              isPersonal,
            },
          )}
          nameOfTask={id => board.byId.get(id)?.name}
          goalName={id => goals.find(goal => goal.id === id)?.name}
          blockerFor={id => blockers?.blockerForTask(id) ?? undefined}
          members={members}
          isPersonal={isPersonal}
          onOpen={details.open}
        />
      </div>
      {details.dialogs}
    </TaskBlockerActionsContext.Provider>
  )
}

function FocusCard({
  task,
  goalName,
  seconds,
  onOpen,
  onPause,
  onFinish,
}: {
  task: WorkspaceTask
  goalName: string | undefined
  seconds: number
  onOpen: () => void
  onPause: () => void
  onFinish: () => void
}) {
  const planned = task.plannedMinutes ? task.plannedMinutes * 60 : null
  return (
    <section
      aria-label="In focus now"
      className="rounded-3xl bg-[var(--ws-accent,#375b4b)] p-5 text-on-accent"
    >
      <button type="button" onClick={onOpen} className="block w-full text-left">
        <span className="block text-sm font-semibold opacity-80">
          {['In focus now', goalName].filter(Boolean).join(' · ')}
        </span>
        <span className="mt-0.5 line-clamp-2 text-lg font-bold leading-snug">
          {task.name}
        </span>
      </button>
      <div className="mt-3 flex items-center gap-2">
        <p className="mr-auto text-[34px] font-extrabold leading-none tracking-tight tabular-nums">
          {formatTime(seconds)}
          {planned && (
            <span className="ml-1.5 text-sm font-semibold tracking-normal opacity-80">
              / {formatPlanned(task.plannedMinutes!)}
            </span>
          )}
        </p>
        <button
          type="button"
          aria-label={`Pause ${task.name}`}
          onClick={onPause}
          className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-surface text-[var(--ws-accent,#375b4b)] active:scale-95"
        >
          <Pause size={20} fill="currentColor" />
        </button>
      </div>
      {planned && (
        <div
          aria-hidden
          className="mt-4 h-1.5 overflow-hidden rounded-full bg-black/20"
        >
          <div
            className="h-full rounded-full bg-surface"
            style={{ width: `${Math.min(100, (seconds / planned) * 100)}%` }}
          />
        </div>
      )}
      <button
        type="button"
        onClick={onFinish}
        className="mt-4 min-h-11 w-full rounded-xl bg-black/20 text-[15px] font-bold active:opacity-80"
      >
        Finish
      </button>
    </section>
  )
}
