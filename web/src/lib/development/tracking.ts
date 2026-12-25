import type {
  DevelopmentTrackingStatus,
  DevelopmentWorkType,
  GithubAccount,
  GithubConnection,
  GithubConnectionStatus,
  GithubRepository,
  PullRequestState,
  TaskDevelopment,
  TaskPriority,
  WorkspaceTask,
} from '@/types/workspace'

export type TaskDevelopmentRow = {
  task_id: string
  workspace_id: string
  // Absent until migration 20260928120000 is applied.
  task_number?: number | null
  branch_name: string
  // Absent until migration 20260926150000 is applied.
  work_type?: DevelopmentWorkType
  repository_id?: number | string | null
  repository_full_name: string | null
  repository_url?: string | null
  branch_detected_at: string | null
  // Absent until migration 20260926190000 is applied.
  branch_deleted_at?: string | null
  // Absent until migration 20260926200000 is applied.
  branch_released_at?: string | null
  // Absent until migration 20260927120000 is applied.
  completed_cleared_at?: string | null
  pr_number: number | null
  pr_url: string | null
  pr_title: string | null
  pr_state: PullRequestState | null
  pr_opened_at: string | null
  pr_closed_at: string | null
  pr_merged_at: string | null
  tracking_status: DevelopmentTrackingStatus
  created_at: string
}

export function rowToTaskDevelopment(row: TaskDevelopmentRow): TaskDevelopment {
  return {
    taskId: row.task_id,
    workspaceId: row.workspace_id,
    taskNumber: row.task_number ?? null,
    branchName: row.branch_name,
    workType: row.work_type ?? 'feature',
    repositoryId:
      row.repository_id === null || row.repository_id === undefined
        ? null
        : Number(row.repository_id),
    repositoryFullName: row.repository_full_name,
    repositoryUrl: row.repository_url ?? null,
    branchDetectedAt: row.branch_detected_at,
    branchDeletedAt: row.branch_deleted_at ?? null,
    branchReleasedAt: row.branch_released_at ?? null,
    completedClearedAt: row.completed_cleared_at ?? null,
    prNumber: row.pr_number,
    prUrl: row.pr_url,
    prTitle: row.pr_title,
    prState: row.pr_state,
    prOpenedAt: row.pr_opened_at,
    prClosedAt: row.pr_closed_at,
    prMergedAt: row.pr_merged_at,
    trackingStatus: row.tracking_status,
    createdAt: row.created_at,
  }
}

export type GithubConnectionRow = {
  workspace_id: string
  // One row per linked account (workspace_github_connections is keyed by
  // workspace and installation).
  installation_id: number | string
  account_login: string | null
  repository_id: number | string | null
  repository_full_name: string | null
  repository_url: string | null
  status: GithubConnectionStatus
  updated_at: string
}

export type GithubRepositoryRow = {
  repository_id: number | string
  repository_full_name: string
  repository_url: string | null
  status: GithubRepository['status']
  // Absent in a snapshot or read from before several accounts were supported.
  installation_id?: number | string | null
}

export function rowToGithubRepository(
  row: GithubRepositoryRow,
  connectionStatus?: GithubConnectionStatus,
): GithubRepository {
  return {
    id: Number(row.repository_id),
    fullName: row.repository_full_name,
    url: row.repository_url,
    status: row.status,
    installationId:
      row.installation_id === null || row.installation_id === undefined
        ? undefined
        : Number(row.installation_id),
    connectionStatus,
  }
}

// `repositoryRows` is the workspace's workspace_github_repositories list, for
// this account only. A database without that table yet (or a read that didn't
// include it) falls back to the connection's single repository.
export function rowToGithubConnection(
  row: GithubConnectionRow,
  repositoryRows?: GithubRepositoryRow[] | null,
): GithubConnection {
  const repositoryId =
    row.repository_id === null || row.repository_id === undefined
      ? null
      : Number(row.repository_id)
  const installationId = Number(row.installation_id)
  const repositories: GithubRepository[] = repositoryRows
    ? repositoryRows.map(repo => rowToGithubRepository(repo, row.status))
    : repositoryId !== null && row.repository_full_name
      ? [
          {
            id: repositoryId,
            fullName: row.repository_full_name,
            url: row.repository_url,
            status:
              row.status === 'repository_access_lost'
                ? 'repository_access_lost'
                : 'connected',
            installationId,
            connectionStatus: row.status,
          },
        ]
      : []
  return {
    workspaceId: row.workspace_id,
    accountLogin: row.account_login,
    repositoryId,
    repositoryFullName: row.repository_full_name,
    repositoryUrl: row.repository_url,
    repositories,
    status: row.status,
    updatedAt: row.updated_at,
  }
}

export function rowToGithubAccount(
  row: GithubConnectionRow,
  repositoryRows?: GithubRepositoryRow[] | null,
): GithubAccount {
  return {
    ...rowToGithubConnection(row, repositoryRows),
    installationId: Number(row.installation_id),
  }
}

// Which account needs attention first when several disagree: the summary shows
// the most useful one.
const ACCOUNT_STATUS_RANK: GithubConnectionStatus[] = [
  'connected',
  'repository_access_lost',
  'repository_required',
  'suspended',
  'disconnected',
]

// The workspace as one connection: every linked account's repositories in one
// list (each knows its account and that account's status). `status` is
// 'connected' while any account is. Null when no account is linked.
export function summarizeGithubAccounts(
  accounts: GithubAccount[],
): GithubConnection | null {
  if (accounts.length === 0) return null
  const [first] = accounts
  const best = accounts.reduce((current, account) =>
    ACCOUNT_STATUS_RANK.indexOf(account.status) <
    ACCOUNT_STATUS_RANK.indexOf(current.status)
      ? account
      : current,
  )
  return {
    workspaceId: first.workspaceId,
    accountLogin: accounts.length === 1 ? first.accountLogin : null,
    repositoryId: first.repositoryId,
    repositoryFullName: first.repositoryFullName,
    repositoryUrl: first.repositoryUrl,
    repositories: accounts.flatMap(account =>
      account.repositories.map(repo => ({
        ...repo,
        installationId: account.installationId,
        connectionStatus: account.status,
      })),
    ),
    status: best.status,
    updatedAt: accounts.reduce(
      (latest, account) =>
        account.updatedAt > latest ? account.updatedAt : latest,
      first.updatedAt,
    ),
  }
}

// The repository a Development Task lives in, as the workspace knows it: by
// id, else (rows from before ids were recorded) by name. Null when the
// workspace doesn't track it (any more).
export function trackedRepositoryFor(
  development: Pick<TaskDevelopment, 'repositoryId' | 'repositoryFullName'>,
  connection: { repositories?: GithubRepository[] } | null | undefined,
): GithubRepository | null {
  const repositories = connection?.repositories ?? []
  if (development.repositoryId !== null) {
    return (
      repositories.find(repo => repo.id === development.repositoryId) ?? null
    )
  }
  const name = development.repositoryFullName?.toLowerCase()
  if (!name) return null
  return repositories.find(repo => repo.fullName.toLowerCase() === name) ?? null
}

// The repository name to show for a Development Task: the workspace's current
// name for it (it may have been renamed), else what was recorded, else -- a
// task whose branch hasn't been seen, in a workspace tracking exactly one
// repository -- that repository. Null when it could be any of several.
export function repositoryNameFor(
  development: Pick<TaskDevelopment, 'repositoryId' | 'repositoryFullName'>,
  connection:
    | ({ repositories?: GithubRepository[] } & Pick<
        GithubConnection,
        'repositoryFullName'
      >)
    | null
    | undefined,
): string | null {
  const tracked = trackedRepositoryFor(development, connection)
  if (tracked) return tracked.fullName
  if (development.repositoryFullName) return development.repositoryFullName
  const repositories = connection?.repositories ?? []
  if (repositories.length === 1) return repositories[0].fullName
  if (repositories.length === 0) return connection?.repositoryFullName ?? null
  return null
}

// The four stages a Development Task moves through, as people talk about them,
// plus one exception, Needs Attention. Read from the task's own status AND its
// GitHub tracking together:
//   - the task being finished always wins (a merge, or finished by hand) --
//     nothing GitHub does afterwards (deleting the merged branch, say) undoes
//     Completed;
//   - then Needs Attention, when GitHub did something a person has to act on
//     (developmentAttention below);
//   - otherwise GitHub decides: an open PR is In Review; a branch that exists
//     is In Development.
// A merged PR on a task that is still open (it was blocked when the merge
// arrived) stays In Development until the task itself is finished.
export type LifecycleStage =
  'queued' | 'in_development' | 'in_review' | 'completed'
export type DevelopmentStage = LifecycleStage | 'needs_attention'

// The board's columns. Needs Attention is not one: it is shown above them,
// only when something needs it.
export const DEVELOPMENT_STAGES: LifecycleStage[] = [
  'queued',
  'in_development',
  'in_review',
  'completed',
]

export const STAGE_LABELS: Record<DevelopmentStage, string> = {
  queued: 'Queued',
  in_development: 'In Development',
  in_review: 'In Review',
  completed: 'Completed',
  needs_attention: 'Needs Attention',
}

export type AttentionReason =
  'branch_deleted' | 'pr_closed' | 'repository_inaccessible'

export const ATTENTION_MESSAGES: Record<AttentionReason, string> = {
  branch_deleted: 'Tracked branch was deleted or is no longer accessible.',
  pr_closed: 'Pull request was closed without being merged.',
  repository_inaccessible:
    'The repository is no longer accessible through the connected GitHub installation.',
}

// What the developer can do about it.
export const ATTENTION_NEXT_STEPS: Record<AttentionReason, string> = {
  branch_deleted:
    'Push the branch again with the same name to keep going — the task picks up where it left off.',
  pr_closed:
    'Open a new Pull Request from the branch (or reopen this one) when the work is ready.',
  repository_inaccessible:
    'The Owner or an Admin can grant the OnTask GitHub App access to the repository again, or connect another one in Settings.',
}

type ConnectionForAttention = Pick<
  GithubConnection,
  'status' | 'repositoryId' | 'repositoryFullName'
> & { repositories?: GithubRepository[] }

const INACCESSIBLE_CONNECTION: GithubConnectionStatus[] = [
  'repository_access_lost',
  'suspended',
  'disconnected',
]

// Why a Development Task needs a person, or null. Never for a finished task
// or a merged PR. The repository comes first: while OnTask can't see it,
// nothing else can be fixed from GitHub's side. `connection` null means the
// workspace isn't connected at all (the owner disconnected it) -- not
// tracked, rather than a problem with this task.
export function developmentAttention(
  task: Pick<WorkspaceTask, 'status'>,
  development: Pick<
    TaskDevelopment,
    'trackingStatus' | 'branchDeletedAt' | 'repositoryId' | 'repositoryFullName'
  >,
  connection: ConnectionForAttention | null,
): AttentionReason | null {
  if (task.status === 'completed' || task.status === 'skipped') return null
  if (development.trackingStatus === 'merged') return null
  if (connection) {
    // The GitHub account the task is tracked through decides; the workspace
    // summary only when the task's repository isn't known yet.
    const accountStatus =
      trackedRepositoryFor(development, connection)?.connectionStatus ??
      connection.status
    if (INACCESSIBLE_CONNECTION.includes(accountStatus)) {
      return 'repository_inaccessible'
    }
    const repositories = connection.repositories ?? []
    if (repositories.length > 0) {
      // Tracked in a repository the workspace no longer tracks, or one the
      // installation can't see any more.
      if (development.repositoryId !== null || development.repositoryFullName) {
        const tracked = trackedRepositoryFor(development, connection)
        if (!tracked || tracked.status !== 'connected') {
          return 'repository_inaccessible'
        }
      }
    } else {
      // Older connection data without a repository list: compare with the
      // connection's single repository.
      if (
        development.repositoryId !== null &&
        connection.repositoryId !== null &&
        development.repositoryId !== connection.repositoryId
      ) {
        return 'repository_inaccessible'
      }
      if (
        development.repositoryId === null &&
        connection.repositoryId === null &&
        development.repositoryFullName &&
        connection.repositoryFullName &&
        development.repositoryFullName.toLowerCase() !==
          connection.repositoryFullName.toLowerCase()
      ) {
        return 'repository_inaccessible'
      }
    }
  }
  if (development.trackingStatus === 'pr_closed') return 'pr_closed'
  if (
    development.trackingStatus === 'branch_detected' &&
    development.branchDeletedAt !== null
  ) {
    return 'branch_deleted'
  }
  return null
}

export function developmentStage(
  task: Pick<WorkspaceTask, 'status'>,
  development: Pick<
    TaskDevelopment,
    'trackingStatus' | 'branchDeletedAt' | 'repositoryId' | 'repositoryFullName'
  >,
  connection: ConnectionForAttention | null = null,
): DevelopmentStage {
  if (task.status === 'completed' || task.status === 'skipped') {
    return 'completed'
  }
  if (developmentAttention(task, development, connection)) {
    return 'needs_attention'
  }
  switch (development.trackingStatus) {
    case 'in_review':
      return 'in_review'
    case 'branch_detected':
    case 'merged':
      return 'in_development'
    default:
      return 'queued'
  }
}

// Cleared from the board's Completed column ("Clear completed"). Only a
// finished task counts: reopening one resets the mark on the server, and until
// that arrives the task already shows again.
export function isClearedFromBoard(
  task: Pick<WorkspaceTask, 'status'>,
  development: Pick<TaskDevelopment, 'completedClearedAt'>,
) {
  return (
    (task.status === 'completed' || task.status === 'skipped') &&
    development.completedClearedAt != null
  )
}

// What kind of change a Development Task is, in the order the picker offers
// them, with the branch prefix each one gets.
export const WORK_TYPES: {
  value: DevelopmentWorkType
  label: string
  description: string
  branchPrefix: string
}[] = [
  {
    value: 'feature',
    label: 'Feature',
    description: 'Something new for users',
    branchPrefix: 'feature/',
  },
  {
    value: 'bug',
    label: 'Bug',
    description: 'Something is broken',
    branchPrefix: 'fix/',
  },
  {
    value: 'hotfix',
    label: 'Hotfix',
    description: 'An urgent fix for production',
    branchPrefix: 'hotfix/',
  },
  {
    value: 'improvement',
    label: 'Improvement',
    description: 'Make something existing better',
    branchPrefix: 'improvement/',
  },
  {
    value: 'refactor',
    label: 'Refactor',
    description: 'Restructure code, same behaviour',
    branchPrefix: 'refactor/',
  },
  {
    value: 'chore',
    label: 'Chore',
    description: 'Tooling, dependencies, housekeeping',
    branchPrefix: 'chore/',
  },
  {
    value: 'docs',
    label: 'Docs',
    description: 'Documentation only',
    branchPrefix: 'docs/',
  },
]

export function workTypeInfo(type: DevelopmentWorkType) {
  return WORK_TYPES.find(item => item.value === type) ?? WORK_TYPES[0]
}

export const PRIORITIES: TaskPriority[] = ['low', 'medium', 'high', 'urgent']

export const PRIORITY_LABELS: Record<TaskPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
}

// Highest first, for sorting a stage's tasks.
export function priorityRank(priority: TaskPriority | null | undefined) {
  return priority ? PRIORITIES.indexOf(priority) + 1 : 0
}

// A branch or its PR on GitHub. Branch names are limited to [a-z0-9-/], so the
// path needs no escaping.
export function branchUrl(repositoryFullName: string, branchName: string) {
  return `https://github.com/${repositoryFullName}/tree/${branchName}`
}

// Whether GitHub events reach this workspace right now.
export function isTracking(connection: GithubConnection | null) {
  return connection?.status === 'connected'
}

export const CONNECTION_STATUS_MESSAGES: Record<
  GithubConnectionStatus,
  string
> = {
  connected: 'Connected',
  repository_required: 'Choose a repository to start tracking.',
  repository_access_lost:
    'OnTask no longer has access to this repository on GitHub.',
  suspended: 'The OnTask GitHub App is suspended for this account.',
  disconnected: 'The OnTask GitHub App was uninstalled on GitHub.',
}
