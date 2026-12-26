'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import {
  Archive,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleCheck,
  CirclePlus,
  GitBranch,
  RotateCcw,
  Sparkles,
  Target,
  Trash2,
} from 'lucide-react'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { SuggestTasksModal } from '@/components/ai/SuggestTasksModal'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { WorkspaceTaskList } from '@/components/workspaces/WorkspaceTaskList'
import { WorkspaceTaskForm } from '@/components/workspaces/WorkspaceTaskForm'
import { CompletionModal } from '@/components/tasks/CompletionModal'
import { TaskEditConflictBanner } from '@/components/tasks/TaskEditConflictBanner'
import { TaskPresenceLine } from '@/components/tasks/TaskPresenceLine'
import { useTaskEditSession } from '@/hooks/useTaskEditSession'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { DeleteParentModal } from '@/components/tasks/DeleteParentModal'
import { GoalDetailHeader } from '@/components/goals/GoalDetailHeader'
import { GoalForm } from '@/components/goals/GoalForm'
import { GoalRepositoryControl } from '@/components/goals/GoalRepositoryControl'
import { useOptionalDevelopmentData } from '@/components/development/DevelopmentDataContext'
import { DependencyPicker } from '@/components/goals/DependencyPicker'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { useGoalFocus } from '@/components/workspaces/FocusedGoalContext'
import { useCompletionAlert } from '@/hooks/useCompletionAlert'
import { useGoalDetail } from '@/hooks/useGoalDetail'
import { GoalFormValues } from '@/hooks/useWorkspaceGoals'
import type { AuthUser } from '@/hooks/useAuth'
import { Goal, Idea, WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import { TaskFormValues } from '@/types'
import { canDeleteTask, canEditTask } from '@/lib/access'
import {
  useCan,
  useOptionalWorkspaceDetail,
} from '@/components/workspaces/WorkspaceDetailContext'
import { fullListIndexes } from '@/lib/tasks/reorder'
import {
  EMPTY_TASK_FORM,
  assigneeIdsOf,
  formToTaskUpdate,
  taskToForm,
} from '@/lib/tasks/taskForm'

const STATUS_STYLES: Record<Goal['status'], string> = {
  active: 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]',
  completed: 'bg-sage/15 text-forest',
  archived: 'bg-slate-100 text-muted',
}
const STATUS_LABEL: Record<Goal['status'], string> = {
  active: 'Active',
  completed: 'Completed',
  archived: 'Archived',
}

// A single Goal, rendered as a card that expands in place to its full detail
// (stats, currently-working, task/subtask tree, dependencies) — the same
// "one card, expand in place, no navigation" pattern already used for the
// Daily Report (WorkspaceSummarySection) and for a task's own subtasks
// (WorkspaceParentTaskCard). There is deliberately no separate Goals route.
export function GoalCard({
  goal,
  workspaceId,
  isPersonal,
  soundEnabled,
  user,
  members,
  updateGoal,
  setGoalStatus,
  deleteGoal,
  onWorkingTasksChange,
  onBlockedTasksChange,
  ideas,
}: {
  goal: Goal
  workspaceId: string
  // A personal workspace has no assignment step, so its sole member is the
  // implicit assignee of every task's timer.
  isPersonal: boolean
  // The user's completion-sound preference (gates the "finished" alarm).
  soundEnabled: boolean
  user: AuthUser | null
  members: WorkspaceMember[]
  updateGoal: (
    id: string,
    update: Partial<
      Pick<
        Goal,
        | 'name'
        | 'description'
        | 'targetDate'
        | 'status'
        | 'ideaId'
        | 'projectId'
      >
    >,
  ) => void
  setGoalStatus: (id: string, status: Goal['status']) => void
  deleteGoal?: (id: string) => void
  onWorkingTasksChange: (goalId: string, tasks: WorkspaceTask[]) => void
  onBlockedTasksChange?: (goalId: string, tasks: WorkspaceTask[]) => void
  ideas?: Idea[]
}) {
  const [expanded, setExpanded] = useState(false)
  const [pendingDeleteGoal, setPendingDeleteGoal] = useState(false)
  const completionAlert = useCompletionAlert<WorkspaceTask>(soundEnabled)
  const {
    tasks,
    ready: tasksReady,
    error: tasksError,
    startTask,
    pauseTask,
    emergencyStopTask,
    finishTask,
    reopenTask,
    clearCompletedTasks,
    addTask,
    updateTask,
    deleteTask,
    moveTask,
    reorderTasks,
    reassignTask,
    blockerActions,
    getLiveSeconds,
    dependencies,
    addDependency,
    removeDependency,
    blockingTasksFor,
  } = useGoalDetail(
    goal.id,
    workspaceId,
    user,
    members,
    completionAlert.notify,
    isPersonal,
    goal.ideaId ?? null,
  )

  const [taskModal, setTaskModal] = useState<'add' | 'edit' | null>(null)
  const [taskForm, setTaskForm] = useState<TaskFormValues>(EMPTY_TASK_FORM)
  const [taskAssignees, setTaskAssignees] = useState<string[]>([])
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
  const [pendingParentId, setPendingParentId] = useState<string | null>(null)
  // Live side of the edit form: who else has this task open, and whether
  // someone else changed it since the form was opened.
  const edit = useTaskEditSession({
    open: taskModal === 'edit',
    taskId: editingTaskId,
    tasks,
    form: taskForm,
    assignees: taskAssignees,
    user,
  })
  const [pendingDeleteParent, setPendingDeleteParent] = useState<{
    task: WorkspaceTask
    childCount: number
  } | null>(null)
  const [dependencyTask, setDependencyTask] = useState<WorkspaceTask | null>(
    null,
  )
  const [suggesting, setSuggesting] = useState(false)
  const [editingGoal, setEditingGoal] = useState(false)
  const [goalForm, setGoalForm] = useState<GoalFormValues>({
    name: goal.name,
    description: goal.description ?? '',
    targetDate: goal.targetDate ?? '',
  })

  useEffect(() => {
    if (expanded && tasksError) showErrorToast(tasksError)
  }, [expanded, tasksError])

  const isDone = (task: WorkspaceTask) =>
    task.status === 'completed' || task.status === 'skipped'
  useEffect(() => {
    onWorkingTasksChange(
      goal.id,
      tasks.filter(task => task.status === 'working'),
    )
  }, [goal.id, onWorkingTasksChange, tasks])
  useEffect(() => {
    onBlockedTasksChange?.(
      goal.id,
      tasks.filter(task => task.status === 'blocked'),
    )
  }, [goal.id, onBlockedTasksChange, tasks])

  // A notification can point at a task inside this goal; the goal opens itself
  // so the task's card exists to be scrolled to. Once per request — closing the
  // goal afterwards must stick, however often its tasks update.
  const taskFocus = useAnyTaskFocus()
  const handledFocus = useRef<typeof taskFocus>(null)
  useEffect(() => {
    if (!taskFocus || handledFocus.current === taskFocus) return
    if (!tasks.some(task => task.id === taskFocus.id)) return
    handledFocus.current = taskFocus
    setExpanded(true)
  }, [taskFocus, tasks])

  // Arriving from a Slack message's "Open Goal" button: this goal opens and
  // scrolls itself into view. Same once-per-request rule as the task focus
  // above — closing it again afterwards has to stick.
  const goalFocus = useGoalFocus(goal.id)
  const handledGoalFocus = useRef<typeof goalFocus>(null)
  useEffect(() => {
    if (!goalFocus || handledGoalFocus.current === goalFocus) return
    handledGoalFocus.current = goalFocus
    setExpanded(true)
    document
      .getElementById(`goal-${goal.id}`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }, [goalFocus, goal.id])
  const totalTasks = tasks.length
  const completedTasks = tasks.filter(isDone).length
  const visibleTasks = tasks.filter(task => task.completedClearedAt == null)
  const visibleCompletedTasks = visibleTasks.filter(isDone)
  // The overview's filters cover every Goal's tasks too.
  const planning = useTaskPlanning()
  const shownTasks = planning ? planning.apply(visibleTasks) : visibleTasks
  const matchCount = planning?.filtering
    ? visibleTasks.filter(planning.matches).length
    : null
  const handleReorder = (from: number, to: number) => {
    const isRoot = (task: WorkspaceTask) => task.parentTaskId === null
    const indexes = fullListIndexes(
      tasks.filter(isRoot),
      shownTasks.filter(isRoot),
      from,
      to,
    )
    if (indexes) reorderTasks(...indexes)
  }
  const focusedSeconds = Math.round(
    tasks.reduce((total, task) => total + getLiveSeconds(task), 0),
  )
  const progress =
    totalTasks === 0 ? 0 : Math.round((completedTasks / totalTasks) * 100)
  // Blocked either way: waiting on an unfinished dependency, or carrying a
  // blocker someone raised.
  const blockedTaskCount = tasks.filter(
    task =>
      !isDone(task) &&
      (task.status === 'blocked' || blockingTasksFor(task.id).length > 0),
  ).length
  const hasWorkingTask = tasks.some(task => task.status === 'working')

  const closeTaskModal = () => {
    setTaskModal(null)
    setEditingTaskId(null)
    setPendingParentId(null)
  }
  const openAddTask = () => {
    setTaskForm(EMPTY_TASK_FORM)
    setTaskAssignees([])
    setPendingParentId(null)
    setTaskModal('add')
  }
  const openAddSubtask = (parentId: string) => {
    setTaskForm(EMPTY_TASK_FORM)
    setTaskAssignees([])
    setPendingParentId(parentId)
    setTaskModal('add')
  }
  const openEditTask = (task: WorkspaceTask) => {
    setEditingTaskId(task.id)
    const form = taskToForm(task)
    setTaskForm(form)
    const assignees = assigneeIdsOf(task)
    setTaskAssignees(assignees)
    edit.begin(task, form, assignees)
    setTaskModal('edit')
  }
  const reloadTheirVersion = () => {
    if (edit.task) openEditTask(edit.task)
  }

  const handleAddTask = (event: FormEvent) => {
    if (addTask(event, taskForm, pendingParentId, taskAssignees)) {
      closeTaskModal()
      showSuccessToast(pendingParentId ? 'Subtask added.' : 'Task added.')
    }
  }
  const handleEditTask = (event: FormEvent) => {
    event.preventDefault()
    if (!editingTaskId || !taskForm.name.trim()) return
    const task = tasks.find(t => t.id === editingTaskId)
    updateTask(editingTaskId, formToTaskUpdate(taskForm, task))
    if (taskAssignees.join('|') !== assigneeIdsOf(task).join('|')) {
      reassignTask(editingTaskId, taskAssignees)
    }
    closeTaskModal()
    showSuccessToast('Task updated.')
  }
  const handleFinishTask = (task: WorkspaceTask) => {
    finishTask(task)
    showSuccessToast(`${task.name} finished.`)
  }
  const handleReopenTask = (task: WorkspaceTask) => {
    reopenTask(task)
    showSuccessToast(`${task.name} reopened.`)
  }
  const handleDeleteTask = (id: string) => {
    deleteTask(id)
    showSuccessToast('Task removed.')
  }
  const handleDeleteParent = (task: WorkspaceTask) => {
    const childCount = tasks.filter(t => t.parentTaskId === task.id).length
    setPendingDeleteParent({ task, childCount })
  }
  const handleMoveTo = (taskId: string, parentId: string | null) => {
    moveTask(taskId, parentId)
    showSuccessToast(
      parentId ? 'Subtask moved under its new task.' : 'Task made standalone.',
    )
  }
  const confirmDeleteParentAndChildren = () => {
    if (!pendingDeleteParent) return
    tasks
      .filter(task => task.parentTaskId === pendingDeleteParent.task.id)
      .forEach(child => deleteTask(child.id))
    deleteTask(pendingDeleteParent.task.id)
    showSuccessToast(
      `${pendingDeleteParent.task.name} and its subtasks were removed.`,
    )
    setPendingDeleteParent(null)
  }
  const confirmOrphanChildren = () => {
    if (!pendingDeleteParent) return
    // Deleting the parent sets its subtasks free by itself; this shows it at
    // once, and in the activity, for those this person may change.
    tasks
      .filter(
        task =>
          task.parentTaskId === pendingDeleteParent.task.id &&
          canEditTask(task, user?.id, can),
      )
      .forEach(child => moveTask(child.id, null))
    deleteTask(pendingDeleteParent.task.id)
    showSuccessToast(
      `${pendingDeleteParent.task.name} removed — its subtasks are now standalone tasks in this goal.`,
    )
    setPendingDeleteParent(null)
  }

  const openEditGoal = () => {
    setGoalForm({
      name: goal.name,
      description: goal.description ?? '',
      targetDate: goal.targetDate ?? '',
      ideaId: goal.ideaId ?? '',
      projectId: goal.projectId ?? '',
    })
    setEditingGoal(true)
  }
  const handleEditGoal = (event: FormEvent) => {
    event.preventDefault()
    if (!goalForm.name.trim()) return
    updateGoal(goal.id, {
      name: goalForm.name.trim(),
      description: goalForm.description.trim() || null,
      targetDate: goalForm.targetDate || null,
      ideaId: goalForm.ideaId || null,
      // Only when changed: before the projects migration there is no column.
      ...((goalForm.projectId || null) !== (goal.projectId ?? null) && {
        projectId: goalForm.projectId || null,
      }),
    })
    setEditingGoal(false)
    showSuccessToast('Goal updated.')
  }

  const can = useCan()
  const detail = useOptionalWorkspaceDetail()
  const isAdmin = detail?.isAdmin ?? false
  const canSuggest = goal.status === 'active' && detail?.workspace?.aiEnabled
  const canManage = can('manage_goals')
  // Development data, when the Overview provides it (Development on).
  const development = useOptionalDevelopmentData()
  const canDeleteGoal =
    canManage && (can('delete_others_work') || goal.createdBy === user?.id)

  const confirmDeleteGoal = () => {
    deleteGoal?.(goal.id)
    setPendingDeleteGoal(false)
    showSuccessToast('Goal deleted.')
  }

  const StatusIcon =
    goal.status === 'completed'
      ? CircleCheck
      : goal.status === 'archived'
        ? Archive
        : Target

  return (
    <div
      id={`goal-${goal.id}`}
      className="rounded-2xl border border-line bg-panel shadow-sm"
    >
      <div className="flex w-full items-start gap-3 px-5 py-4">
        <button
          type="button"
          onClick={() => setExpanded(open => !open)}
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
        >
          {expanded ? (
            <ChevronDown size={16} className="mt-0.5 shrink-0 text-muted" />
          ) : (
            <ChevronRight size={16} className="mt-0.5 shrink-0 text-muted" />
          )}
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <h3 className="min-w-0 truncate text-sm font-bold tracking-tight text-ink">
                {goal.name}
              </h3>
              {(goal.status !== 'active' || hasWorkingTask) && (
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 font-mono text-[9px] uppercase ${STATUS_STYLES[goal.status]}`}
                >
                  <StatusIcon size={10} /> {STATUS_LABEL[goal.status]}
                </span>
              )}
              {matchCount !== null && tasksReady && (
                <span
                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ${matchCount > 0 ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]' : 'bg-slate-100 text-muted'}`}
                >
                  {matchCount} matching
                </span>
              )}
            </div>
            {!expanded && goal.description && (
              <p className="mt-1 line-clamp-1 text-xs text-muted">
                {goal.description}
              </p>
            )}
            {!expanded && development?.enabled && goal.repository && (
              <p className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold text-muted">
                <GitBranch size={11} />
                {goal.repository.fullName}
              </p>
            )}
            {!expanded && goal.targetDate && (
              <p className="mt-1 flex items-center gap-1.5 text-[10px] font-semibold text-muted">
                <CalendarDays size={11} />
                Target{' '}
                {new Date(goal.targetDate).toLocaleDateString(undefined, {
                  month: 'short',
                  day: 'numeric',
                })}
              </p>
            )}
          </div>
        </button>

        {goal.status === 'archived' && canDeleteGoal && !expanded && (
          <button
            type="button"
            aria-label={`Delete ${goal.name}`}
            onClick={() => setPendingDeleteGoal(true)}
            className="shrink-0 rounded-lg p-2 text-muted transition hover:bg-coral/10 hover:text-coral"
          >
            <Trash2 size={15} />
          </button>
        )}
      </div>

      {expanded && (
        <div className="space-y-6 border-t border-line/70 px-5 py-5">
          <GoalDetailHeader
            goal={goal}
            progress={progress}
            focusedSeconds={focusedSeconds}
            totalTasks={totalTasks}
            completedTasks={completedTasks}
            blockedTasks={blockedTaskCount}
            {...(canManage && {
              onEdit: openEditGoal,
              onMarkComplete: () => {
                setGoalStatus(goal.id, 'completed')
                showSuccessToast('Goal marked complete.')
              },
              onArchive: () => {
                setGoalStatus(goal.id, 'archived')
                showSuccessToast('Goal archived.')
              },
              onReactivate: () => {
                setGoalStatus(goal.id, 'active')
                showSuccessToast('Goal reactivated.')
              },
            })}
            onDelete={
              canDeleteGoal && goal.status === 'archived'
                ? () => setPendingDeleteGoal(true)
                : undefined
            }
          />
          {development?.enabled && (
            <GoalRepositoryControl
              goal={goal}
              repositories={(
                development.github.connection?.repositories ?? []
              ).filter(repo => repo.status === 'connected')}
              connectUrl={isAdmin ? development.github.connectUrl : null}
              canEdit={canManage}
            />
          )}

          <div>
            <div className="mb-3 flex items-center justify-between">
              <h4 className="text-xs font-bold tracking-tight text-ink">
                Tasks
              </h4>
              <div className="flex flex-wrap justify-end gap-2">
                {canSuggest && (
                  <Button variant="ghost" onClick={() => setSuggesting(true)}>
                    <Sparkles size={14} className="text-violet-600" /> Suggest
                    tasks
                  </Button>
                )}
                <Button onClick={openAddTask}>
                  <CirclePlus size={14} /> Add task
                </Button>
              </div>
            </div>
            {!tasksReady ? (
              <div className="space-y-3">
                <Skeleton className="h-20 rounded-2xl" />
                <Skeleton className="h-20 rounded-2xl" />
              </div>
            ) : visibleTasks.length === 0 ? (
              <EmptyState size="sm">
                {tasks.length === 0
                  ? 'No tasks in this goal yet - add one to start breaking down the work.'
                  : 'No visible tasks in this goal.'}
              </EmptyState>
            ) : shownTasks.length === 0 ? (
              <EmptyState size="sm">
                No tasks in this goal match these filters.
              </EmptyState>
            ) : (
              <TaskBlockerActionsContext.Provider value={blockerActions}>
                {/* Clearing covers every finished task, so not while some
                    are hidden, and not for somebody who may only change their
                    own. The same goes for the order of the list. */}
                {!planning?.filtering && can('edit_others_tasks') && (
                  <div className="mb-3 flex justify-end">
                    <ClearCompletedButton
                      count={visibleCompletedTasks.length}
                      onClear={() => clearCompletedTasks(goal.id)}
                    />
                  </div>
                )}
                <WorkspaceTaskList
                  tasks={shownTasks}
                  allTasks={visibleTasks}
                  members={members}
                  user={user}
                  getWorkedSeconds={getLiveSeconds}
                  onStart={startTask}
                  onPause={pauseTask}
                  onEmergencyStop={emergencyStopTask}
                  onFinish={handleFinishTask}
                  onReopen={handleReopenTask}
                  onEdit={openEditTask}
                  onDelete={handleDeleteTask}
                  onReassign={reassignTask}
                  onReorder={
                    can('edit_others_tasks') &&
                    (!planning || planning.reorderable)
                      ? handleReorder
                      : undefined
                  }
                  onAddSubtask={openAddSubtask}
                  onDeleteParent={handleDeleteParent}
                  onMoveTo={handleMoveTo}
                  getBlockedBy={task =>
                    blockingTasksFor(task.id).map(t => t.name)
                  }
                  onManageDependencies={task => setDependencyTask(task)}
                />
              </TaskBlockerActionsContext.Provider>
            )}
          </div>
        </div>
      )}

      {taskModal === 'add' && (
        <Modal
          eyebrow={pendingParentId ? 'New subtask' : 'New task'}
          title={pendingParentId ? 'Add a subtask' : 'Add a task'}
          onClose={closeTaskModal}
          fill
        >
          <WorkspaceTaskForm
            values={taskForm}
            setValues={setTaskForm}
            isPersonal={isPersonal}
            members={members}
            assignedTo={taskAssignees}
            setAssignedTo={setTaskAssignees}
            submitLabel={pendingParentId ? 'Add subtask' : 'Add task'}
            onSubmit={handleAddTask}
            onCancel={closeTaskModal}
            ideas={ideas}
            showReferenceIdea={false}
          />
        </Modal>
      )}
      {taskModal === 'edit' && (
        <Modal
          eyebrow="Edit task"
          title="Refine this task"
          onClose={closeTaskModal}
          fill
        >
          {edit.remoteChanged && (
            <TaskEditConflictBanner
              onLoadTheirVersion={reloadTheirVersion}
              onKeepMine={edit.keepMine}
            />
          )}
          <TaskPresenceLine viewers={edit.presence.viewers} />
          <WorkspaceTaskForm
            taskId={editingTaskId ?? undefined}
            values={taskForm}
            setValues={setTaskForm}
            isPersonal={isPersonal}
            members={members}
            assignedTo={taskAssignees}
            setAssignedTo={setTaskAssignees}
            submitLabel="Save changes"
            onSubmit={handleEditTask}
            onCancel={closeTaskModal}
            ideas={ideas}
            showReferenceIdea={false}
          />
        </Modal>
      )}
      {suggesting && (
        <SuggestTasksModal
          goal={goal}
          onAdd={(event, picked) => {
            for (const { title, note, priority } of picked)
              addTask(event, {
                ...EMPTY_TASK_FORM,
                name: title,
                description: note,
                priority: priority ?? '',
              })
            setSuggesting(false)
            showSuccessToast(
              picked.length === 1
                ? 'Task added.'
                : `${picked.length} tasks added.`,
            )
          }}
          onClose={() => setSuggesting(false)}
        />
      )}
      {editingGoal && (
        <Modal
          eyebrow="Edit goal"
          title="Refine this goal"
          onClose={() => setEditingGoal(false)}
        >
          <GoalForm
            values={goalForm}
            setValues={setGoalForm}
            submitLabel="Save changes"
            onSubmit={handleEditGoal}
            onCancel={() => setEditingGoal(false)}
            ideas={ideas}
          />
        </Modal>
      )}
      {completionAlert.task && (
        <CompletionModal
          taskName={completionAlert.task.name}
          onStop={completionAlert.dismiss}
        />
      )}
      {pendingDeleteParent && (
        <DeleteParentModal
          taskName={pendingDeleteParent.task.name}
          childCount={pendingDeleteParent.childCount}
          onDeleteAll={
            tasks
              .filter(t => t.parentTaskId === pendingDeleteParent.task.id)
              .every(child => canDeleteTask(child, user?.id, can))
              ? confirmDeleteParentAndChildren
              : undefined
          }
          onOrphan={confirmOrphanChildren}
          onClose={() => setPendingDeleteParent(null)}
        />
      )}
      {dependencyTask && (
        <DependencyPicker
          task={dependencyTask}
          allTasks={tasks}
          dependencies={dependencies}
          onAdd={blockingTaskId =>
            addDependency(blockingTaskId, dependencyTask.id)
          }
          onRemove={removeDependency}
          onClose={() => setDependencyTask(null)}
        />
      )}
      {pendingDeleteGoal && (
        <ConfirmModal
          title="Delete this archived goal?"
          message={`"${goal.name}" and all of its tasks will be permanently deleted. This can't be undone.`}
          confirmLabel="Delete goal"
          onConfirm={confirmDeleteGoal}
          onClose={() => setPendingDeleteGoal(false)}
        />
      )}
    </div>
  )
}
