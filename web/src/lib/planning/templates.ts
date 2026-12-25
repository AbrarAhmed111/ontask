import { shiftDay } from '@/lib/dailyUpdates'
import { PRIORITIES } from '@/lib/development/tracking'
import type { GoalFormValues } from '@/hooks/useWorkspaceGoals'
import type { TaskFormValues } from '@/types'

// A task, or a Goal with its tasks, kept to be made again. A template never
// holds people, exact dates or progress; a due date is a number of days after
// the day it is used. The database writes what is in one (save_as_template) and
// makes a Goal from one; a task template only fills in the form.

export type TemplateKind = 'task' | 'goal'

type TaskContent = {
  description: string | null
  plannedSeconds: number | null
  priority: TaskFormValues['priority']
  labelIds: string[]
  reminderOffsets: number[]
  dueInDays: number | null
  dueTime: string | null
}

export type TaskTemplate = {
  id: string
  createdBy: string | null
  name: string
} & (
  | { kind: 'task'; task: TaskContent }
  | {
      kind: 'goal'
      description: string | null
      targetInDays: number | null
      // Subtasks included.
      taskCount: number
    }
)

export type TaskTemplateRow = {
  id: string
  created_by: string | null
  kind: TemplateKind
  name: string
  content: Record<string, unknown>
}

const text = (value: unknown) => (typeof value === 'string' ? value : null)
const number = (value: unknown) => (typeof value === 'number' ? value : null)
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : [])

export function rowToTemplate(row: TaskTemplateRow): TaskTemplate {
  const { content } = row
  const base = { id: row.id, createdBy: row.created_by, name: row.name }
  if (row.kind === 'goal')
    return {
      ...base,
      kind: 'goal',
      description: text(content.description),
      targetInDays: number(content.target_in_days),
      taskCount: list(content.tasks).reduce<number>(
        (total, task) =>
          total + 1 + list((task as Record<string, unknown>).subtasks).length,
        0,
      ),
    }
  return {
    ...base,
    kind: 'task',
    task: {
      description: text(content.description),
      plannedSeconds: number(content.planned_seconds),
      priority: PRIORITIES.find(p => p === content.priority) ?? '',
      labelIds: list(content.label_ids).filter(id => typeof id === 'string'),
      reminderOffsets: list(content.reminder_offsets).filter(
        offset => typeof offset === 'number',
      ),
      dueInDays: number(content.due_in_days),
      // "17:00:00" in the database, "17:00" in the form.
      dueTime: text(content.due_time)?.slice(0, 5) ?? null,
    },
  }
}

const dayAfter = (today: string, days: number | null) =>
  days === null ? '' : shiftDay(today, days)

// The form filled in from a task template. A name already typed stays; so does
// everything a template does not hold, such as the people.
export function taskFormFrom(
  template: Extract<TaskTemplate, { kind: 'task' }>,
  form: TaskFormValues,
  today: string,
  // Labels deleted since are left out. Undefined while they are not known.
  labelIds?: ReadonlySet<string>,
): TaskFormValues {
  const { task } = template
  const minutes =
    task.plannedSeconds === null ? null : Math.round(task.plannedSeconds / 60)
  return {
    ...form,
    name: form.name.trim() ? form.name : template.name,
    description: task.description ?? '',
    hours: minutes === null ? '' : String(Math.floor(minutes / 60)),
    minutes: minutes === null ? '' : String(minutes % 60),
    priority: task.priority,
    labelIds: task.labelIds.filter(id => labelIds?.has(id) ?? true),
    dueOn: dayAfter(today, task.dueInDays),
    dueTime: task.dueTime ?? '',
    reminderOffsets: task.reminderOffsets,
    recurrence: 'none',
  }
}

export const goalFormFrom = (
  template: Extract<TaskTemplate, { kind: 'goal' }>,
  form: GoalFormValues,
  today: string,
): GoalFormValues => ({
  ...form,
  name: form.name.trim() ? form.name : template.name,
  description: template.description ?? '',
  targetDate: dayAfter(today, template.targetInDays),
})

// What the form says that the Goal made from the template does not have yet.
export function goalChanges(
  template: Extract<TaskTemplate, { kind: 'goal' }>,
  form: GoalFormValues,
  today: string,
): {
  description?: string | null
  targetDate?: string | null
  ideaId?: string
  projectId?: string
} {
  const made = goalFormFrom(template, form, today)
  const description = form.description.trim()
  return {
    ...(description !== made.description.trim() && {
      description: description || null,
    }),
    ...(form.targetDate !== made.targetDate && {
      targetDate: form.targetDate || null,
    }),
    ...(form.ideaId && { ideaId: form.ideaId }),
    ...(form.projectId && { projectId: form.projectId }),
  }
}

export const taskCountText = (count: number) =>
  count === 0 ? 'No tasks' : count === 1 ? '1 task' : `${count} tasks`
