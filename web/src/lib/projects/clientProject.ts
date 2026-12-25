import type {
  ClientAccess,
  GoalStatus,
  ProjectHealth,
  ProjectStatus,
  WorkspaceTaskStatus,
} from '@/types/workspace'

// What a client gets of a project: the answers of list_my_client_projects() and
// get_client_project(). The database leaves out what they may not see; `null`
// for tasks, team and files says so.

export type ClientProjectSummaryRow = {
  id: string
  name: string
  client_name: string | null
  status: ProjectStatus
  health: ProjectHealth | null
  due_on: string | null
  workspace_name: string
  accent: string
  total: number
  done: number
}

export const rowToClientProjectSummary = (row: ClientProjectSummaryRow) => ({
  id: row.id,
  name: row.name,
  status: row.status,
  health: row.health,
  dueOn: row.due_on,
  workspaceName: row.workspace_name,
  accent: row.accent,
  total: row.total,
  done: row.done,
})
export type ClientProjectSummary = ReturnType<typeof rowToClientProjectSummary>

export type ClientProjectPayload = {
  id: string
  name: string
  description: string | null
  client_name: string | null
  status: ProjectStatus
  health: ProjectHealth | null
  start_on: string | null
  due_on: string | null
  completed_at: string | null
  workspace_name: string
  accent: string
  access: ClientAccess[]
  goals: {
    id: string
    name: string
    status: GoalStatus
    target_date: string | null
    total: number
    done: number
  }[]
  tasks:
    | {
        id: string
        goal_id: string
        parent_task_id: string | null
        title: string
        status: WorkspaceTaskStatus
        due_on: string | null
        assignee: string | null
      }[]
    | null
  team:
    | {
        name: string
        avatar_url: string | null
        role: string | null
        is_lead: boolean
      }[]
    | null
  files:
    | {
        id: string
        file_name: string
        file_type: string
        file_size: number
        storage_path: string | null
        // Absent until the Google migration is applied.
        external_url?: string | null
        created_at: string
      }[]
    | null
}

export const readClientProject = (data: ClientProjectPayload) => ({
  id: data.id,
  name: data.name,
  description: data.description,
  status: data.status,
  health: data.health,
  startOn: data.start_on,
  dueOn: data.due_on,
  completedAt: data.completed_at,
  workspaceName: data.workspace_name,
  accent: data.accent,
  access: data.access,
  total: data.goals.reduce((sum, goal) => sum + goal.total, 0),
  done: data.goals.reduce((sum, goal) => sum + goal.done, 0),
  goals: data.goals.map(goal => ({
    id: goal.id,
    name: goal.name,
    status: goal.status,
    targetDate: goal.target_date,
    total: goal.total,
    done: goal.done,
    tasks: orderTasks(
      (data.tasks ?? []).filter(task => task.goal_id === goal.id),
    ).map(({ task, under }) => ({
      id: task.id,
      title: task.title,
      state: CLIENT_STATES[task.status],
      dueOn: task.due_on,
      assignee: task.assignee,
      under,
    })),
  })),
  seesTasks: data.tasks !== null,
  team:
    data.team?.map(person => ({
      name: person.name,
      avatarUrl: person.avatar_url,
      role: person.role,
      isLead: person.is_lead,
    })) ?? null,
  files:
    data.files?.map(file => ({
      id: file.id,
      fileName: file.file_name,
      fileType: file.file_type,
      fileSize: file.file_size,
      storagePath: file.storage_path ?? '',
      externalUrl: file.external_url ?? null,
      createdAt: file.created_at,
    })) ?? null,
})
export type ClientProject = ReturnType<typeof readClientProject>

// A client is told where a task is, not how it is worked on: a pause is still
// in progress. That one is blocked they may know, since it may wait for them.
export type ClientTaskState = 'To do' | 'In progress' | 'Blocked' | 'Done'
const CLIENT_STATES: Record<WorkspaceTaskStatus, ClientTaskState> = {
  queued: 'To do',
  working: 'In progress',
  paused: 'In progress',
  blocked: 'Blocked',
  completed: 'Done',
  skipped: 'Done',
}

type PayloadTask = NonNullable<ClientProjectPayload['tasks']>[number]

// Subtasks right after the task they belong to.
function orderTasks(tasks: PayloadTask[]) {
  const ids = new Set(tasks.map(task => task.id))
  const isUnder = (task: PayloadTask) =>
    task.parent_task_id !== null && ids.has(task.parent_task_id)
  return tasks
    .filter(task => !isUnder(task))
    .flatMap(task => [
      { task, under: false },
      ...tasks
        .filter(child => child.parent_task_id === task.id)
        .map(child => ({ task: child, under: true })),
    ])
}
