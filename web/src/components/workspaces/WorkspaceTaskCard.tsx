'use client'

import { useEffect, useState } from 'react'
import {
  CirclePlus,
  Link2,
  MessageSquare,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react'
import { PersonButton } from '@/components/profile/ProfileContext'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { formatTime } from '@/lib/time'
import {
  canControlTimer,
  canEmergencyStop,
  canReopenTask,
  timerLockReason,
} from '@/lib/tasks/timerPermissions'
import {
  canBlockTask,
  canEditBlocker,
  canResolveBlocker,
} from '@/lib/tasks/blockerPermissions'
import { assignRule, canDeleteTask, canEditTask } from '@/lib/access'
import { tourAnchor } from '@/lib/tourAnchors'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { DependencyPicker } from '@/components/goals/DependencyPicker'
import { useTaskLinks } from '@/hooks/useTaskLinks'
import { AssigneePicker } from '@/components/workspaces/AssigneePicker'
import { useTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import {
  useCan,
  useOptionalWorkspaceDetail,
} from '@/components/workspaces/WorkspaceDetailContext'
import { useTaskBlocker } from '@/components/workspaces/WorkspaceBlockersContext'
import { BlockerButton } from '@/components/blockers/BlockerButton'
import { BlockerDisplay } from '@/components/blockers/BlockerDisplay'
import {
  BlockerDialogKind,
  BlockerDialogs,
} from '@/components/blockers/BlockerDialogs'
import { useTaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import {
  TASK_CHIP_CLASS,
  TaskCardShell,
  TaskDragProps,
} from '@/components/tasks/TaskCardShell'
import {
  TaskMoveOption,
  TaskMoveSelect,
} from '@/components/tasks/TaskMoveSelect'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { SaveTemplateButton } from '@/components/planning/SaveTemplateButton'
import { TaskNotesPanel } from '@/components/tasks/TaskNotesPanel'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useTaskNoteCount } from '@/components/workspaces/TaskNoteCountsContext'
import { useTaskDevelopment } from '@/components/development/DevelopmentDataContext'
import { TaskDevelopmentBadge } from '@/components/development/TaskDevelopmentBadge'
import type { AuthUser } from '@/hooks/useAuth'

function formatCollaboratorFocusTime(seconds: number) {
  const safe = Math.max(0, Math.floor(seconds))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  return hours > 0 ? `${hours}h ${minutes}m` : `${minutes}m`
}

const NOBODY = () => false

// A workspace task (shared or personal, flat or inside a Goal). The card frame
// is shared with the guest's local tasks (TaskCardShell); what's specific to a
// workspace task lives here: assignment, shared notes, dependencies, blockers,
// and the timer permission rules.
export function WorkspaceTaskCard({
  task,
  index,
  workedSeconds,
  members,
  user,
  onStart,
  onPause,
  onEmergencyStop,
  onFinish,
  onReopen,
  onEdit,
  onDelete,
  onAddSubtask,
  onReassign,
  moveOptions,
  onMoveTo,
  drag,
  blockedBy: knownBlockedBy,
  asSheet,
}: {
  // See TaskCardShell.
  asSheet?: boolean
  task: WorkspaceTask
  index?: number
  workedSeconds: number
  members: WorkspaceMember[]
  user: AuthUser | null
  onStart: () => void
  onPause: () => void
  // Owner and Admins only: stops someone else's running timer (never starts one).
  onEmergencyStop?: () => void
  onFinish: () => void
  onReopen?: () => void
  onEdit: () => void
  onDelete: () => void
  onAddSubtask?: () => void
  onReassign: (userId: string | null | string[]) => void
  moveOptions?: TaskMoveOption[]
  onMoveTo?: (parentId: string | null) => void
  drag?: TaskDragProps
  // The names of the tasks this one waits for, from a caller that has them.
  blockedBy?: string[]
}) {
  const [notesOpen, setNotesOpen] = useState(false)
  const [blockerDialog, setBlockerDialog] = useState<BlockerDialogKind | null>(
    null,
  )
  const [pickingDependencies, setPickingDependencies] = useState(false)
  const [finishingEarly, setFinishingEarly] = useState(false)
  const { waitingFor } = useTaskLinks(task.workspaceId, user?.id)
  const blockedBy = knownBlockedBy ?? waitingFor(task.id).map(one => one.name)
  const noteCount = useTaskNoteCount(task.id)
  const planning = useTaskPlanning()
  // Set when this task is a Development Task (its code is tracked on GitHub).
  const code = useTaskDevelopment(task.id)
  const completed = task.status === 'completed' || task.status === 'skipped'
  // Two different things read as "blocked" and stay separate: waiting on an
  // unfinished task (derived, `blockedBy`) and having a blocker
  // raised on the task (a stored status, with a reason and people who can
  // clear it).
  const dependencyBlocked = blockedBy.length > 0 && !completed
  const hasBlocker = task.status === 'blocked'
  const assignee = members.find(member => member.userId === task.assignedTo)
  const collaborators = (task.collaborators ?? []).filter(
    collaborator => collaborator.removedAt === null,
  )
  const ownCollaborator = collaborators.find(
    collaborator => collaborator.userId === user?.id,
  )
  const ownCompleted =
    ownCollaborator?.participationStatus === 'completed' ||
    ownCollaborator?.participationStatus === 'skipped'
  const blocked = dependencyBlocked || hasBlocker
  const running = task.status === 'working'
  // On a shared task everyone has their own timer: someone else's running one
  // must not turn this person's Start into Pause.
  const ownStatus = ownCollaborator?.participationStatus ?? task.status
  const ownRunning = ownStatus === 'working'
  const statusLabel = ownCompleted
    ? ownCollaborator?.participationStatus === 'skipped'
      ? 'Skipped'
      : 'Complete'
    : blocked
      ? 'Blocked'
      : running
        ? 'In focus'
        : completed
          ? task.status === 'skipped'
            ? 'Skipped'
            : 'Complete'
          : task.status === 'paused'
            ? 'Paused'
            : 'Queued'
  const assignees =
    collaborators.length > 0
      ? collaborators
          .map(collaborator =>
            members.find(member => member.userId === collaborator.userId),
          )
          .filter((member): member is WorkspaceMember => Boolean(member))
      : assignee
        ? [assignee]
        : []
  const isCollaborative = collaborators.length > 1
  const liveCollaboratorSeconds = (
    collaborator: (typeof collaborators)[number],
  ) =>
    Math.round(
      collaborator.focusedSeconds +
        (collaborator.participationStatus === 'working' &&
        collaborator.startedAt
          ? Math.max(0, Date.now() - collaborator.startedAt) / 1000
          : 0),
    )
  const collaborativeLiveSeconds = collaborators.reduce(
    (sum, collaborator) =>
      sum +
      (collaborator.participationStatus === 'working' && collaborator.startedAt
        ? Math.max(0, Date.now() - collaborator.startedAt) / 1000
        : 0),
    0,
  )
  const totalFocusedSeconds =
    isCollaborative && task.totalFocusSeconds !== undefined
      ? Math.round(task.totalFocusSeconds + collaborativeLiveSeconds)
      : workedSeconds
  const memberName = (userId: string) => {
    const member = members.find(item => item.userId === userId)
    return member?.fullName || member?.email || 'Member'
  }
  const statusText = (status: WorkspaceTask['status']) =>
    status === 'completed'
      ? 'Completed'
      : status === 'working'
        ? 'Working'
        : status === 'paused'
          ? 'Paused'
          : status === 'blocked'
            ? 'Blocked'
            : status === 'skipped'
              ? 'Skipped'
              : 'Queued'
  // What this person may do is a workspace-level fact (their role and
  // permissions, is this the personal workspace), so it's read from the
  // surrounding workspace rather than threaded through every list and card
  // between here and the page.
  const workspaceDetail = useOptionalWorkspaceDetail()
  // Nobody else to hand a task to in a personal workspace.
  const isPersonal = workspaceDetail?.isPersonal ?? false
  const can = useCan()
  const canEdit = canEditTask(task, user?.id, can)
  // Only the task's current assignee drives its timer; the Owner and Admins get
  // a separate, stop-only override for someone else's running one. The server
  // enforces the same rules — this just hides what it would reject.
  const timerActor = {
    userId: user?.id,
    isPersonal,
    isAdmin: workspaceDetail?.isAdmin ?? false,
  }
  const canTimer = canControlTimer(task, timerActor)
  const canReopen = ownCompleted || canReopenTask(task, timerActor)
  const canStop = canEmergencyStop(task, timerActor)

  // Blockers: everyone sees the active one; who may raise, edit or resolve it
  // follows lib/tasks/blockerPermissions.ts (the server enforces the same).
  const blocker = useTaskBlocker(task.id)
  const blockerActions = useTaskBlockerActionsContext()
  const blockerActor = { userId: user?.id, isPersonal }
  const canBlock = Boolean(blockerActions) && canBlockTask(task, blockerActor)
  const canEditThis =
    Boolean(blockerActions) &&
    blocker !== undefined &&
    canEditBlocker(task, blocker, blockerActor)
  const canResolveThis =
    Boolean(blockerActions) &&
    blocker !== undefined &&
    canResolveBlocker(
      task,
      blocker,
      blockerActor,
      members.map(member => member.userId),
    )

  // Brought into view (and briefly ringed) when a notification links here.
  const focus = useTaskFocus(task.id)
  const [highlighted, setHighlighted] = useState(false)
  useEffect(() => {
    if (!focus) return
    document
      .getElementById(`task-${task.id}`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHighlighted(true)
    const timer = setTimeout(() => setHighlighted(false), 3000)
    return () => clearTimeout(timer)
  }, [focus, task.id])

  return (
    <TaskCardShell
      asSheet={asSheet}
      id={`task-${task.id}`}
      className={highlighted ? 'ring-2 ring-[var(--ws-accent,#375b4b)]' : ''}
      title={task.name}
      description={task.description}
      index={index}
      tone={
        running && !ownCompleted
          ? 'running'
          : completed || ownCompleted
            ? 'done'
            : 'idle'
      }
      blocked={blocked}
      statusLabel={statusLabel}
      badge={
        code && (
          <TaskDevelopmentBadge
            task={task}
            development={code.development}
            connection={code.connection}
          />
        )
      }
      meta={
        <TaskPlanMeta
          task={task}
          timeZone={planning?.timeZone ?? 'UTC'}
          labels={planning?.labels.labels ?? []}
        />
      }
      focusLabel={isCollaborative ? 'All Focus Time' : 'Focused time'}
      workedSeconds={totalFocusedSeconds}
      plannedMinutes={task.plannedMinutes}
      progressLabel={task.progressLabel}
      progressPercentage={task.progressPercentage}
      drag={drag}
      headerActions={
        <SaveTemplateButton name={task.name} source={{ taskId: task.id }} />
      }
      onEdit={canEdit ? onEdit : undefined}
      onDelete={canDeleteTask(task, user?.id, can) ? onDelete : undefined}
      // No dialog follows: the task (and its focused-time history) is gone.
      confirmDelete
      leading={
        <>
          {!isPersonal && (
            <AssigneePicker
              assignee={assignee}
              assignees={assignees}
              members={members}
              onReassign={onReassign}
              onReassignMany={userIds => onReassign(userIds)}
              // A blocked task keeps an assignee: they can always clear the
              // blocker, so it never ends up with nobody able to.
              canUnassign={!hasBlocker}
              mayAssign={canEdit ? assignRule(user?.id, can) : NOBODY}
            />
          )}
          {onMoveTo && canEdit && (
            <TaskMoveSelect
              taskName={task.name}
              parentTaskId={task.parentTaskId}
              options={moveOptions}
              onMove={onMoveTo}
            />
          )}
        </>
      }
      actions={
        <>
          {onAddSubtask && (
            <button
              type="button"
              onClick={onAddSubtask}
              className={TASK_CHIP_CLASS}
            >
              <CirclePlus size={13} /> Subtask
            </button>
          )}
          {canEdit && (
            <button
              type="button"
              onClick={() => setPickingDependencies(true)}
              className={TASK_CHIP_CLASS}
            >
              <Link2 size={13} />
              Dependencies
              {blockedBy.length > 0 ? ` (${blockedBy.length})` : ''}
            </button>
          )}
          {canBlock && (
            <BlockerButton
              taskName={task.name}
              onClick={() => setBlockerDialog('block')}
            />
          )}
          <button
            type="button"
            {...tourAnchor('task-notes')}
            onClick={() => setNotesOpen(open => !open)}
            className={TASK_CHIP_CLASS}
          >
            <MessageSquare size={13} /> Notes
            {noteCount > 0 && (
              <span
                aria-label={`${noteCount} note${noteCount === 1 ? '' : 's'}`}
              >
                ({noteCount})
              </span>
            )}
          </button>
        </>
      }
      mainActions={
        <>
          {(completed || ownCompleted) && canReopen && onReopen && (
            <Button variant="secondary" onClick={onReopen}>
              <RotateCcw size={15} /> Continue
            </Button>
          )}
          {!completed && !ownCompleted && canTimer && (
            <button
              type="button"
              onClick={() =>
                dependencyBlocked ? setFinishingEarly(true) : onFinish()
              }
              disabled={hasBlocker}
              title={
                hasBlocker
                  ? 'Resolve the blocker before finishing this task'
                  : undefined
              }
              className={`${TASK_CHIP_CLASS} disabled:cursor-not-allowed disabled:opacity-50`}
            >
              Finish
            </button>
          )}
          {!completed && !ownCompleted && canTimer && (
            <Button
              variant={ownRunning ? 'danger' : 'primary'}
              onClick={ownRunning ? onPause : onStart}
              disabled={blocked}
              title={
                hasBlocker
                  ? 'Blocked — resolve the blocker to continue'
                  : dependencyBlocked
                    ? 'Waiting for another task to finish'
                    : undefined
              }
            >
              {ownRunning ? (
                <>
                  <Pause size={15} /> Pause
                </>
              ) : (
                <>
                  <Play size={15} />{' '}
                  {ownStatus === 'paused' ? 'Resume' : 'Start'}
                </>
              )}
            </Button>
          )}
          {!completed && !ownCompleted && !canTimer && !running && (
            <Button
              disabled
              title={timerLockReason(task, timerActor) ?? undefined}
            >
              <Play size={15} /> {task.status === 'paused' ? 'Resume' : 'Start'}
            </Button>
          )}
          {canStop && onEmergencyStop && (
            <Button
              variant="danger"
              onClick={onEmergencyStop}
              title="Stop this timer. The time already recorded is kept and the task stays assigned."
            >
              <Square size={14} /> Emergency stop
            </Button>
          )}
        </>
      }
    >
      {isCollaborative && (
        <div className="flex flex-wrap items-center gap-1.5">
          {collaborators.map(collaborator => {
            const member = members.find(m => m.userId === collaborator.userId)
            return (
              <PersonButton
                key={collaborator.id}
                userId={member?.userId}
                name={memberName(collaborator.userId)}
                title={`${memberName(collaborator.userId)}: ${statusText(collaborator.participationStatus)}`}
                className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-line bg-surface/70 py-1 pl-1 pr-2 text-tiny font-semibold text-ink"
              >
                <Avatar
                  person={member ?? { fullName: 'Member' }}
                  className="h-5 w-5 shrink-0 text-[8px]"
                />
                <span className="max-w-16 truncate">
                  {memberName(collaborator.userId).split(' ')[0]}
                </span>
                <span className="shrink-0 text-muted">
                  {statusText(collaborator.participationStatus)}
                </span>
                <span className="shrink-0 whitespace-nowrap font-mono tabular-nums text-muted">
                  {formatCollaboratorFocusTime(
                    liveCollaboratorSeconds(collaborator),
                  )}
                </span>
              </PersonButton>
            )
          })}
        </div>
      )}

      {dependencyBlocked && (
        <p className="rounded-lg border border-coral/20 bg-coral/5 px-3 py-2 text-[11px] font-semibold text-coral">
          Waiting for: {blockedBy.join(', ')}
        </p>
      )}

      {blocker && (
        <BlockerDisplay
          task={task}
          blocker={blocker}
          members={members}
          canResolve={canResolveThis}
          canEdit={canEditThis}
          onResolve={() => setBlockerDialog('resolve')}
          onEdit={() => setBlockerDialog('edit')}
        />
      )}

      {pickingDependencies && (
        <DependencyPicker
          task={task}
          userId={user?.id}
          onClose={() => setPickingDependencies(false)}
        />
      )}
      {finishingEarly && (
        <ConfirmModal
          title="Finish it before the tasks it waits for?"
          message={`"${task.name}" still waits for ${blockedBy.join(', ')}. You can finish it anyway; tasks waiting for this one can then start.`}
          confirmLabel="Finish anyway"
          onConfirm={() => {
            setFinishingEarly(false)
            onFinish()
          }}
          onClose={() => setFinishingEarly(false)}
        />
      )}

      {notesOpen && (
        <TaskNotesPanel
          taskId={task.id}
          workspaceId={task.workspaceId}
          user={user}
          members={members}
        />
      )}

      <BlockerDialogs
        kind={blockerDialog}
        task={task}
        blocker={blocker}
        members={members}
        user={user}
        onClose={() => setBlockerDialog(null)}
      />
    </TaskCardShell>
  )
}
