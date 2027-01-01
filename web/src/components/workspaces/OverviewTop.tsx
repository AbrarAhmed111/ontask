'use client'

import { ReactNode, useEffect, useMemo } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  ChevronRight,
  CircleCheck,
  Clock3,
  ListTodo,
  OctagonAlert,
  Pause,
  Play,
} from 'lucide-react'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { personName } from '@/components/planning/PeopleOnTask'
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
import { countWork, needsAttention, workOf } from '@/lib/planning/attention'
import { timerButton } from '@/lib/planning/board'
import { phoneHome } from '@/lib/planning/phoneHome'
import { formatTime } from '@/lib/time'
import { showErrorToast } from '@/lib/toast'
import { TourAnchor, tourAnchor } from '@/lib/tourAnchors'
import type { Goal, WorkspaceTask } from '@/types/workspace'

const SHOWN = 5
const MINUTE = 60_000

function Stat({
  icon: Icon,
  label,
  value,
  alert = false,
  tour,
}: {
  icon: typeof Clock3
  label: string
  value: number
  alert?: boolean
  tour?: TourAnchor
}) {
  return (
    <div
      {...(tour && tourAnchor(tour))}
      className="flex items-center justify-between gap-3 rounded-xl border border-line bg-panel px-4 py-3"
    >
      <p className="flex items-center gap-1.5 text-xs font-semibold text-muted">
        <Icon size={14} aria-hidden /> {label}
      </p>
      <p
        className={`text-lg font-bold tabular-nums ${alert && value > 0 ? 'text-coral' : 'text-ink'}`}
      >
        {value}
      </p>
    </div>
  )
}

const Panel = ({
  title,
  children,
}: {
  title: ReactNode
  children: ReactNode
}) => (
  <section className="rounded-2xl border border-line bg-panel p-4 sm:p-5">
    <div className="mb-3 flex items-center justify-between gap-3">{title}</div>
    {children}
  </section>
)

// The top of the overview on a wide screen: how the work stands, what this
// person does next, what is going wrong and who is on what. Counted over every
// task of the workspace, in and out of Goals.
export function OverviewTop({ goals }: { goals: Goal[] }) {
  const { workspaceId, workspace, user, members, isPersonal, ready } =
    useWorkspaceDetail()
  const base = usePathname().split('/').slice(0, 3).join('/')
  const planning = useTaskPlanning()
  const blockers = useOptionalWorkspaceBlockers()
  const timeZone = workspace?.timezone ?? 'UTC'
  // The page around this one watches the same tasks for their time running out.
  const board = useBoardTasks(
    workspaceId,
    user,
    members,
    undefined,
    isPersonal,
    false,
  )
  const { tasks, byId, dependencies, error, clearError } = board
  useEffect(() => {
    if (!error) return
    showErrorToast(error)
    clearError()
  }, [error, clearError])
  // A link to a task scrolls to its card further down.
  const details = useTaskDetails(board, goals, { opensLinked: false })

  const minute = Math.floor(board.now / MINUTE) * MINUTE
  const work = useMemo(() => workOf(tasks, goals), [tasks, goals])
  const counts = useMemo(
    () => countWork(work, timeZone, minute),
    [work, timeZone, minute],
  )
  const attention = useMemo(
    () =>
      needsAttention(work, tasks, dependencies, {
        timeZone,
        now: minute,
        isPersonal,
      }),
    [work, tasks, dependencies, timeZone, minute, isPersonal],
  )
  const { running, mine, others } = useMemo(
    () => phoneHome(tasks, goals, user?.id, isPersonal),
    [tasks, goals, user?.id, isPersonal],
  )
  const goalName = (id: string) => goals.find(goal => goal.id === id)?.name

  if (!ready || !board.ready)
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map(tile => (
            <Skeleton key={tile} className="h-[54px] rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    )

  const next = [...running, ...mine]
  const row = (task: WorkspaceTask) => {
    const to = timerButton(task, details.contextOf(task))
    const isRunning = running.includes(task)
    const goal = task.goalId ? goalName(task.goalId) : undefined
    return (
      <li
        key={task.id}
        className="relative flex items-center gap-3 py-2.5 transition hover:bg-slate-50"
      >
        {to ? (
          <button
            type="button"
            aria-label={`${to === 'start' ? 'Start' : 'Pause'} ${task.name}`}
            title={to === 'start' ? 'Start the timer' : 'Pause the timer'}
            onClick={() =>
              to === 'start' ? board.startTask(task.id) : board.pauseTask(task)
            }
            className={`relative z-10 grid h-8 w-8 shrink-0 place-items-center rounded-full border transition ${
              to === 'start'
                ? 'border-line text-[var(--ws-accent,#375b4b)] hover:border-[var(--ws-accent,#375b4b)]'
                : 'border-transparent bg-[var(--ws-accent,#375b4b)] text-on-accent'
            }`}
          >
            {to === 'start' ? (
              <Play size={13} fill="currentColor" />
            ) : (
              <Pause size={13} fill="currentColor" />
            )}
          </button>
        ) : (
          <span aria-hidden className="h-8 w-8 shrink-0" />
        )}
        <div className="min-w-0 flex-1">
          <button
            type="button"
            onClick={() => details.open(task.id)}
            className="block max-w-full truncate text-left text-[13px] font-semibold text-ink after:absolute after:inset-0"
          >
            {task.name}
          </button>
          <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
            {goal && <span className="truncate">{goal}</span>}
            <TaskPlanMeta
              task={task}
              timeZone={timeZone}
              labels={planning?.labels.labels ?? []}
              now={minute}
            />
          </div>
        </div>
        {isRunning && (
          <span className="shrink-0 text-xs font-bold tabular-nums text-[var(--ws-accent,#375b4b)]">
            {formatTime(Math.floor(board.getLiveSeconds(task)))}
          </span>
        )}
      </li>
    )
  }

  return (
    <TaskBlockerActionsContext.Provider value={board.blockerActions}>
      <div className="space-y-4">
        <FirstSteps tasks={tasks} goals={goals} />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Stat icon={ListTodo} label="To do" value={counts.todo} />
          <Stat
            icon={Clock3}
            label="Working now"
            value={counts.working}
            tour="working-now"
          />
          <Stat
            icon={OctagonAlert}
            label="Blocked"
            value={counts.blocked}
            alert
          />
          <Stat
            icon={CircleCheck}
            label="Done today"
            value={counts.completedToday}
          />
        </div>

        <div
          className={`grid items-start gap-4 ${attention.length > 0 && !isPersonal ? 'xl:grid-cols-2' : ''}`}
        >
          {/* In a Personal Workspace the whole list below is this person's. */}
          {!isPersonal && (
            <Panel
              title={
                <>
                  <h2 className="text-sm font-bold tracking-tight text-ink">
                    For you{' '}
                    <span className="font-mono text-xs font-normal text-muted">
                      {next.length}
                    </span>
                  </h2>
                  <Link
                    href={`${base}/tasks`}
                    className="inline-flex items-center gap-0.5 text-xs font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
                  >
                    All tasks <ChevronRight size={14} aria-hidden />
                  </Link>
                </>
              }
            >
              {next.length === 0 ? (
                <p className="py-3 text-xs text-muted">
                  Nothing is waiting for you here.
                </p>
              ) : (
                <ul className="-my-1 divide-y divide-line/70">
                  {next.slice(0, Math.max(SHOWN, running.length)).map(row)}
                </ul>
              )}
              {next.length > SHOWN && (
                <p className="mt-2 text-xs text-muted">
                  and {next.length - Math.max(SHOWN, running.length)} more
                </p>
              )}
            </Panel>
          )}
          <NeedsAttention
            items={attention}
            nameOfTask={id => byId.get(id)?.name}
            goalName={goalName}
            blockerFor={id => blockers?.blockerForTask(id) ?? undefined}
            members={members}
            isPersonal={isPersonal}
            onOpen={details.open}
          />
        </div>

        {others.length > 0 && (
          <section
            aria-labelledby="working-now-heading"
            className="flex flex-wrap items-center gap-2"
          >
            <h2
              id="working-now-heading"
              className="mr-1 text-xs font-semibold text-muted"
            >
              Working now
            </h2>
            {others.map(({ userId, task }) => {
              const member = members.find(m => m.userId === userId)
              return (
                <span
                  key={`${userId}-${task.id}`}
                  className="inline-flex max-w-xs items-center gap-2 rounded-full border border-line bg-panel py-1 pl-1 pr-3 text-xs"
                >
                  <PersonButton
                    userId={userId}
                    name={personName(member)}
                    className="flex shrink-0 items-center gap-1.5 rounded-full font-semibold text-ink"
                  >
                    <Avatar
                      person={member ?? { fullName: 'Member' }}
                      className="h-6 w-6 text-tiny"
                    />
                    {personName(member).split(' ')[0]}
                  </PersonButton>
                  <button
                    type="button"
                    onClick={() => details.open(task.id)}
                    className="min-w-0 truncate text-muted hover:text-ink"
                  >
                    {task.name}
                  </button>
                </span>
              )
            })}
          </section>
        )}
      </div>
      {details.dialogs}
    </TaskBlockerActionsContext.Provider>
  )
}
