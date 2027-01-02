'use client'

import { FormEvent, ReactNode, useRef, useState } from 'react'
import { TaskEditConflictBanner } from '@/components/tasks/TaskEditConflictBanner'
import { TaskPresenceLine } from '@/components/tasks/TaskPresenceLine'
import { Modal } from '@/components/ui/Modal'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { WorkspaceTaskForm } from '@/components/workspaces/WorkspaceTaskForm'
import type { MayAssign } from '@/lib/access'
import type { AuthUser } from '@/hooks/useAuth'
import { useTaskEditSession } from '@/hooks/useTaskEditSession'
import type { useWorkspaceTaskActions } from '@/hooks/useWorkspaceTaskActions'
import {
  EMPTY_TASK_FORM,
  assigneeIdsOf,
  formToTaskUpdate,
  taskToForm,
} from '@/lib/tasks/taskForm'
import { showSuccessToast } from '@/lib/toast'
import type { TaskFormValues } from '@/types'
import type { Goal, WorkspaceMember, WorkspaceTask } from '@/types/workspace'

type TaskActions = Pick<
  ReturnType<typeof useWorkspaceTaskActions>,
  'addTask' | 'updateTask' | 'reassignTask'
>

const FORM_ID = 'task-editor'

// The "add a task" and "edit this task" dialogs of the planning pages, where
// one list holds the tasks of every Goal. Render `dialog` once; `openAdd` and
// `openEdit` show it.
export function useTaskEditor({
  tasks,
  actions,
  user,
  members,
  isPersonal,
  mayAssign,
  goals,
}: {
  tasks: WorkspaceTask[]
  actions: TaskActions
  user: AuthUser | null
  members: WorkspaceMember[]
  isPersonal: boolean
  // For tasks of another workspace than the open one (see WorkspaceTaskForm).
  mayAssign?: MayAssign
  // The Goals a new task can go in.
  goals: Pick<Goal, 'id' | 'name' | 'ideaId'>[]
}): {
  openAdd: (
    prefill?: Partial<TaskFormValues>,
    // Told the id of the new task once it is saved.
    onSaved?: (taskId: string) => void,
  ) => void
  openEdit: (task: WorkspaceTask) => void
  dialog: ReactNode
} {
  const [mode, setMode] = useState<'add' | 'edit' | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [form, setForm] = useState<TaskFormValues>(EMPTY_TASK_FORM)
  const [assignees, setAssignees] = useState<string[]>([])
  const [goalId, setGoalId] = useState('')
  const session = useTaskEditSession({
    open: mode === 'edit',
    taskId: editingId,
    tasks,
    form,
    assignees,
    user,
  })

  const close = () => {
    setMode(null)
    setEditingId(null)
  }
  const whenSaved = useRef<((taskId: string) => void) | undefined>(undefined)
  const openAdd = (
    prefill: Partial<TaskFormValues> = {},
    onSaved?: (taskId: string) => void,
  ) => {
    whenSaved.current = onSaved
    setForm({ ...EMPTY_TASK_FORM, ...prefill })
    setAssignees([])
    setGoalId('')
    setMode('add')
  }
  const openEdit = (task: WorkspaceTask) => {
    const values = taskToForm(task)
    const people = assigneeIdsOf(task)
    setEditingId(task.id)
    setForm(values)
    setAssignees(people)
    session.begin(task, values, people)
    setMode('edit')
  }

  const add = (event: FormEvent) => {
    const goal = goals.find(g => g.id === goalId)
    if (
      actions.addTask(
        event,
        form,
        null,
        assignees,
        goal?.id ?? null,
        goal?.ideaId ?? null,
        whenSaved.current,
      )
    ) {
      close()
      showSuccessToast('Task added.')
    }
  }
  const save = (event: FormEvent) => {
    event.preventDefault()
    if (!editingId || !form.name.trim()) return
    const task = tasks.find(t => t.id === editingId)
    actions.updateTask(editingId, formToTaskUpdate(form, task))
    if (assignees.join('|') !== assigneeIdsOf(task).join('|'))
      actions.reassignTask(editingId, assignees)
    close()
    showSuccessToast('Task updated.')
  }

  const shared = {
    id: FORM_ID,
    values: form,
    setValues: setForm,
    isPersonal,
    members,
    assignedTo: assignees,
    setAssignedTo: setAssignees,
    mayAssign,
    onCancel: close,
  }
  const dialog =
    mode === 'add' ? (
      <Modal
        title="Add a task"
        onClose={close}
        fill
        phoneSubmit={{ label: 'Add', formId: FORM_ID }}
      >
        <WorkspaceTaskForm
          {...shared}
          submitLabel="Add task"
          onSubmit={add}
          goalField={
            goals.length > 0 && (
              <div className="text-xs font-semibold text-muted">
                Goal{' '}
                <span className="font-normal text-muted/80">(optional)</span>
                <SelectMenu
                  label="Goal"
                  value={goalId}
                  options={[
                    { value: '', label: 'No Goal' },
                    ...goals.map(goal => ({
                      value: goal.id,
                      label: goal.name,
                    })),
                  ]}
                  onChange={setGoalId}
                  className="mt-2"
                />
              </div>
            )
          }
        />
      </Modal>
    ) : mode === 'edit' ? (
      <Modal
        title="Edit task"
        onClose={close}
        fill
        phoneSubmit={{ label: 'Save', formId: FORM_ID }}
      >
        {session.remoteChanged && (
          <TaskEditConflictBanner
            onLoadTheirVersion={() => session.task && openEdit(session.task)}
            onKeepMine={session.keepMine}
          />
        )}
        <TaskPresenceLine viewers={session.presence.viewers} />
        <WorkspaceTaskForm
          {...shared}
          taskId={editingId ?? undefined}
          submitLabel="Save changes"
          onSubmit={save}
        />
      </Modal>
    ) : null

  return { openAdd, openEdit, dialog }
}
