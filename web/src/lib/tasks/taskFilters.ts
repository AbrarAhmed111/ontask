import { workspaceToday } from '@/lib/dailyUpdates'
import { priorityRank, PRIORITIES } from '@/lib/development/tracking'
import { compareDue, daysBetween, isPastDue } from '@/lib/tasks/planning'
import { assigneeIdsOf } from '@/lib/tasks/taskForm'
import type { TaskPriority, WorkspaceTask } from '@/types/workspace'

// Narrowing and sorting the overview's task lists. It runs over the tasks
// already on the page, so it is instant and works on a cached list too.

// 'me' rather than an id, so a shared view means "mine" to whoever opens it.
export const ASSIGNED_TO_ME = 'me'
export const NONE = 'none'

export type DueFilter = 'any' | 'overdue' | 'today' | 'week' | 'none'
export type TaskSort = 'manual' | 'due' | 'priority'

export type TaskFilters = {
  search: string
  // User ids, ASSIGNED_TO_ME, or NONE for unassigned.
  assignees: string[]
  priorities: (TaskPriority | typeof NONE)[]
  labelIds: string[]
  due: DueFilter
  sort: TaskSort
}

export type TaskView = {
  id: string
  workspaceId: string
  createdBy: string
  name: string
  filters: TaskFilters
  shared: boolean
  createdAt: string
}

export const NO_FILTERS: TaskFilters = {
  search: '',
  assignees: [],
  priorities: [],
  labelIds: [],
  due: 'any',
  sort: 'manual',
}

export const DUE_FILTER_LABELS: Record<DueFilter, string> = {
  any: 'Any due date',
  overdue: 'Overdue',
  today: 'Due today',
  week: 'Next 7 days',
  none: 'No due date',
}

export const SORT_LABELS: Record<TaskSort, string> = {
  manual: 'My order',
  due: 'Due date',
  priority: 'Priority',
}

function strings(value: unknown): string[] {
  return Array.isArray(value)
    ? [...new Set(value.filter((v): v is string => typeof v === 'string'))]
    : []
}

// A stored view may come from another app version, so anything unknown in it is
// dropped rather than trusted.
export function readFilters(value: unknown): TaskFilters {
  const raw = (value && typeof value === 'object' ? value : {}) as Record<
    string,
    unknown
  >
  const priorities: string[] = [...PRIORITIES, NONE]
  return {
    search: typeof raw.search === 'string' ? raw.search.slice(0, 200) : '',
    assignees: strings(raw.assignees),
    priorities: strings(raw.priorities).filter(p =>
      priorities.includes(p),
    ) as TaskFilters['priorities'],
    labelIds: strings(raw.labelIds),
    due:
      typeof raw.due === 'string' && Object.hasOwn(DUE_FILTER_LABELS, raw.due)
        ? (raw.due as DueFilter)
        : 'any',
    sort:
      typeof raw.sort === 'string' && Object.hasOwn(SORT_LABELS, raw.sort)
        ? (raw.sort as TaskSort)
        : 'manual',
  }
}

// Whether some tasks may be hidden. Sorting alone hides nothing.
export function isFiltering(filters: TaskFilters): boolean {
  return (
    filters.search.trim() !== '' ||
    filters.assignees.length > 0 ||
    filters.priorities.length > 0 ||
    filters.labelIds.length > 0 ||
    filters.due !== 'any'
  )
}

// Dragging sets the shared order of the whole list, so it only makes sense
// while the whole list is shown in that order.
export function canReorder(filters: TaskFilters): boolean {
  return !isFiltering(filters) && filters.sort === 'manual'
}

export function sameFilters(a: TaskFilters, b: TaskFilters): boolean {
  const key = (f: TaskFilters) =>
    JSON.stringify([
      f.search.trim().toLowerCase(),
      [...f.assignees].sort(),
      [...f.priorities].sort(),
      [...f.labelIds].sort(),
      f.due,
      f.sort,
    ])
  return key(a) === key(b)
}

export type FilterContext = {
  userId: string | undefined
  timeZone: string
  now: number
  // Labels that still exist. A deleted one left in a saved view is ignored:
  // no task can carry it, so it would hide everything.
  labelIds: ReadonlySet<string>
}

function isDone(task: WorkspaceTask): boolean {
  return task.status === 'completed' || task.status === 'skipped'
}

function matchesDue(
  task: WorkspaceTask,
  due: DueFilter,
  { timeZone, now }: FilterContext,
): boolean {
  if (due === 'any') return true
  if (due === 'none') return !task.dueOn
  if (!task.dueOn) return false
  if (due === 'overdue') return !isDone(task) && isPastDue(task, timeZone, now)
  const days = daysBetween(workspaceToday(timeZone, new Date(now)), task.dueOn)
  return due === 'today' ? days === 0 : days >= 0 && days < 7
}

// Choices within one filter widen it; separate filters narrow each other.
export function matchesFilters(
  task: WorkspaceTask,
  filters: TaskFilters,
  context: FilterContext,
): boolean {
  const search = filters.search.trim().toLowerCase()
  if (
    search &&
    !`${task.name}\n${task.description ?? ''}`.toLowerCase().includes(search)
  )
    return false

  if (filters.assignees.length > 0) {
    const assigned = assigneeIdsOf(task)
    const matches = filters.assignees.some(choice =>
      choice === NONE
        ? assigned.length === 0
        : assigned.includes(
            choice === ASSIGNED_TO_ME ? (context.userId ?? '') : choice,
          ),
    )
    if (!matches) return false
  }

  if (
    filters.priorities.length > 0 &&
    !filters.priorities.includes(task.priority ?? NONE)
  )
    return false

  const labels = filters.labelIds.filter(id => context.labelIds.has(id))
  if (labels.length > 0 && !labels.some(id => task.labelIds?.includes(id)))
    return false

  return matchesDue(task, filters.due, context)
}

// The tasks to show. A task with subtasks stays when any of them match, with
// only those; when it matches by itself, it keeps them all.
export function applyFilters(
  tasks: WorkspaceTask[],
  filters: TaskFilters,
  context: FilterContext,
): WorkspaceTask[] {
  let shown = tasks
  if (isFiltering(filters)) {
    const matching = new Set(
      tasks
        .filter(task => matchesFilters(task, filters, context))
        .map(task => task.id),
    )
    const parentsOfMatches = new Set(
      tasks.flatMap(task =>
        task.parentTaskId && matching.has(task.id) ? [task.parentTaskId] : [],
      ),
    )
    shown = tasks.filter(
      task =>
        matching.has(task.id) ||
        parentsOfMatches.has(task.id) ||
        (task.parentTaskId !== null &&
          matching.has(task.parentTaskId) &&
          !parentsOfMatches.has(task.parentTaskId)),
    )
  }
  if (filters.sort === 'manual') return shown
  // Array.prototype.sort is stable, so equal tasks keep the shared order.
  const compare = (a: WorkspaceTask, b: WorkspaceTask) =>
    filters.sort === 'due'
      ? compareDue(a, b)
      : priorityRank(b.priority) - priorityRank(a.priority)
  // A task with subtasks has no plan of its own to speak of: it goes where its
  // most pressing open subtask would.
  const lead = new Map<string, WorkspaceTask>()
  for (const task of shown) {
    if (!task.parentTaskId || isDone(task)) continue
    const current = lead.get(task.parentTaskId)
    if (!current || compare(task, current) < 0)
      lead.set(task.parentTaskId, task)
  }
  return [...shown].sort((a, b) =>
    compare(lead.get(a.id) ?? a, lead.get(b.id) ?? b),
  )
}
