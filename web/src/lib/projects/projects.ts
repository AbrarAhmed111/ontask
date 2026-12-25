import { isAdminRole } from '@/lib/access'
import type { Can } from '@/lib/access'
import { daysBetween } from '@/lib/tasks/planning'
import type {
  ClientAccess,
  GoalProgress,
  Project,
  ProjectHealth,
  ProjectMember,
  ProjectPost,
  ProjectStatus,
  WorkspaceRole,
  WorkspaceTask,
} from '@/types/workspace'

// ── what is said ────────────────────────────────────────────────────────────
export const STATUS_LABELS: Record<ProjectStatus, string> = {
  planned: 'Planned',
  active: 'Active',
  on_hold: 'On hold',
  completed: 'Completed',
  archived: 'Archived',
}

export const HEALTH_LABELS: Record<ProjectHealth, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  off_track: 'Off track',
}

export const CLIENT_ACCESS: {
  key: ClientAccess
  label: string
  hint: string
}[] = [
  {
    key: 'tasks',
    label: 'See the tasks',
    hint: 'Names, status and due dates. Never notes or time worked.',
  },
  {
    key: 'team',
    label: 'See the team',
    hint: 'Who is on the project and what they do. Never an email address.',
  },
  {
    key: 'files',
    label: 'See the files',
    hint: 'Those added on the project page. Files elsewhere stay with the team.',
  },
  {
    key: 'comment',
    label: 'Comment',
    hint: 'Answer updates. Everybody on the project is told.',
  },
]

export const isOver = (project: Pick<Project, 'status'>) =>
  project.status === 'completed' || project.status === 'archived'

// ── rows ────────────────────────────────────────────────────────────────────
export type ProjectRow = {
  id: string
  workspace_id: string
  name: string
  description: string | null
  client_name: string | null
  status: ProjectStatus
  health: ProjectHealth | null
  start_on: string | null
  due_on: string | null
  is_private: boolean
  created_by: string | null
  created_at: string
  completed_at: string | null
}

export const rowToProject = (row: ProjectRow): Project => ({
  id: row.id,
  workspaceId: row.workspace_id,
  name: row.name,
  description: row.description,
  clientName: row.client_name,
  status: row.status,
  health: row.health,
  startOn: row.start_on,
  dueOn: row.due_on,
  isPrivate: row.is_private,
  createdBy: row.created_by,
  createdAt: row.created_at,
  completedAt: row.completed_at,
})

export type ProjectMemberRow = {
  project_id: string
  user_id: string
  role: string | null
  is_lead: boolean
}

export const rowToProjectMember = (row: ProjectMemberRow): ProjectMember => ({
  projectId: row.project_id,
  userId: row.user_id,
  role: row.role,
  isLead: row.is_lead,
})

export type GoalProgressRow = {
  goal_id: string
  project_id: string
  total: number
  done: number
  overdue: number
  blocked: number
  worked_seconds: number
}

export const rowToGoalProgress = (row: GoalProgressRow): GoalProgress => ({
  goalId: row.goal_id,
  projectId: row.project_id,
  total: row.total,
  done: row.done,
  overdue: row.overdue,
  blocked: row.blocked,
  workedSeconds: Number(row.worked_seconds) || 0,
})

export type ProjectPostRow = {
  id: string
  project_id: string
  kind: 'update' | 'comment'
  body: string
  health: ProjectHealth | null
  internal: boolean
  author_id: string | null
  author_name: string
  by_client: boolean
  created_at: string
}

export const rowToProjectPost = (row: ProjectPostRow): ProjectPost => ({
  id: row.id,
  projectId: row.project_id,
  kind: row.kind,
  body: row.body,
  health: row.health,
  internal: row.internal,
  authorId: row.author_id,
  authorName: row.author_name,
  byClient: row.by_client,
  createdAt: row.created_at,
})

// The projects of a workspace, with what a list of them shows.
export type ProjectList = {
  projects: Project[]
  members: ProjectMember[]
  progress: GoalProgress[]
}

// ── progress ────────────────────────────────────────────────────────────────
export type Progress = {
  total: number
  done: number
  overdue: number
  blocked: number
  workedSeconds: number
  percent: number
}

export const percentOf = (done: number, total: number) =>
  total === 0 ? 0 : Math.round((done / total) * 100)

// A project is as far as the tasks in its Goals are, whatever Goal they are in.
export function sumProgress(goals: GoalProgress[]): Progress {
  const sum = goals.reduce(
    (all, goal) => ({
      total: all.total + goal.total,
      done: all.done + goal.done,
      overdue: all.overdue + goal.overdue,
      blocked: all.blocked + goal.blocked,
      workedSeconds: all.workedSeconds + goal.workedSeconds,
    }),
    { total: 0, done: 0, overdue: 0, blocked: 0, workedSeconds: 0 },
  )
  return { ...sum, percent: percentOf(sum.done, sum.total) }
}

const days = (count: number) => `${count} ${count === 1 ? 'day' : 'days'}`

// "12 days left", "3 days over". Null when there is no date, or it no longer
// matters.
export function describeDeadline(
  project: Pick<Project, 'dueOn' | 'status'>,
  today: string,
): { text: string; late: boolean } | null {
  if (!project.dueOn || isOver(project)) return null
  const left = daysBetween(today, project.dueOn)
  if (left < 0) return { text: `${days(-left)} over`, late: true }
  if (left === 0) return { text: 'Due today', late: false }
  return { text: `${days(left)} left`, late: false }
}

// How much of the planned time has gone, to hold the progress against. Only
// between the two dates.
export function timeGone(
  project: Pick<Project, 'startOn' | 'dueOn' | 'status'>,
  today: string,
): number | null {
  if (!project.startOn || !project.dueOn || isOver(project)) return null
  const length = daysBetween(project.startOn, project.dueOn)
  const gone = daysBetween(project.startOn, today)
  if (length <= 0 || gone < 0) return null
  return Math.min(100, Math.round((gone / length) * 100))
}

// ── order ───────────────────────────────────────────────────────────────────
const STATUS_ORDER: ProjectStatus[] = [
  'active',
  'planned',
  'on_hold',
  'completed',
  'archived',
]

// What is going on first, and in that what is due soonest.
export const sortProjects = (projects: Project[]): Project[] =>
  [...projects].sort(
    (a, b) =>
      STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) ||
      (a.dueOn ?? '9999').localeCompare(b.dueOn ?? '9999') ||
      a.name.localeCompare(b.name),
  )

// ── who has how much ────────────────────────────────────────────────────────
export type Workload = {
  // Null: nobody is on these.
  userId: string | null
  open: number
  done: number
  overdue: number
}

const isDone = (status: string) =>
  status === 'completed' || status === 'skipped'

// Per person, whoever has most left first. A task two people are on counts for
// both, each with their own part; a task with subtasks is not work by itself.
export function workloadOf(
  tasks: WorkspaceTask[],
  isOverdue: (task: WorkspaceTask) => boolean,
): Workload[] {
  const parents = new Set(tasks.map(task => task.parentTaskId))
  const people = new Map<string | null, Workload>()
  for (const task of tasks) {
    if (parents.has(task.id)) continue
    const taskDone = isDone(task.status)
    // Person to whether their part is done.
    const on = new Map<string | null, boolean>()
    if (task.assignedTo) on.set(task.assignedTo, taskDone)
    for (const person of task.collaborators ?? [])
      if (person.removedAt === null)
        on.set(person.userId, taskDone || isDone(person.participationStatus))
    if (on.size === 0) on.set(null, taskDone)
    for (const [userId, done] of on) {
      const load = people.get(userId) ?? {
        userId,
        open: 0,
        done: 0,
        overdue: 0,
      }
      if (done) load.done += 1
      else {
        load.open += 1
        if (isOverdue(task)) load.overdue += 1
      }
      people.set(userId, load)
    }
  }
  return [...people.values()]
    .filter(load => load.userId !== null || load.open > 0)
    .sort(
      (a, b) =>
        Number(a.userId === null) - Number(b.userId === null) ||
        b.open - a.open ||
        b.done - a.done,
    )
}

// ── who may do what ─────────────────────────────────────────────────────────
export type ProjectRights = {
  // Change it, and who is on it.
  manage: boolean
  // Post updates and add files.
  contribute: boolean
  inviteClients: boolean
  remove: boolean
  deletePosts: boolean
}

// For members of the workspace. can_manage_project() and the policies beside it
// decide; this repeats them so that a button hides when the database would
// refuse.
export function projectRights({
  project,
  members,
  userId,
  role,
  can,
}: {
  project: Pick<Project, 'createdBy'>
  // Those on this project.
  members: ProjectMember[]
  userId: string | undefined
  role: WorkspaceRole | null
  can: Can
}): ProjectRights {
  const me = members.find(member => member.userId === userId)
  const manage = can('manage_goals') || Boolean(me?.isLead)
  return {
    manage,
    contribute: manage || Boolean(me),
    inviteClients: can('invite_members'),
    remove:
      can('manage_goals') &&
      (project.createdBy === userId || can('delete_others_work')),
    deletePosts: isAdminRole(role),
  }
}
