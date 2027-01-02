'use client'

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import Image from 'next/image'
import { Link } from '@/components/navigation/Link'
import { usePathname, useSearchParams } from 'next/navigation'
import { replaceAddress } from '@/lib/navigation/withinWorkspace'
import { CheckCircle2, CirclePlus, GitBranch, PlugZap } from 'lucide-react'
import githubIcon from '@/assets/img/github-icon.png'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { Disclosure } from '@/components/ui/Disclosure'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useTour } from '@/components/tour/TourProvider'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { DevelopmentBoard } from '@/components/development/DevelopmentBoard'
import { DevelopmentTourDemo } from '@/components/development/DevelopmentTourDemo'
import { DevelopmentTaskForm } from '@/components/development/DevelopmentTaskForm'
import { DevelopmentTaskCreated } from '@/components/development/DevelopmentTaskCreated'
import { DevelopmentTaskDetail } from '@/components/development/DevelopmentTaskDetail'
import { useKeptOpen } from '@/hooks/useKeptOpen'
import { useDevelopmentData } from '@/components/development/DevelopmentDataContext'
import { assignRule, canDeleteTask, canEditTask } from '@/lib/access'
import { nextTaskNumber } from '@/lib/development/branchName'
import {
  CONNECTION_STATUS_MESSAGES,
  DEVELOPMENT_STAGES,
  isClearedFromBoard,
  isTracking,
} from '@/lib/development/tracking'
import { TOURS } from '@/lib/tour/definitions'
import { tourAnchor } from '@/lib/tourAnchors'
import type { Goal, GithubConnection } from '@/types/workspace'

// A beat between the sample board appearing and the tour opening over it, the
// same pause the workspace tour takes (hooks/useWorkspaceTour).
const TOUR_SETTLE_MS = 600

// The Development tour is requested from Settings > Guidance. While it is
// requested or running, the section shows sample data instead of the board
// (whether or not the module is on), and it starts the tour once that sample
// is on screen -- a step is only kept if its target is.
function useDevelopmentTour(available: boolean) {
  const { run, canStart, start, replayRequest, clearReplayRequest } = useTour()
  const requested = replayRequest === 'development'

  useEffect(() => {
    if (!requested || !available || !canStart) return
    const timer = window.setTimeout(() => {
      clearReplayRequest()
      start(TOURS.development)
    }, TOUR_SETTLE_MS)
    return () => window.clearTimeout(timer)
  }, [requested, available, canStart, clearReplayRequest, start])

  return available && (requested || run?.tourId === 'development')
}

function GithubLogo({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <Image
      src={githubIcon}
      alt=""
      width={16}
      height={16}
      className={`${className} dark:invert`}
    />
  )
}

// `?devtask=<id>` (a development notification's link) opens that task, once;
// the parameter is then dropped so the URL reads cleanly. Kept in its own
// component so `useSearchParams` sits inside its own Suspense boundary.
function DevTaskFromUrl({ onOpen }: { onOpen: (taskId: string) => void }) {
  const params = useSearchParams()
  const pathname = usePathname()
  const taskId = params.get('devtask')

  useEffect(() => {
    if (!taskId) return
    onOpen(taskId)
    const next = new URLSearchParams(params.toString())
    next.delete('devtask')
    const query = next.toString()
    replaceAddress(query ? `${pathname}?${query}` : pathname)
  }, [taskId, onOpen, params, pathname])

  return null
}

// "acme/web", "acme/web and acme/api", "acme/web, acme/api and 2 more".
function trackedRepositoryLabel(connection: GithubConnection | null) {
  const names = (connection?.repositories ?? [])
    .filter(repo => repo.status === 'connected')
    .map(repo => repo.fullName)
  if (names.length === 0) return connection?.repositoryFullName ?? ''
  if (names.length === 1) return names[0]
  if (names.length === 2) return `${names[0]} and ${names[1]}`
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`
}

function ConnectionNotice({
  connection,
  isAdmin,
  settingsHref,
}: {
  connection: GithubConnection | null
  isAdmin: boolean
  settingsHref: string
}) {
  if (isTracking(connection)) {
    return (
      <p className="flex items-start gap-1.5 text-detail text-muted">
        <CheckCircle2 size={12} className="mt-0.5 shrink-0 text-emerald-600" />
        <span className="min-w-0 break-words">
          Tracking{' '}
          <span className="font-semibold text-ink">
            {trackedRepositoryLabel(connection)}
          </span>
        </span>
      </p>
    )
  }
  const message = connection
    ? CONNECTION_STATUS_MESSAGES[connection.status]
    : 'Connect a GitHub repository so OnTask can follow each task’s branch and Pull Request.'
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface/70 px-4 py-3">
      <p className="flex items-start gap-2 text-xs leading-5 text-muted">
        <PlugZap size={15} className="mt-0.5 shrink-0 text-amber-600" />
        <span>
          {message}{' '}
          {!isAdmin && 'Ask the Owner or an Admin to set it up in Settings.'}
        </span>
      </p>
      {isAdmin && (
        <Link
          href={settingsHref}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--ws-accent-soft,#e9f0ec)] px-3 py-2 text-detail font-semibold text-[var(--ws-accent,#375b4b)] transition hover:opacity-80"
        >
          <GithubLogo /> {connection ? 'Open settings' : 'Connect GitHub'}
        </Link>
      )}
    </div>
  )
}

// The Overview's Development section, right after Goals: every Development
// Task by stage (Queued -> In Development -> In Review -> Completed), one
// compact row each; who, which Goal, the branch and the PR are one click away.
// Only there while the workspace has the Development module on -- off, it
// renders nothing and loads nothing (its tasks are kept).
export function WorkspaceDevelopmentSection({ goals }: { goals: Goal[] }) {
  const {
    workspaceId,
    workspace,
    user,
    members,
    isAdmin,
    can,
    isPersonal,
    ready: workspaceReady,
  } = useWorkspaceDetail()
  const { enabled, development, github } = useDevelopmentData()
  const demo = useDevelopmentTour(
    Boolean(workspace) && !isPersonal && workspaceReady,
  )
  const [isOpen, setIsOpen] = useKeptOpen('development', false)
  const [creating, setCreating] = useState(false)
  // Set once the task exists: the dialog then shows its branch to copy.
  const [created, setCreated] = useState<{
    taskId: string
    title: string
    branchName: string
    trackedIn: string | null
  } | null>(null)
  const closeCreate = useCallback(() => {
    setCreating(false)
    setCreated(null)
  }, [])
  const [openTaskId, setOpenTaskId] = useState<string | null>(null)
  // Whether the open task came from a link (?devtask=), which may point at a
  // task that no longer exists -- unlike one just created, which is simply not
  // in the list yet.
  const [openedFromLink, setOpenedFromLink] = useState(false)
  const openFromLink = useCallback((taskId: string) => {
    setOpenedFromLink(true)
    setOpenTaskId(taskId)
  }, [])

  const goalsById = useMemo(
    () => new Map(goals.map(goal => [goal.id, goal])),
    [goals],
  )
  const openItem = development.items.find(item => item.task.id === openTaskId)
  // Cleared tasks leave the board only; a link or a Code badge still opens
  // them (openItem looks in every item).
  const boardItems = useMemo(
    () =>
      development.items.filter(
        item => !isClearedFromBoard(item.task, item.development),
      ),
    [development.items],
  )
  const completedCount = boardItems.filter(
    item => item.task.status === 'completed' || item.task.status === 'skipped',
  ).length

  // A link to a task that isn't (or is no longer) a Development Task here.
  useEffect(() => {
    if (openTaskId && openedFromLink && development.ready && !openItem) {
      setOpenTaskId(null)
    }
  }, [openTaskId, openedFromLink, development.ready, openItem])

  if (!workspace || (!enabled && !demo)) return null

  const settingsHref = `/workspaces/${workspace.slug}/settings`
  const total = development.items.length

  return (
    <div>
      <Suspense fallback={null}>
        <DevTaskFromUrl onOpen={openFromLink} />
      </Suspense>

      <div {...tourAnchor('dev-overview')}>
        <Disclosure
          title="Development"
          count={
            development.ready && !demo
              ? boardItems.length - completedCount
              : undefined
          }
          hint="follows each task’s branch and Pull Request on GitHub"
          isOpen={isOpen || Boolean(demo)}
          onToggle={setIsOpen}
          actions={
            <>
              {isOpen &&
                !demo &&
                development.ready &&
                can('edit_others_tasks') && (
                  <ClearCompletedButton
                    count={completedCount}
                    onClear={development.clearCompleted}
                  />
                )}
              <span className="inline-flex" {...tourAnchor('dev-new-task')}>
                <Button
                  variant="secondary"
                  onClick={() => setCreating(true)}
                  disabled={demo}
                >
                  <CirclePlus size={15} /> New Development Task
                </Button>
              </span>
            </>
          }
        >
          {demo ? (
            <DevelopmentTourDemo />
          ) : (
            <div className="space-y-4">
              {github.ready && (
                <ConnectionNotice
                  connection={github.connection}
                  isAdmin={isAdmin}
                  settingsHref={settingsHref}
                />
              )}

              {development.error && (
                <ErrorBanner>{development.error}</ErrorBanner>
              )}

              {!workspaceReady || !development.ready ? (
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
                  {DEVELOPMENT_STAGES.map(stage => (
                    <Skeleton key={stage} className="h-28 rounded-2xl" />
                  ))}
                </div>
              ) : total === 0 ? (
                <EmptyState
                  icon={GitBranch}
                  title="No Development Tasks yet"
                  action={
                    <Button
                      variant="secondary"
                      onClick={() => setCreating(true)}
                    >
                      <CirclePlus size={14} /> Create the first one
                    </Button>
                  }
                >
                  Create a task and OnTask gives you the exact branch name to
                  use. Once you create that branch, the task moves by itself —
                  In Development, In Review, Completed.
                </EmptyState>
              ) : (
                <DevelopmentBoard
                  items={boardItems}
                  goals={goals}
                  members={members}
                  connection={github.connection}
                  onOpen={setOpenTaskId}
                />
              )}
            </div>
          )}
        </Disclosure>
      </div>

      {creating && user && (
        <Modal
          title={created ? 'Development Task created' : 'New Development Task'}
          onClose={closeCreate}
        >
          {created ? (
            <DevelopmentTaskCreated
              title={created.title}
              branchName={created.branchName}
              trackedIn={created.trackedIn}
              onOpenTask={() => {
                const taskId = created.taskId
                closeCreate()
                setOpenedFromLink(false)
                setOpenTaskId(taskId)
              }}
              onDone={closeCreate}
            />
          ) : (
            <DevelopmentTaskForm
              members={members}
              mayAssign={assignRule(user.id, can)}
              goals={goals}
              repositories={(github.connection?.repositories ?? []).filter(
                repo => repo.status === 'connected',
              )}
              currentUserId={user.id}
              nextTaskNumber={nextTaskNumber(
                development.items.map(item => item.development.taskNumber),
              )}
              branchHolders={development.items
                .filter(item => item.development.branchReleasedAt === null)
                .map(item => ({
                  branchName: item.development.branchName,
                  taskId: item.task.id,
                  title: item.task.name,
                  finished:
                    item.task.status === 'completed' ||
                    item.task.status === 'skipped',
                }))}
              onCreate={async input => {
                const result = await development.createDevelopmentTask(input)
                if (result.success && result.taskId && result.branchName) {
                  // Where the task is tracked: its goal's repository, or the one
                  // picked for it.
                  const trackedIn =
                    goals.find(goal => goal.id === input.goalId)?.repository
                      ?.fullName ??
                    github.connection?.repositories.find(
                      repo => repo.id === input.repositoryId,
                    )?.fullName ??
                    null
                  setCreated({
                    taskId: result.taskId,
                    title: input.title,
                    branchName: result.branchName,
                    trackedIn,
                  })
                } else if (result.success) {
                  closeCreate()
                }
                return result
              }}
              onCancel={closeCreate}
            />
          )}
        </Modal>
      )}

      {openItem && (
        <DevelopmentTaskDetail
          task={openItem.task}
          development={openItem.development}
          goal={
            openItem.task.goalId
              ? (goalsById.get(openItem.task.goalId) ?? null)
              : null
          }
          members={members}
          connection={github.connection}
          canEdit={canEditTask(openItem.task, user?.id, can)}
          mayAssign={assignRule(user?.id, can)}
          onReassign={userId =>
            development.reassignTask(openItem.task.id, userId)
          }
          onPriorityChange={priority =>
            development.updateTask(openItem.task.id, { priority })
          }
          onUpdateBranchName={name =>
            development.updateBranchName(openItem.task.id, name)
          }
          onReconcile={development.reconcile}
          onDelete={
            canDeleteTask(openItem.task, user?.id, can)
              ? () => development.deleteTask(openItem.task.id)
              : undefined
          }
          onClose={() => setOpenTaskId(null)}
        />
      )}
    </div>
  )
}
