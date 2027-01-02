'use client'

import { ReactNode, useEffect, useState } from 'react'
import {
  Check,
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
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { Modal } from '@/components/ui/Modal'
import { DependencyPicker } from '@/components/goals/DependencyPicker'
import { useTaskLinks } from '@/hooks/useTaskLinks'
import {
  AssigneePicker,
  AssigneeStack,
} from '@/components/workspaces/AssigneePicker'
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
import { TaskActivity } from '@/components/tasks/TaskActivity'
import {
  TaskDescription,
  TaskFields,
  TaskTitleField,
} from '@/components/tasks/TaskFields'
import { PanelSection, TaskPanelBody } from '@/components/tasks/TaskPanelBody'
import { TaskDragProps, TaskRow, TaskTone } from '@/components/tasks/TaskRow'
import { TASK_CHIP_CLASS } from '@/components/tasks/taskChip'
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
const TO_DO = 'To do'

// A workspace task (shared or personal, flat or inside a Goal): one line in a
// list, and everything about it in a panel once it is opened. Who may do what
// with it is worked out here, for both.
type WorkspaceTaskCardProps = {
  task: WorkspaceTask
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
  // Saves a change made in the open task. Without it the form is the only way.
  onUpdate?: (update: Partial<WorkspaceTask>) => void
  onDelete: () => void
  onAddSubtask?: () => void
  onReassign: (userId: string | null | string[]) => void
  moveOptions?: TaskMoveOption[]
  onMoveTo?: (parentId: string | null) => void
  drag?: TaskDragProps
  // The names of the tasks this one waits for, from a caller that has them.
  blockedBy?: string[]
  // What it waits for and what waits for it, from a caller that knows.
  orderOfWork?: ReactNode
  // The open task itself, for whoever already has a panel around it.
  inPanel?: boolean
}

export function WorkspaceTaskCard(props: WorkspaceTaskCardProps) {
  const {
    task,
    workedSeconds,
    members,
    user,
    onStart,
    onPause,
    onEmergencyStop,
    onFinish,
    onReopen,
    onEdit,
    onUpdate,
    onDelete,
    onAddSubtask,
    onReassign,
    moveOptions,
    onMoveTo,
    drag,
    blockedBy: knownBlockedBy,
    orderOfWork,
    inPanel = false,
  } = props
  const [open, setOpen] = useState(false)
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
            : TO_DO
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
              : TO_DO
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
    if (!focus || inPanel) return
    document
      .getElementById(`task-${task.id}`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    setHighlighted(true)
    const timer = setTimeout(() => setHighlighted(false), 3000)
    return () => clearTimeout(timer)
  }, [focus, task.id, inPanel])

  const may = {
    finish: !completed && !ownCompleted && canTimer,
    reopen: (completed || ownCompleted) && canReopen && Boolean(onReopen),
  }
  const finish = () =>
    dependencyBlocked ? setFinishingEarly(true) : onFinish()
  const tone: TaskTone =
    running && !ownCompleted
      ? 'running'
      : completed || ownCompleted
        ? 'done'
        : 'idle'
  const badge = code && (
    <TaskDevelopmentBadge
      task={task}
      development={code.development}
      connection={code.connection}
    />
  )
  const meta = (
    <TaskPlanMeta
      task={task}
      timeZone={planning?.timeZone ?? 'UTC'}
      labels={planning?.labels.labels ?? []}
    />
  )
  const mayDelete = canDeleteTask(task, user?.id, can) ? onDelete : undefined
  // `isSmall` in a list; the panel names it in full.
  const timerButton = (isSmall: boolean) => {
    const size = isSmall ? '!min-h-8 !px-2.5 !py-1 max-sm:!min-h-11' : ''
    if (may.finish)
      return (
        <Button
          variant={ownRunning ? 'danger' : isSmall ? 'secondary' : 'primary'}
          onClick={ownRunning ? onPause : onStart}
          disabled={blocked}
          className={size}
          title={
            hasBlocker
              ? 'Blocked. Resolve the blocker to continue.'
              : dependencyBlocked
                ? 'Waiting for another task to finish'
                : undefined
          }
        >
          {ownRunning ? (
            <>
              <Pause size={14} /> Pause
            </>
          ) : (
            <>
              <Play size={14} /> {ownStatus === 'paused' ? 'Resume' : 'Start'}
            </>
          )}
        </Button>
      )
    if (isSmall || completed || ownCompleted || running) return null
    return (
      <Button disabled title={timerLockReason(task, timerActor) ?? undefined}>
        <Play size={14} /> {task.status === 'paused' ? 'Resume' : 'Start'}
      </Button>
    )
  }
  const finishDialog = finishingEarly && (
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
  )
  const element = `task-${task.id}`

  if (!inPanel)
    return (
      <TaskRow
        id={element}
        className={
          highlighted ? 'ring-2 ring-inset ring-[var(--ws-accent,#375b4b)]' : ''
        }
        title={task.name}
        tone={tone}
        blocked={blocked && !ownCompleted}
        statusLabel={
          statusLabel === TO_DO || tone === 'done' ? undefined : statusLabel
        }
        onToggle={
          may.reopen ? onReopen : may.finish && !hasBlocker ? finish : undefined
        }
        toggleLabel={`${may.reopen ? 'Reopen' : 'Finish'} ${task.name}`}
        onOpen={() => setOpen(true)}
        badge={badge}
        meta={meta}
        note={
          noteCount > 0 && (
            <span
              title={`${noteCount} note${noteCount === 1 ? '' : 's'}`}
              className="inline-flex shrink-0 items-center gap-1 text-detail text-muted"
            >
              <MessageSquare size={12} aria-hidden />
              {noteCount}
              <span className="sr-only">
                {noteCount === 1 ? 'note' : 'notes'}
              </span>
            </span>
          )
        }
        workedSeconds={totalFocusedSeconds}
        plannedMinutes={task.plannedMinutes}
        people={
          !isPersonal && <AssigneeStack members={assignees} opensProfiles />
        }
        action={timerButton(true)}
        isActionKept={ownRunning}
        drag={drag}
        onEdit={canEdit ? onEdit : undefined}
        onDelete={mayDelete}
      >
        {finishDialog}
        {open && (
          <Modal
            side
            size="lg"
            title={task.name}
            heading={
              canEdit && onUpdate ? (
                <TaskTitleField
                  name={task.name}
                  onSave={name => onUpdate({ name })}
                />
              ) : undefined
            }
            onClose={() => setOpen(false)}
          >
            <WorkspaceTaskCard {...props} inPanel />
          </Modal>
        )}
      </TaskRow>
    )

  const people = !isPersonal && (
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
  )
  return (
    <TaskPanelBody
      title={task.name}
      tone={tone}
      blocked={blocked && !ownCompleted}
      statusLabel={statusLabel}
      badge={badge}
      focusLabel={isCollaborative ? 'Time of everybody' : 'Time worked'}
      workedSeconds={totalFocusedSeconds}
      plannedMinutes={task.plannedMinutes}
      progressLabel={task.progressLabel}
      progressPercentage={task.progressPercentage}
      headerActions={
        <SaveTemplateButton name={task.name} source={{ taskId: task.id }} />
      }
      onEdit={canEdit ? onEdit : undefined}
      onDelete={mayDelete}
      mainActions={
        <>
          {canStop && onEmergencyStop && (
            <Button
              variant="danger"
              onClick={onEmergencyStop}
              title="Stop this timer. The time already recorded is kept and the task stays assigned."
            >
              <Square size={14} /> Emergency stop
            </Button>
          )}
          {may.reopen && (
            <Button variant="secondary" onClick={onReopen}>
              <RotateCcw size={15} /> Continue
            </Button>
          )}
          {may.finish && (
            <Button
              variant="secondary"
              onClick={finish}
              disabled={hasBlocker}
              title={
                hasBlocker
                  ? 'Resolve the blocker before finishing this task'
                  : undefined
              }
            >
              <Check size={15} /> Finish
            </Button>
          )}
          {timerButton(false)}
        </>
      }
    >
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

      {canEdit && onUpdate ? (
        <TaskFields
          task={task}
          // A Development Task is one branch and one Pull Request.
          canRepeat={!code}
          people={people}
          parent={
            onMoveTo && (
              <TaskMoveSelect
                taskName={task.name}
                parentTaskId={task.parentTaskId}
                options={moveOptions}
                onMove={onMoveTo}
              />
            )
          }
          onSave={onUpdate}
        />
      ) : (
        <div className="space-y-3">
          <div className="flex empty:hidden">{people}</div>
          {meta}
        </div>
      )}

      {isCollaborative && (
        <ul className="divide-y divide-line/70 rounded-xl border border-line">
          {collaborators.map(collaborator => {
            const member = members.find(m => m.userId === collaborator.userId)
            return (
              <li
                key={collaborator.id}
                className="flex min-h-11 items-center gap-2.5 px-3 text-xs"
              >
                <PersonButton
                  userId={member?.userId}
                  name={memberName(collaborator.userId)}
                  className="flex min-h-8 min-w-0 flex-1 items-center gap-2 text-left font-semibold text-ink"
                >
                  <Avatar
                    person={member ?? { fullName: 'Member' }}
                    className="h-6 w-6 shrink-0 text-tiny"
                  />
                  <span className="truncate">
                    {memberName(collaborator.userId)}
                  </span>
                </PersonButton>
                <span className="text-muted">
                  {statusText(collaborator.participationStatus)}
                </span>
                <span className="w-16 text-right tabular-nums text-muted">
                  {formatCollaboratorFocusTime(
                    liveCollaboratorSeconds(collaborator),
                  )}
                </span>
              </li>
            )
          })}
        </ul>
      )}

      <TaskDescription
        value={task.description}
        onSave={
          canEdit && onUpdate
            ? description => onUpdate({ description })
            : undefined
        }
      />

      {(canEdit || dependencyBlocked || orderOfWork) && (
        <PanelSection
          title="Dependencies"
          action={
            canEdit && (
              <button
                type="button"
                onClick={() => setPickingDependencies(true)}
                className={TASK_CHIP_CLASS}
              >
                <Link2 size={13} /> Change
              </button>
            )
          }
        >
          {dependencyBlocked && (
            <p className="mb-2 text-xs font-semibold text-coral">
              Waiting for: {blockedBy.join(', ')}
            </p>
          )}
          {orderOfWork ??
            (!dependencyBlocked && (
              <p className="text-xs text-muted">
                Waits for no other task. It can start at any time.
              </p>
            ))}
        </PanelSection>
      )}

      {(onAddSubtask || canBlock) && (
        <div className="flex flex-wrap gap-2">
          {onAddSubtask && (
            <button
              type="button"
              onClick={onAddSubtask}
              className={TASK_CHIP_CLASS}
            >
              <CirclePlus size={13} /> Add a subtask
            </button>
          )}
          {canBlock && (
            <BlockerButton
              taskName={task.name}
              onClick={() => setBlockerDialog('block')}
            />
          )}
        </div>
      )}

      <PanelSection title="Notes">
        <TaskNotesPanel
          taskId={task.id}
          workspaceId={task.workspaceId}
          user={user}
          members={members}
        />
      </PanelSection>

      <TaskActivity task={task} members={members} />

      {pickingDependencies && (
        <DependencyPicker
          task={task}
          userId={user?.id}
          onClose={() => setPickingDependencies(false)}
        />
      )}
      {finishDialog}
      <BlockerDialogs
        kind={blockerDialog}
        task={task}
        blocker={blocker}
        members={members}
        user={user}
        onClose={() => setBlockerDialog(null)}
      />
    </TaskPanelBody>
  )
}
