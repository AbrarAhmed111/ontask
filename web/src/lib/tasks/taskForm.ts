import { reminderOffsetsFor } from '@/lib/tasks/planning'
import type { TaskFormValues } from '@/types'
import type { WorkspaceTask } from '@/types/workspace'

// Between a workspace task and the form that adds or edits it. The overview's
// queue and every Goal open the same form, so what it holds, and what saving it
// changes, is decided here once.

type Plan = Required<
  Pick<
    WorkspaceTask,
    | 'priority'
    | 'dueOn'
    | 'startOn'
    | 'dueTime'
    | 'reminderOffsets'
    | 'recurrence'
    | 'labelIds'
  >
>

const NO_PLAN: Plan = {
  priority: null,
  dueOn: null,
  startOn: null,
  dueTime: null,
  reminderOffsets: [],
  recurrence: 'none',
  labelIds: [],
}

export const EMPTY_TASK_FORM: TaskFormValues = {
  name: '',
  hours: '0',
  minutes: '0',
  goal: '',
  progress: '0',
  trackGoal: false,
}

// The people a task is assigned to: its collaborators, or the single assignee
// of a task that has none.
export function assigneeIdsOf(
  task: Pick<WorkspaceTask, 'collaborators' | 'assignedTo'> | undefined,
): string[] {
  const ids = (task?.collaborators ?? [])
    .filter(collaborator => collaborator.removedAt === null)
    .map(collaborator => collaborator.userId)
  if (ids.length > 0) return ids
  return task?.assignedTo ? [task.assignedTo] : []
}

export function taskToForm(task: WorkspaceTask): TaskFormValues {
  const planned = task.plannedMinutes ?? null
  return {
    name: task.name,
    description: task.description || '',
    hours: planned !== null ? String(Math.floor(planned / 60)) : '',
    minutes: planned !== null ? String(planned % 60) : '',
    goal: task.progressLabel || '',
    progress: String(task.progressPercentage || 0),
    trackGoal: Boolean(task.progressLabel),
    ideaId: task.ideaId ?? '',
    priority: task.priority ?? '',
    dueOn: task.dueOn ?? '',
    startOn: task.startOn ?? '',
    dueTime: task.dueTime ?? '',
    reminderOffsets: task.reminderOffsets ?? [],
    recurrence: task.recurrence ?? 'none',
    labelIds: task.labelIds ?? [],
  }
}

export function plannedMinutesOf(form: TaskFormValues): number | null {
  if (!form.hours && !form.minutes) return null
  return Number(form.hours || 0) * 60 + Number(form.minutes || 0)
}

// The planning fields as they will be stored. The database applies the same
// rules, so what is shown at once is what comes back.
export function planOf(form: TaskFormValues): Plan {
  const dueOn = form.dueOn || null
  const dueTime = (dueOn && form.dueTime) || null
  const startOn = form.startOn || null
  const allowed = reminderOffsetsFor(dueTime !== null)
  return {
    priority: form.priority || null,
    dueOn,
    startOn: startOn && dueOn && startOn > dueOn ? dueOn : startOn,
    dueTime,
    reminderOffsets: dueOn
      ? allowed.filter(offset => form.reminderOffsets?.includes(offset))
      : [],
    recurrence: (dueOn && form.recurrence) || 'none',
    labelIds: form.labelIds ?? [],
  }
}

const PLAN_KEYS = Object.keys(NO_PLAN) as (keyof Plan)[]

// The planning fields that differ from `task` (from an empty plan when it is
// new). Sending only these keeps adding and renaming a task working on a
// database that does not have the columns yet.
export function changedPlan(
  form: TaskFormValues,
  task?: WorkspaceTask,
): Partial<Plan> {
  const plan = planOf(form)
  return Object.fromEntries(
    PLAN_KEYS.filter(
      key =>
        JSON.stringify(plan[key]) !==
        JSON.stringify(task?.[key] ?? NO_PLAN[key]),
    ).map(key => [key, plan[key]]),
  )
}

// What saving the edit form writes.
export function formToTaskUpdate(
  form: TaskFormValues,
  task?: WorkspaceTask,
): Partial<WorkspaceTask> {
  return {
    name: form.name.trim(),
    description: form.description?.trim() || null,
    plannedMinutes: plannedMinutesOf(form),
    progressLabel: form.trackGoal ? form.goal.trim() || undefined : undefined,
    progressPercentage: form.trackGoal
      ? Math.min(100, Math.max(0, Number(form.progress) || 0))
      : undefined,
    ideaId: form.ideaId || null,
    ...changedPlan(form, task),
  }
}
