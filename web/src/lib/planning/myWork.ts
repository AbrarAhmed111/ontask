import {
  PRIORITIES,
  PRIORITY_LABELS,
  priorityRank,
} from '@/lib/development/tracking'
import { workspaceToday } from '@/lib/dailyUpdates'
import type { BoardContext } from '@/lib/planning/board'
import { LabelRow, rowToLabel } from '@/lib/tasks/labels'
import { myPart } from '@/lib/tasks/participation'
import { compareDue, daysBetween, isPastDue } from '@/lib/tasks/planning'
import {
  TaskFilters,
  matchesFilters,
  type TaskSort,
} from '@/lib/tasks/taskFilters'
import {
  TaskCollaboratorRow,
  WorkspaceTaskRow,
  attachTaskCollaborators,
  rowToTask,
  rowToTaskCollaborator,
} from '@/lib/tasks/workspaceMappers'
import {
  PERSONAL_WORKSPACE_NAME,
  PERSONAL_WORKSPACE_SLUG,
} from '@/lib/workspaces'
import type {
  TaskPriority,
  Workspace,
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

// The open tasks one person is on, in every workspace they belong to. Today and
// My Work both show these; the database picks them (list_my_work).

export type MyTaskWorkspace = Pick<
  Workspace,
  'id' | 'name' | 'slug' | 'type' | 'accent' | 'timezone'
>
export type MyTaskPerson = Pick<
  WorkspaceMember,
  'userId' | 'fullName' | 'email' | 'avatarUrl'
>
export type MyTask = {
  task: WorkspaceTask
  workspace: MyTaskWorkspace
  goalName: string | null
  parentName: string | null
  subtasks: number
  openSubtasks: number
  // Unfinished tasks this one has to wait for.
  waitingOn: { id: string; name: string }[]
  people: MyTaskPerson[]
  labels: WorkspaceLabel[]
}

export type MyWorkRow = {
  task: WorkspaceTaskRow
  workspace_name: string
  workspace_slug: string
  workspace_type: Workspace['type']
  workspace_accent: string
  workspace_timezone: string
  goal_name: string | null
  parent_title: string | null
  subtasks: number
  open_subtasks: number
  waiting_on: { id: string; title: string }[]
  people: (TaskCollaboratorRow & {
    full_name: string | null
    email: string | null
    avatar_url: string | null
  })[]
  labels: LabelRow[]
}

export function rowToMyTask(row: MyWorkRow): MyTask {
  const [task] = attachTaskCollaborators(
    [rowToTask(row.task)],
    row.people.map(rowToTaskCollaborator),
  )
  const isPersonal = row.workspace_type === 'personal'
  return {
    task,
    workspace: {
      id: task.workspaceId,
      name: isPersonal ? PERSONAL_WORKSPACE_NAME : row.workspace_name,
      slug: isPersonal ? PERSONAL_WORKSPACE_SLUG : row.workspace_slug,
      type: row.workspace_type,
      accent: row.workspace_accent,
      timezone: row.workspace_timezone,
    },
    goalName: row.goal_name,
    parentName: row.parent_title,
    subtasks: row.subtasks,
    openSubtasks: row.open_subtasks,
    waitingOn: row.waiting_on.map(({ id, title }) => ({ id, name: title })),
    people: row.people.map(person => ({
      userId: person.user_id,
      fullName: person.full_name,
      email: person.email,
      avatarUrl: person.avatar_url,
    })),
    labels: row.labels.map(rowToLabel),
  }
}

const isOver = (status: WorkspaceTask['status']) =>
  status === 'completed' || status === 'skipped'

// Whether it is still on this person's list, by the rule list_my_work uses. It
// lets a task they finish leave at once, and come back if that is refused.
export function isMyOpenTask(
  { task, workspace }: Pick<MyTask, 'task' | 'workspace'>,
  userId: string | undefined,
): boolean {
  if (isOver(task.status)) return false
  const own = myPart(task, userId)
  if (own) return !isOver(own.participationStatus)
  return (
    workspace.type === 'personal' &&
    !task.collaborators?.some(person => person.removedAt === null)
  )
}

// What the board's rules (start, finish) need to know about it.
export function contextOfMyTask(
  item: MyTask,
  userId: string | undefined,
  nameOf: (person: MyTaskPerson | undefined) => string,
): BoardContext {
  return {
    userId,
    isPersonal: item.workspace.type === 'personal',
    waitingOn: item.waitingOn.map(({ name }) => name),
    subtasks: item.subtasks,
    openSubtasks: item.openSubtasks,
    nameOf: id => nameOf(item.people.find(person => person.userId === id)),
  }
}

// ── groups ──────────────────────────────────────────────────────────────────
export type DueState = 'overdue' | 'today' | 'week' | 'later' | 'none'

// A deadline belongs to its workspace, so each task is judged by that
// workspace's clock and not by the reader's.
export function dueState(
  { task, workspace }: Pick<MyTask, 'task' | 'workspace'>,
  now: number,
): DueState {
  if (!task.dueOn) return 'none'
  if (isPastDue(task, workspace.timezone, now)) return 'overdue'
  const days = daysBetween(
    workspaceToday(workspace.timezone, new Date(now)),
    task.dueOn,
  )
  return days === 0 ? 'today' : days < 7 ? 'week' : 'later'
}

export type MyWorkGrouping = 'due' | 'workspace' | 'priority'
export type MyWorkGroup = {
  key: string
  label: string
  // Shown only for a group of one workspace's tasks.
  workspace?: MyTaskWorkspace
  items: MyTask[]
}

const DUE_GROUPS: { key: DueState; label: string }[] = [
  { key: 'overdue', label: 'Overdue' },
  { key: 'today', label: 'Due today' },
  { key: 'week', label: 'Next 7 days' },
  { key: 'later', label: 'Later' },
  { key: 'none', label: 'No due date' },
]

const byDue = (a: MyTask, b: MyTask) => compareDue(a.task, b.task)
const byPriority = (a: MyTask, b: MyTask) =>
  priorityRank(b.task.priority) - priorityRank(a.task.priority)

// The most pressing first: by due date, then by priority, or the other way
// round.
export function sortMyWork(items: MyTask[], sort: TaskSort = 'due'): MyTask[] {
  return [...items].sort((a, b) =>
    sort === 'priority'
      ? byPriority(a, b) || byDue(a, b)
      : byDue(a, b) || byPriority(a, b),
  )
}

// Groups with nothing in them are left out.
export function groupMyWork(
  items: MyTask[],
  by: MyWorkGrouping,
  now: number,
): MyWorkGroup[] {
  const sorted = sortMyWork(items)
  let groups: MyWorkGroup[]
  if (by === 'due') {
    groups = DUE_GROUPS.map(({ key, label }) => ({
      key,
      label,
      items: sorted.filter(item => dueState(item, now) === key),
    }))
  } else if (by === 'priority') {
    const ranks: (TaskPriority | null)[] = [...PRIORITIES].reverse()
    groups = [...ranks, null].map(priority => ({
      key: priority ?? 'none',
      label: priority ? PRIORITY_LABELS[priority] : 'No priority',
      items: sorted.filter(item => (item.task.priority ?? null) === priority),
    }))
  } else {
    const workspaces = new Map(
      sorted.map(({ workspace }) => [workspace.id, workspace]),
    )
    groups = [...workspaces.values()]
      .sort(
        (a, b) =>
          Number(b.type === 'personal') - Number(a.type === 'personal') ||
          a.name.localeCompare(b.name),
      )
      .map(workspace => ({
        key: workspace.id,
        label: workspace.name,
        workspace,
        items: sorted.filter(item => item.workspace.id === workspace.id),
      }))
  }
  return groups.filter(group => group.items.length > 0)
}

// ── filters ─────────────────────────────────────────────────────────────────
export function filterMyWork(
  items: MyTask[],
  filters: TaskFilters,
  userId: string | undefined,
  now: number,
): MyTask[] {
  const labelIds = new Set(labelsOfMyWork(items).map(label => label.id))
  return items.filter(({ task, workspace }) =>
    matchesFilters(task, filters, {
      userId,
      timeZone: workspace.timezone,
      now,
      labelIds,
    }),
  )
}

// The labels to filter by. Each workspace has its own, so two of the same name
// say which workspace they are from.
export function labelsOfMyWork(items: MyTask[]): WorkspaceLabel[] {
  const found = new Map<string, { label: WorkspaceLabel; from: string }>()
  for (const { labels, workspace } of items)
    for (const label of labels)
      found.set(label.id, { label, from: workspace.name })
  const all = [...found.values()]
  const uses = new Map<string, number>()
  for (const { label } of all) {
    const name = label.name.toLowerCase()
    uses.set(name, (uses.get(name) ?? 0) + 1)
  }
  return all
    .map(({ label, from }) =>
      uses.get(label.name.toLowerCase())! > 1
        ? { ...label, name: `${label.name} (${from})` }
        : label,
    )
    .sort((a, b) => a.name.localeCompare(b.name))
}

// ── Today ───────────────────────────────────────────────────────────────────
export type TodayLists = {
  overdue: MyTask[]
  today: MyTask[]
  // Work with no day of its own yet: nothing makes it happen unless it is
  // picked. The most pressing first.
  unplanned: MyTask[]
}

// `planned` holds the tasks with time set aside for them from today on.
export function todayLists(
  items: MyTask[],
  now: number,
  planned: ReadonlySet<string> = new Set(),
): TodayLists {
  const lists: TodayLists = { overdue: [], today: [], unplanned: [] }
  for (const item of sortMyWork(items)) {
    const state = dueState(item, now)
    if (state === 'overdue') lists.overdue.push(item)
    else if (state === 'today') lists.today.push(item)
    else if (!planned.has(item.task.id)) lists.unplanned.push(item)
  }
  return lists
}
