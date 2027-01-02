'use client'

import { FormEvent, useEffect, useState } from 'react'
import { CirclePlus, LayoutDashboard } from 'lucide-react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { DailyTodo } from '@/components/daily-todo/DailyTodo'
import { useTaskEditor } from '@/components/planning/useTaskEditor'
import { OverviewTop } from '@/components/workspaces/OverviewTop'
import { PhoneHome } from '@/components/workspaces/PhoneHome'
import { WorkspaceTasksSection } from '@/components/workspaces/WorkspaceTasksSection'
import { TaskBlockerActionsContext } from '@/components/blockers/TaskBlockerActionsContext'
import { WorkspaceGoalsSection } from '@/components/workspaces/WorkspaceGoalsSection'
import { WorkspaceDevelopmentSection } from '@/components/development/WorkspaceDevelopmentSection'
import { DevelopmentDataProvider } from '@/components/development/DevelopmentDataContext'
import { WorkspaceResourcesSection } from '@/components/workspaces/WorkspaceResourcesSection'
import { WorkspaceSummarySection } from '@/components/workspaces/WorkspaceSummarySection'
import { UpcomingEventCard } from '@/components/events/UpcomingEventCard'
import { WorkspaceTaskForm } from '@/components/workspaces/WorkspaceTaskForm'
import { CompletionModal } from '@/components/tasks/CompletionModal'
import { NewGoalModal } from '@/components/goals/NewGoalModal'
import { ResourcesModal } from '@/components/resources/ResourcesModal'
import { Button } from '@/components/ui/Button'
import { PageHeader } from '@/components/ui/PageHeader'
import { Modal } from '@/components/ui/Modal'
import { TourLayer } from '@/components/tour/TourLayer'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { TaskFilterBar } from '@/components/workspaces/TaskFilterBar'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useCompletionAlert } from '@/hooks/useCompletionAlert'
import { useSettings } from '@/hooks/useSettings'
import { useWorkspaceTour } from '@/hooks/useWorkspaceTour'
import { useWorkspaceTasks } from '@/hooks/useWorkspaceTasks'
import { useWorkspaceGoals } from '@/hooks/useWorkspaceGoals'
import { useWorkspaceIdeas } from '@/hooks/useWorkspaceIdeas'
import { useWorkspaceResources } from '@/hooks/useWorkspaceResources'
import { useWorkspaceSummary } from '@/hooks/useWorkspaceSummary'
import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import { describeUploadOutcome } from '@/lib/resourceUploads'
import { WorkspaceTask } from '@/types/workspace'
import { TaskFormValues } from '@/types'
import { NO_FILTERS } from '@/lib/tasks/taskFilters'
import { fullListIndexes } from '@/lib/tasks/reorder'
import {
  EMPTY_TASK_FORM,
  assigneeIdsOf,
  formToTaskUpdate,
  taskToForm,
} from '@/lib/tasks/taskForm'
import { useTaskEditSession } from '@/hooks/useTaskEditSession'
import { TaskPresenceLine } from '@/components/tasks/TaskPresenceLine'
import { TaskEditConflictBanner } from '@/components/tasks/TaskEditConflictBanner'

export function WorkspaceOverviewClient() {
  const { workspaceId, user, workspace, members, can, isPersonal, ready } =
    useWorkspaceDetail()
  const isPhone = useIsPhone()
  // The completion-sound preference is per person and device (localStorage),
  // not per workspace, so the same setting governs a guest's tasks, a
  // personal workspace and every shared one. Read once here and handed down.
  const { settings } = useSettings()
  const completionAlert = useCompletionAlert<WorkspaceTask>(
    settings.soundEnabled,
  )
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
    reassignTask,
    reorderTasks,
    blockerActions,
    getLiveSeconds,
  } = useWorkspaceTasks(
    workspaceId,
    user,
    members,
    completionAlert.notify,
    isPersonal,
  )

  // Off hides the whole Daily Report section -- no empty card, no "no reports
  // yet" placeholder -- and stops it fetching anything. Nothing is deleted:
  // switching it back on shows the reports that were already stored.
  const dailyReportsEnabled = workspace?.dailyReportsEnabled ?? false
  const {
    goals,
    ready: goalsReady,
    error: goalsError,
    createGoal,
    updateGoal,
    setGoalStatus,
    deleteGoal,
  } = useWorkspaceGoals(workspaceId, user)
  const { ideas } = useWorkspaceIdeas(workspaceId, user)
  const linkableIdeas = ideas.filter(idea => idea.status !== 'archived')
  const {
    resources,
    ready: resourcesReady,
    error: resourcesError,
    uploads: resourceUploads,
    uploadMany: uploadResources,
    addFromDrive,
    dismissUploads: dismissResourceUploads,
    remove: removeResource,
    getSignedUrl,
  } = useWorkspaceResources(workspaceId, user)
  const {
    summary,
    ready: summaryReady,
    error: summaryError,
    generating: summaryGenerating,
    regenerate: regenerateSummary,
    nextReportLabel,
  } = useWorkspaceSummary(
    workspaceId,
    user,
    workspace?.timezone ?? '',
    workspace?.reportTime ?? '12:00:00',
    dailyReportsEnabled,
  )

  // The tour's steps point at things these sections render, so it waits until
  // every one of them has its data (each shows a placeholder until then).
  useWorkspaceTour({
    contentReady: ready && tasksReady && goalsReady && resourcesReady,
  })

  const [taskModal, setTaskModal] = useState<'add' | 'edit' | null>(null)
  const [taskForm, setTaskForm] = useState<TaskFormValues>(EMPTY_TASK_FORM)
  const [taskAssignees, setTaskAssignees] = useState<string[]>([])
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null)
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
  const [goalModalOpen, setGoalModalOpen] = useState(false)
  const [resourcesModalOpen, setResourcesModalOpen] = useState(false)
  const planning = useTaskPlanning()

  // A notification that points at a task has to be able to show it.
  const taskFocus = useAnyTaskFocus()
  const setFilters = planning?.setFilters
  useEffect(() => {
    if (taskFocus) setFilters?.(NO_FILTERS)
  }, [taskFocus, setFilters])

  useEffect(() => {
    if (tasksError) showErrorToast(tasksError)
  }, [tasksError])
  useEffect(() => {
    if (goalsError) showErrorToast(goalsError)
  }, [goalsError])
  useEffect(() => {
    if (resourcesError) showErrorToast(resourcesError)
  }, [resourcesError])

  const isDone = (task: WorkspaceTask) =>
    task.status === 'completed' || task.status === 'skipped'
  // Ordinary tasks are permanently flat now (hierarchy only exists inside
  // Goals — see supabase/migrations/0021_workspace_goals.sql), so the queue
  // and completed lists are a plain status split with no parent grouping.
  const visibleTasks = tasks.filter(task => task.completedClearedAt == null)
  const matchingTasks = planning ? planning.apply(visibleTasks) : visibleTasks
  const queueTasks = matchingTasks.filter(task => !isDone(task))
  const completedTasks = matchingTasks.filter(isDone)
  const hiddenByFilters =
    visibleTasks.filter(task => !isDone(task)).length - queueTasks.length
  // The queue leaves out finished tasks, so its positions are not the list's.
  const handleReorder = (from: number, to: number) => {
    const indexes = fullListIndexes(tasks, queueTasks, from, to)
    if (indexes) reorderTasks(...indexes)
  }
  const handleRegenerateSummary = async () => {
    const result = await regenerateSummary()
    if (result.success) {
      showSuccessToast('Daily Report regenerated.')
    } else {
      showErrorToast(result.error || 'Failed to regenerate the report.')
    }
  }

  const closeTaskModal = () => {
    setTaskModal(null)
    setEditingTaskId(null)
  }
  const openAddTask = () => {
    setTaskForm(EMPTY_TASK_FORM)
    setTaskAssignees([])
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

  // A task made from a todo, on its own or in a Goal.
  const todoTask = useTaskEditor({
    tasks,
    actions: { addTask, updateTask, reassignTask },
    user,
    members,
    isPersonal,
    goals: goals.filter(goal => goal.status === 'active'),
  })

  const handleAddTask = (event: FormEvent) => {
    if (addTask(event, taskForm, null, taskAssignees)) {
      closeTaskModal()
      showSuccessToast('Task added.')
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
  }

  const handleUploadResources = async (files: File[]) => {
    const outcome = describeUploadOutcome(await uploadResources(files))
    if (!outcome) return
    if (outcome.tone === 'success') showSuccessToast(outcome.message)
    else showErrorToast(outcome.message)
  }
  const handleDeleteResource = async (id: string) => {
    // Report what the server actually did, not what we hoped for.
    const result = await removeResource(id)
    if (result.ok) showSuccessToast('Resource removed.')
    else showErrorToast(result.message)
  }

  // A search result for a file, and the first steps, open their window by link.
  const params = useSearchParams()
  const router = useRouter()
  const pathname = usePathname()
  const wantsFiles = params.has('files')
  const wantsGoal = params.has('new-goal')
  useEffect(() => {
    if (!wantsFiles && !wantsGoal) return
    if (wantsFiles) setResourcesModalOpen(true)
    if (wantsGoal && can('manage_goals')) setGoalModalOpen(true)
    router.replace(pathname, { scroll: false })
  }, [wantsFiles, wantsGoal, can, router, pathname])

  return (
    <DevelopmentDataProvider>
      <PageHeader
        icon={LayoutDashboard}
        title={isPhone && !isPersonal ? 'Home' : 'Overview'}
      >
        {!isPhone && (
          <Button title="Add a task (C)" onClick={openAddTask}>
            <CirclePlus size={14} /> Add task
          </Button>
        )}
      </PageHeader>
      <div className="space-y-8 max-sm:space-y-7">
        {isPersonal && (
          <DailyTodo
            onCreateTask={(name, onSaved) =>
              todoTask.openAdd({ name }, onSaved)
            }
          />
        )}

        {/* The next event and its countdown; renders nothing when Settings
          has it off (or, in the Personal Workspace, when nothing is coming). */}
        <UpcomingEventCard key={`event-${workspaceId}`} />

        {isPhone ? <PhoneHome goals={goals} /> : <OverviewTop goals={goals} />}

        {!isPhone && (
          <TaskBlockerActionsContext.Provider value={blockerActions}>
            <WorkspaceTasksSection
              ready={ready && tasksReady}
              error={tasksError}
              isPersonal={isPersonal}
              tasks={tasks}
              members={members}
              user={user}
              queueTasks={queueTasks}
              completedTasks={completedTasks}
              getLiveSeconds={getLiveSeconds}
              onAddTask={openAddTask}
              onStart={startTask}
              onPause={pauseTask}
              onEmergencyStop={emergencyStopTask}
              onFinish={handleFinishTask}
              onReopen={handleReopenTask}
              onEdit={openEditTask}
              onUpdate={updateTask}
              onDelete={handleDeleteTask}
              // Clearing covers every finished task, so not while some are hidden,
              // and not for somebody who may only change their own. The same goes
              // for the order of the list.
              onClearCompleted={
                planning?.filtering || !can('edit_others_tasks')
                  ? undefined
                  : () => clearCompletedTasks(null)
              }
              onReassign={reassignTask}
              onReorder={
                can('edit_others_tasks') && (!planning || planning.reorderable)
                  ? handleReorder
                  : undefined
              }
              hiddenByFilters={hiddenByFilters}
              filterBar={
                (tasks.length > 0 || goals.length > 0) && (
                  <TaskFilterBar
                    members={members}
                    isPersonal={isPersonal}
                    canManageViews={can('manage_library')}
                  />
                )
              }
            />
          </TaskBlockerActionsContext.Provider>
        )}

        <WorkspaceGoalsSection
          ready={ready && goalsReady}
          error={goalsError}
          goals={goals}
          workspaceId={workspaceId}
          isPersonal={isPersonal}
          soundEnabled={settings.soundEnabled}
          user={user}
          members={members}
          updateGoal={updateGoal}
          setGoalStatus={setGoalStatus}
          deleteGoal={deleteGoal}
          onAddGoal={() => setGoalModalOpen(true)}
          ideas={linkableIdeas}
        />

        {/* Only renders while the workspace has the Development module on (or
          while the Development tour shows its sample board). */}
        <WorkspaceDevelopmentSection
          key={`development-${workspaceId}`}
          goals={goals}
        />

        <WorkspaceResourcesSection
          ready={ready && resourcesReady}
          error={resourcesError}
          isPersonal={isPersonal}
          resources={resources}
          onOpen={() => setResourcesModalOpen(true)}
          onAddResource={() => setResourcesModalOpen(true)}
        />

        <WorkspaceSummarySection
          enabled={dailyReportsEnabled}
          ready={ready && summaryReady}
          error={summaryError}
          summary={summary}
          members={members}
          isPersonal={isPersonal}
          nextReportLabel={nextReportLabel}
          reportTimeLabel={formatTimeOfDay(workspace?.reportTime ?? '12:00:00')}
          generating={summaryGenerating}
          onRegenerate={handleRegenerateSummary}
        />

        {todoTask.dialog}
        {taskModal === 'add' && (
          <Modal title="Add a task" onClose={closeTaskModal} fill>
            <WorkspaceTaskForm
              values={taskForm}
              setValues={setTaskForm}
              isPersonal={isPersonal}
              members={members}
              assignedTo={taskAssignees}
              setAssignedTo={setTaskAssignees}
              submitLabel="Add task"
              onSubmit={handleAddTask}
              onCancel={closeTaskModal}
              ideas={linkableIdeas}
            />
          </Modal>
        )}
        {taskModal === 'edit' && (
          <Modal title="Edit task" onClose={closeTaskModal} fill>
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
              ideas={linkableIdeas}
            />
          </Modal>
        )}
        {goalModalOpen && (
          <NewGoalModal
            createGoal={createGoal}
            updateGoal={updateGoal}
            ideas={linkableIdeas}
            onClose={() => setGoalModalOpen(false)}
          />
        )}
        {completionAlert.task && (
          <CompletionModal
            taskName={completionAlert.task.name}
            onStop={completionAlert.dismiss}
          />
        )}
        {resourcesModalOpen && (
          <ResourcesModal
            resources={resources}
            members={members}
            userId={user?.id}
            canDeleteAny={can('delete_others_work')}
            loading={!(ready && resourcesReady)}
            uploads={resourceUploads}
            onUpload={handleUploadResources}
            onAddFromDrive={addFromDrive}
            onDismissUploads={dismissResourceUploads}
            onDelete={handleDeleteResource}
            getSignedUrl={getSignedUrl}
            onClose={() => setResourcesModalOpen(false)}
          />
        )}
        <TourLayer />
      </div>
    </DevelopmentDataProvider>
  )
}
