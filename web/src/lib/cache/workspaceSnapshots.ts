import { field, isArrayOf, isShape } from '@/lib/cache/validate'
import { isWorkspace } from '@/lib/cache/workspaceListCache'
import type { TaskView } from '@/lib/tasks/taskFilters'
import type { ProjectList } from '@/lib/projects/projects'
import type { ActivityEvent } from '@/hooks/useWorkspaceActivity'
import type {
  GithubAccount,
  GithubConnection,
  Goal,
  GoalProgress,
  Project,
  ProjectMember,
  TaskDevelopment,
  NotificationWithWorkspace,
  SlackStatusData,
  TaskNote,
  Workspace,
  WorkspaceDailySummary,
  WorkspaceEvent,
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceResource,
  WorkspaceTask,
} from '@/types/workspace'

// What is cached per workspace, and how each kind is validated when it is read
// back. One descriptor per kind; hooks/useWorkspaceSnapshot.ts takes one and
// does the rest (hydrate, persist, isolate). Everything is namespaced by the
// signed-in user AND the workspace (notes additionally by task), so cached data
// can't be shown to another account or under another workspace.
//
// What is deliberately NOT here: files. A resource is cached as metadata (name,
// type, size, storage path) -- the bytes stay in Supabase Storage and are
// fetched on demand.
export type SnapshotDescriptor<T> = {
  entity: string
  validate: (value: unknown) => value is T
}

// The workspace row and its members are one snapshot: the members decide the
// caller's role, and the layout needs both to render the shell. Keyed by the URL
// slug because that is all that is known before the row has loaded.
export type WorkspaceDetail = {
  workspace: Workspace | null
  members: WorkspaceMember[]
}

const isMember = isShape<WorkspaceMember>({
  id: field.string,
  workspaceId: field.string,
  userId: field.string,
  role: field.oneOf('owner', 'admin', 'member'),
  jobTitle: { kind: 'string', optional: true, nullable: true },
  exceptions: { kind: 'object', optional: true },
  joinedAt: field.string,
  fullName: field.nullableString,
  email: field.nullableString,
  avatarUrl: field.nullableString,
  workingHoursStart: { kind: 'string', optional: true, nullable: true },
  workingHoursEnd: { kind: 'string', optional: true, nullable: true },
  workingTimezone: { kind: 'string', optional: true, nullable: true },
  workingDays: { kind: 'array', optional: true },
  standupAvailabilityStart: { kind: 'string', optional: true, nullable: true },
  standupAvailabilityEnd: { kind: 'string', optional: true, nullable: true },
  standupAvailabilityDays: { kind: 'array', optional: true },
  minimumWorkingMinutes: { kind: 'number', optional: true, nullable: true },
})

const isTask = isShape<WorkspaceTask>({
  id: field.string,
  workspaceId: field.string,
  parentTaskId: field.nullableString,
  goalId: field.nullableString,
  createdBy: field.string,
  assignedTo: field.nullableString,
  name: field.string,
  description: field.nullableString,
  plannedMinutes: field.nullableNumber,
  workedSeconds: field.number,
  status: field.oneOf(
    'queued',
    'working',
    'paused',
    'blocked',
    'completed',
    'skipped',
  ),
  progressLabel: field.optionalString,
  progressPercentage: field.optionalNumber,
  // Absent in lists cached before task planning.
  dueOn: { kind: 'string', optional: true, nullable: true },
  dueTime: { kind: 'string', optional: true, nullable: true },
  startOn: { kind: 'string', optional: true, nullable: true },
  reminderOffsets: { kind: 'array', optional: true },
  recurrence: {
    kind: ['none', 'daily', 'weekdays', 'weekly', 'monthly'],
    optional: true,
  },
  labelIds: { kind: 'array', optional: true },
  startedAt: field.nullableNumber,
  completedAt: field.nullableNumber,
})

const isGoal = isShape<Goal>({
  id: field.string,
  workspaceId: field.string,
  name: field.string,
  description: field.nullableString,
  status: field.oneOf('active', 'completed', 'archived'),
  createdBy: field.string,
  targetDate: field.nullableString,
  position: field.number,
  createdAt: field.string,
  updatedAt: field.string,
  completedAt: field.nullableString,
  archivedAt: field.nullableString,
  projectId: { kind: 'string', optional: true, nullable: true },
  repository: { kind: 'object', optional: true, nullable: true },
})

const isProjectList = (value: unknown): value is ProjectList =>
  isShape<{ projects: unknown; members: unknown; progress: unknown }>({
    projects: field.array,
    members: field.array,
    progress: field.array,
  })(value) &&
  isArrayOf(
    isShape<Project>({
      id: field.string,
      workspaceId: field.string,
      name: field.string,
      description: field.nullableString,
      clientName: field.nullableString,
      status: field.oneOf(
        'planned',
        'active',
        'on_hold',
        'completed',
        'archived',
      ),
      health: {
        ...field.oneOf('on_track', 'at_risk', 'off_track'),
        nullable: true,
      },
      startOn: field.nullableString,
      dueOn: field.nullableString,
      isPrivate: field.boolean,
      createdBy: field.nullableString,
      createdAt: field.string,
      completedAt: field.nullableString,
    }),
  )(value.projects) &&
  isArrayOf(
    isShape<ProjectMember>({
      projectId: field.string,
      userId: field.string,
      role: field.nullableString,
      isLead: field.boolean,
    }),
  )(value.members) &&
  isArrayOf(
    isShape<GoalProgress>({
      goalId: field.string,
      projectId: field.string,
      total: field.number,
      done: field.number,
      overdue: field.number,
      blocked: field.number,
      workedSeconds: field.number,
    }),
  )(value.progress)

const isLabel = isShape<WorkspaceLabel>({
  id: field.string,
  workspaceId: field.string,
  name: field.string,
  color: field.string,
  createdBy: field.nullableString,
  createdAt: field.string,
})

const isTaskFilters = isShape<TaskView['filters']>({
  search: field.string,
  assignees: field.array,
  priorities: field.array,
  labelIds: field.array,
  due: field.string,
  sort: field.string,
})

const isTaskView = (value: unknown): value is TaskView =>
  isShape<Omit<TaskView, 'filters'> & { filters: unknown }>({
    id: field.string,
    workspaceId: field.string,
    createdBy: field.string,
    name: field.string,
    filters: field.object,
    shared: field.boolean,
    createdAt: field.string,
  })(value) && isTaskFilters(value.filters)

const isIdea = isShape<import('@/types/workspace').Idea>({
  id: field.string,
  workspaceId: field.string,
  title: field.string,
  description: field.nullableString,
  type: field.oneOf(
    'idea',
    'important',
    'improvement',
    'experiment',
    'opportunity',
    'problem',
    'research',
    'reminder',
    'question',
  ),
  status: field.oneOf(
    'open',
    'planned',
    'in_progress',
    'completed',
    'archived',
  ),
  createdBy: field.string,
  createdAt: field.string,
  updatedAt: field.string,
  archivedAt: field.nullableString,
  creditedUserIds: field.array,
  taskCount: field.number,
  goalCount: field.number,
})

const isActivityEvent = isShape<ActivityEvent>({
  id: field.string,
  taskId: field.string,
  goalId: field.nullableString,
  actorId: field.string,
  eventType: field.string,
  metadata: field.object,
  createdAt: field.string,
})

const isNotification = isShape<NotificationWithWorkspace>({
  id: field.string,
  userId: field.string,
  workspaceId: field.string,
  eventId: field.nullableString,
  goalId: field.nullableString,
  notificationType: field.string,
  entityType: field.string,
  entityId: field.nullableString,
  title: field.string,
  body: field.nullableString,
  actorId: field.nullableString,
  readAt: field.nullableString,
  createdAt: field.string,
  workspaceSlug: field.string,
  workspaceName: field.string,
  workspaceType: field.oneOf('personal', 'shared'),
  workspaceAccent: field.string,
})

// An event as listed by list_workspace_events (lib/events.ts rowToEvent).
const isWorkspaceEvent = isShape<WorkspaceEvent>({
  id: field.string,
  workspaceId: field.string,
  workspaceName: field.string,
  workspaceSlug: field.string,
  workspaceType: field.oneOf('personal', 'shared'),
  scope: field.oneOf('personal', 'workspace'),
  createdBy: field.nullableString,
  title: field.string,
  description: field.nullableString,
  startsOn: field.string,
  startTime: field.string,
  timezone: field.string,
  durationMinutes: field.nullableNumber,
  recurrence: field.oneOf('none', 'daily', 'weekdays', 'weekly', 'monthly'),
  reminderOffsets: field.array,
  audience: field.oneOf('self', 'everyone', 'selected'),
  audienceUserIds: field.array,
  dailyUpdatePrompt: field.boolean,
  status: field.oneOf('scheduled', 'cancelled'),
  cancelledAt: field.nullableString,
  upcomingOccurrences: field.array,
  lastOccurrenceAt: field.nullableString,
  meetingUrl: { kind: 'string', optional: true, nullable: true },
  hasMeeting: { kind: 'boolean', optional: true },
  createdAt: field.string,
  updatedAt: field.string,
})

// The report's nested JSON (snapshot, narrative, meta) is stored exactly as the
// server returned it and is read defensively by the components, so it is only
// checked to be objects here; the columns around it are checked fully.
const isSummary = isShape<WorkspaceDailySummary>({
  id: field.string,
  workspaceId: field.string,
  reportStart: field.string,
  reportEnd: field.string,
  reportTimezone: field.string,
  version: field.number,
  structuredSnapshot: field.object,
  narrative: field.object,
  meta: field.object,
  generationType: field.oneOf('automatic', 'manual'),
  generationStatus: field.oneOf('pending', 'completed', 'failed'),
  generatedBy: field.nullableString,
  generatedAt: field.string,
  regeneratedBy: field.nullableString,
  regeneratedAt: field.nullableString,
  createdAt: field.string,
})

const isResource = isShape<WorkspaceResource>({
  id: field.string,
  workspaceId: field.string,
  goalId: field.nullableString,
  projectId: { kind: 'string', optional: true, nullable: true },
  uploadedBy: field.string,
  fileName: field.string,
  fileType: field.string,
  fileSize: field.number,
  storagePath: field.string,
  externalUrl: { kind: 'string', optional: true, nullable: true },
  description: field.nullableString,
  createdAt: field.string,
  updatedAt: field.string,
})

const isNote = isShape<TaskNote>({
  id: field.string,
  taskId: field.string,
  authorId: field.string,
  content: field.string,
  createdAt: field.string,
  updatedAt: field.string,
})

const isSlackStatus = isShape<SlackStatusData>({
  connected: field.boolean,
  connection_status: field.optionalString,
  id: field.optionalString,
  slack_team_id: field.optionalString,
  slack_team_name: field.optionalString,
  channel_id: field.optionalString,
  channel_name: field.optionalString,
  notification_settings: field.object,
  can_manage: { kind: 'boolean', optional: true },
})

// The workspace's GitHub accounts (one per linked installation), cached so that
// "none linked" (an empty list) is a cacheable answer too -- that is the common
// state, and it should show without a loader as much as a connected one.
export type GithubConnectionSnapshot = { accounts: GithubAccount[] }

const isGithubAccount = isShape<GithubAccount>({
  workspaceId: field.string,
  installationId: field.number,
  accountLogin: field.nullableString,
  repositoryId: field.nullableNumber,
  repositoryFullName: field.nullableString,
  repositoryUrl: field.nullableString,
  // Absent in snapshots cached before workspaces could track several
  // repositories; useWorkspaceGithub fills it in from the single repository.
  repositories: { kind: 'array', optional: true },
  status: field.oneOf(
    'connected',
    'repository_required',
    'repository_access_lost',
    'suspended',
    'disconnected',
  ),
  updatedAt: field.string,
})

// A snapshot from before several accounts (`{ connection }`) doesn't match and
// is simply not used.
const isGithubConnectionSnapshot = (
  value: unknown,
): value is GithubConnectionSnapshot =>
  isShape<{ accounts: unknown }>({
    accounts: { kind: 'array' },
  })(value) &&
  (value.accounts as unknown[]).every(account => isGithubAccount(account))

// The Development section: its tasks and each one's development record (branch,
// pull request), as fetched together by hooks/useDevelopmentTasks.ts.
export type DevelopmentSnapshot = {
  tasks: WorkspaceTask[]
  developments: TaskDevelopment[]
}

const isTaskDevelopment = isShape<TaskDevelopment>({
  taskId: field.string,
  workspaceId: field.string,
  branchName: field.string,
  repositoryId: field.nullableNumber,
  workType: field.oneOf(
    'feature',
    'bug',
    'hotfix',
    'improvement',
    'refactor',
    'chore',
    'docs',
  ),
  repositoryFullName: field.nullableString,
  repositoryUrl: field.nullableString,
  branchDetectedAt: field.nullableString,
  branchDeletedAt: field.nullableString,
  branchReleasedAt: field.nullableString,
  completedClearedAt: { kind: 'string', optional: true, nullable: true },
  prNumber: field.nullableNumber,
  prUrl: field.nullableString,
  prTitle: field.nullableString,
  prState: { kind: ['open', 'closed', 'merged'], nullable: true },
  prOpenedAt: field.nullableString,
  prClosedAt: field.nullableString,
  prMergedAt: field.nullableString,
  trackingStatus: field.oneOf(
    'waiting',
    'branch_detected',
    'in_review',
    'pr_closed',
    'merged',
  ),
  createdAt: field.string,
})

const isDevelopmentSnapshot = (value: unknown): value is DevelopmentSnapshot =>
  isShape<{ tasks: unknown; developments: unknown }>({
    tasks: field.array,
    developments: field.array,
  })(value) &&
  isArrayOf(isTask)(value.tasks) &&
  isArrayOf(isTaskDevelopment)(value.developments)

function descriptor<T>(
  entity: string,
  validate: (value: unknown) => value is T,
): SnapshotDescriptor<T> {
  return { entity, validate }
}

const isWorkspaceDetail = (value: unknown): value is WorkspaceDetail =>
  isShape<{ workspace: unknown; members: unknown }>({
    workspace: field.object,
    members: field.array,
  })(value) &&
  isWorkspace(value.workspace) &&
  isArrayOf(isMember)(value.members)

export const SNAPSHOTS = {
  workspaceDetail: descriptor('workspace-detail', isWorkspaceDetail),
  tasks: descriptor('tasks', isArrayOf(isTask)),
  goals: descriptor('goals', isArrayOf(isGoal)),
  projects: descriptor('projects', isProjectList),
  labels: descriptor('labels', isArrayOf(isLabel)),
  taskViews: descriptor('task-views', isArrayOf(isTaskView)),
  ideas: descriptor('ideas', isArrayOf(isIdea)),
  activity: descriptor('activity', isArrayOf(isActivityEvent)),
  notifications: descriptor('notifications', isArrayOf(isNotification)),
  summaries: descriptor('daily-reports', isArrayOf(isSummary)),
  resources: descriptor('resources', isArrayOf(isResource)),
  notes: descriptor('task-notes', isArrayOf(isNote)),
  slackStatus: descriptor('slack-status', isSlackStatus),
  githubConnection: descriptor('github-connection', isGithubConnectionSnapshot),
  development: descriptor('development-tasks', isDevelopmentSnapshot),
  events: descriptor('events', isArrayOf(isWorkspaceEvent)),
}
