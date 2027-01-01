import type { SlackNotificationSettings } from '@/lib/integrations/slack/slackEventCategories'

// One Owner, any number of Admins, and Members. What each may do is decided in
// lib/access.ts, and by the database
// (supabase/migrations/20261226130000_team_access.sql).
export type WorkspaceRole = 'owner' | 'admin' | 'member'

export type WorkspacePermission =
  | 'invite_members'
  | 'manage_goals'
  | 'assign_others'
  | 'edit_others_tasks'
  | 'delete_others_work'
  | 'manage_library'
  | 'create_events'

// A `personal` workspace is the single, private, owner-only workspace every
// registered user gets automatically; `shared` workspaces are the
// collaborative ones. Both live in the same table and share every feature —
// see supabase/migrations/0028_personal_workspaces.sql.
export type WorkspaceType = 'personal' | 'shared'

export type Workspace = {
  id: string
  // For a personal workspace this is always the reserved alias
  // `personal-workspace` (the same URL for every user) rather than the row's
  // stored slug — see lib/workspaces.ts.
  slug: string
  type: WorkspaceType
  name: string
  description: string | null
  ownerId: string
  timezone: string
  // The workspace-local time of day (e.g. "12:00:00") the automatic Daily
  // Report is generated at -- set by the Owner or an Admin, noon at first.
  reportTime: string
  // Whether the automatic Daily Report runs for this workspace at all. Owner-
  // configurable; off by default for a personal workspace, on for a shared one
  // (supabase/migrations/0042). Turning it off hides the report section and
  // stops new reports, and keeps the ones already stored.
  dailyReportsEnabled: boolean
  // "AI features" (supabase/migrations/20261231120000_ai.sql): off means nothing
  // but the Daily Report, which has its own switch, is sent to the AI service.
  // Null until that migration is applied: then there is nothing to use or set.
  aiEnabled?: boolean | null
  // The report of the week before, ready on Monday morning. Null as above.
  weeklyReportEnabled?: boolean | null
  // Whether the optional Development module (GitHub branch/PR tracking) is on.
  // Owner-configurable, shared workspaces only, off by default. Turning it off
  // hides the module; its tasks and tracking data are kept.
  developmentEnabled: boolean
  // Events (supabase/migrations/20260926220000_workspace_events.sql). All
  // owner-configurable and on by default. `eventsEnabled` hides the Events
  // page and stops every reminder in the workspace; the Overview pair decide
  // whether the next event (and its live countdown) is shown there;
  // `eventsNotificationsEnabled` stops workspace-event reminders and change
  // notices (personal events keep reminding); `eventsMembersCanCreate` is the
  // Members' "create team events" permission, kept in its older column.
  eventsEnabled: boolean
  eventsOverviewEnabled: boolean
  eventsCountdownEnabled: boolean
  eventsNotificationsEnabled: boolean
  eventsMembersCanCreate: boolean
  // The event the owner chose for the Overview's "Upcoming event" card, or
  // null for the next one (supabase/migrations/20260927130000). Only ever a
  // workspace event of this workspace; see pickOverviewEvent in lib/events.ts.
  eventsFeaturedEventId?: string | null
  // What Members may do, apart from creating events (above). Null until the
  // team access migration is applied: then there is nothing to set.
  memberPermissions?: WorkspacePermission[] | null
  accent: string
  createdAt: string
  updatedAt: string
}

export type PermissionExceptions = Partial<Record<WorkspacePermission, boolean>>

export type WorkspaceMember = {
  id: string
  workspaceId: string
  userId: string
  role: WorkspaceRole
  // What they do here, in their own words ("Software Engineer").
  jobTitle?: string | null
  // Where this Member differs from the team's settings. Only the Owner, Admins
  // and the person themselves can read it; for anyone else it stays empty.
  exceptions?: PermissionExceptions
  joinedAt: string
  fullName: string | null
  email: string | null
  avatarUrl: string | null
  workingHoursStart?: string | null
  workingHoursEnd?: string | null
  workingTimezone?: string | null
  workingDays?: number[]
  standupAvailabilityStart?: string | null
  standupAvailabilityEnd?: string | null
  standupAvailabilityDays?: number[]
  minimumWorkingMinutes?: number | null
}

export type MemberAvailabilityPatch = {
  workingHoursStart: string | null
  workingHoursEnd: string | null
  workingTimezone: string | null
  workingDays: number[]
  standupAvailabilityStart: string | null
  standupAvailabilityEnd: string | null
  standupAvailabilityDays: number[]
  minimumWorkingMinutes: number | null
}

export type WorkSessionStatus = 'working' | 'break'

export type WorkSession = {
  id: string
  workspaceId: string
  userId: string
  status: WorkSessionStatus
  startedAt: string
  endedAt: string | null
  currentBreakStartedAt: string | null
  totalBreakSeconds: number
  createdAt: string
  updatedAt: string
}

export type InvitationStatus =
  'pending' | 'accepted' | 'rejected' | 'expired' | 'cancelled'

export type WorkspaceInvitation = {
  id: string
  workspaceId: string
  workspaceName: string | null
  invitedBy: string
  // Display name (or email) of whoever sent the invitation. Only populated
  // for the invitee's own list (list_my_pending_invitations) — the owner's
  // per-workspace list already knows who they are.
  inviterName: string | null
  invitedEmail: string
  invitedUserId: string | null
  // What they become when they accept. Absent until the team access migration.
  role?: 'admin' | 'member' | 'client'
  // For a client: the one project they are invited to, and what they get to see.
  projectId?: string | null
  projectName?: string | null
  clientAccess?: ClientAccess[]
  message: string | null
  status: InvitationStatus
  rejectionReason: string | null
  createdAt: string
  respondedAt: string | null
  expiresAt: string
}

// 'blocked' means the task has an ACTIVE blocker (see TaskBlocker below) —
// something is preventing the assignee from continuing. It is not 'paused'
// (an intentional stop) and not a Goal dependency (a derived edge between two
// tasks, never stored here). It is entered only by block_workspace_task and
// left only by resolve_task_blocker (supabase/migrations/0041_task_blockers.sql).
export type WorkspaceTaskStatus =
  'queued' | 'working' | 'paused' | 'blocked' | 'completed' | 'skipped'

// OnTask's one priority scale. Optional on any task.
export type TaskPriority = 'low' | 'medium' | 'high' | 'urgent'

// How often a task comes back. Finishing or skipping it creates the next one
// (supabase/migrations/20261224180000_task_planning.sql).
export type TaskRecurrence =
  'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'

// A palette key; lib/tasks/labels.ts decides how each one is drawn.
export type LabelColor =
  | 'gray'
  | 'red'
  | 'orange'
  | 'amber'
  | 'green'
  | 'teal'
  | 'blue'
  | 'violet'
  | 'pink'

export type WorkspaceLabel = {
  id: string
  workspaceId: string
  name: string
  color: LabelColor
  createdBy: string | null
  createdAt: string
}

export type TaskCollaborator = {
  id: string
  taskId: string
  workspaceId: string
  userId: string
  participationStatus: WorkspaceTaskStatus
  focusedSeconds: number
  startedAt: number | null
  completedAt: number | null
  removedAt: number | null
}

export type WorkspaceTask = {
  id: string
  workspaceId: string
  parentTaskId: string | null
  // The workspace Goal this task belongs to, if any. Only tasks with a
  // goalId may have a parentTaskId (subtasks exist only inside Goals) — see
  // supabase/migrations/0021_workspace_goals.sql.
  goalId: string | null
  // The workspace Idea this task references, if any — see
  // supabase/migrations/0050_ideas_and_things_to_remember.sql.
  ideaId?: string | null
  createdBy: string
  assignedTo: string | null
  name: string
  description?: string | null
  plannedMinutes: number | null
  workedSeconds: number
  status: WorkspaceTaskStatus
  completedClearedAt?: number | null
  collaborators?: TaskCollaborator[]
  totalFocusSeconds?: number
  // A free-text label + manual percent a member can track on any task —
  // unrelated to the real `Goal` entity below. Named distinctly to avoid
  // confusion between "set a progress label on this task" and "create a
  // workspace Goal".
  progressLabel?: string
  progressPercentage?: number
  priority?: TaskPriority | null
  // When it is due, on the WORKSPACE's clock: a day ("2026-12-28") and an
  // optional time ("15:00"). Without a time it is due by the end of that day.
  dueOn?: string | null
  // When work on it is meant to start, never after it is due.
  startOn?: string | null
  dueTime?: string | null
  // Minutes before the due moment, one reminder each (lib/tasks/planning.ts).
  reminderOffsets?: number[]
  recurrence?: TaskRecurrence
  labelIds?: string[]
  startedAt: number | null
  completedAt: number | null
}

// ── Development module ──────────────────────────────────────────────────────
// A Development Task is an ordinary WorkspaceTask plus one TaskDevelopment
// record: the branch name OnTask generated and what GitHub has reported about
// that branch and its Pull Request. See
// supabase/migrations/20260926120000_development_module.sql.

// GitHub progress, kept apart from the task's own (timer) status.
export type DevelopmentTrackingStatus =
  | 'waiting'
  | 'branch_detected'
  | 'in_review'
  // The PR was closed WITHOUT merging -- Needs Attention until a new PR.
  | 'pr_closed'
  | 'merged'

export type PullRequestState = 'open' | 'closed' | 'merged'

// What kind of change a Development Task is. Also decides its branch prefix
// (feature/, fix/, ...) -- see lib/development/tracking.ts.
export type DevelopmentWorkType =
  'feature' | 'bug' | 'hotfix' | 'improvement' | 'refactor' | 'chore' | 'docs'

export type TaskDevelopment = {
  taskId: string
  workspaceId: string
  // The task's ID in its workspace, shown as OT-<n> (see taskIdLabel in
  // lib/development/branchName.ts). Sequential, never reused. Null only
  // before migration 20260928120000 is applied.
  taskNumber: number | null
  branchName: string
  workType: DevelopmentWorkType
  repositoryId: number | null
  repositoryFullName: string | null
  repositoryUrl: string | null
  branchDetectedAt: string | null
  // When GitHub last reported the branch deleted (cleared when it is pushed
  // again). Only means Needs Attention without a PR -- see
  // developmentAttention() in lib/development/tracking.ts.
  branchDeletedAt: string | null
  // When this (finished) task's branch name was handed to a newer task. The
  // name and PR stay for history; GitHub events for the branch no longer
  // reach this task. See migration 20260926200000.
  branchReleasedAt: string | null
  // When this finished task was cleared from the board's Completed column
  // (reset when it is reopened). Board only: the task stays in its Goal and
  // everywhere else. See migration 20260927120000.
  completedClearedAt?: string | null
  prNumber: number | null
  prUrl: string | null
  prTitle: string | null
  prState: PullRequestState | null
  prOpenedAt: string | null
  prClosedAt: string | null
  prMergedAt: string | null
  trackingStatus: DevelopmentTrackingStatus
  createdAt: string
}

export type GithubConnectionStatus =
  | 'connected'
  | 'repository_required'
  | 'repository_access_lost'
  | 'suspended'
  | 'disconnected'

// One repository a workspace tracks (workspace_github_repositories). A
// workspace can track several; each Development Task lives in whichever one
// its branch first appeared in.
export type GithubRepository = {
  id: number
  fullName: string
  url: string | null
  status: 'connected' | 'repository_access_lost'
  // The GitHub account (installation) the repository is tracked through, and
  // that account's connection status. Absent in snapshots cached before a
  // workspace could link several accounts.
  installationId?: number
  connectionStatus?: GithubConnectionStatus
}

// A workspace's GitHub connection as members see it. It holds no credential:
// the server mints short-lived tokens from the GitHub App on demand.
// repositoryId/FullName/Url are the FIRST tracked repository (kept by the
// database for older clients); `repositories` is the full list.
export type GithubConnection = {
  workspaceId: string
  accountLogin: string | null
  repositoryId: number | null
  repositoryFullName: string | null
  repositoryUrl: string | null
  repositories: GithubRepository[]
  status: GithubConnectionStatus
  updatedAt: string
}

// One GitHub account (installation) a workspace has linked. A workspace can
// link several; `connection` for the workspace as a whole is summarised from
// them (see summarizeGithubAccounts in lib/development/tracking.ts).
export type GithubAccount = GithubConnection & { installationId: number }

export type GoalStatus = 'active' | 'completed' | 'archived'

// The one repository a goal is connected to (goal_repositories). Development
// Tasks created in the goal are tracked in it.
export type GoalRepository = {
  repositoryId: number
  installationId: number
  fullName: string
  url: string | null
}

export type Goal = {
  id: string
  workspaceId: string
  ideaId?: string | null
  name: string
  description: string | null
  status: GoalStatus
  createdBy: string
  targetDate: string | null
  // The project it is part of, if any.
  projectId?: string | null
  position: number
  createdAt: string
  updatedAt: string
  completedAt: string | null
  archivedAt: string | null
  // Undefined until the goal's repository has been read; null: none.
  repository?: GoalRepository | null
}

// ── Projects ────────────────────────────────────────────────────────────────
// Goals grouped, with people, clients, updates and files. See
// supabase/migrations/20261227120000_projects.sql.
export type ProjectStatus =
  'planned' | 'active' | 'on_hold' | 'completed' | 'archived'

export type ProjectHealth = 'on_track' | 'at_risk' | 'off_track'

export type Project = {
  id: string
  workspaceId: string
  name: string
  description: string | null
  // Who it is for, as the team writes it ("Acme Ltd").
  clientName: string | null
  status: ProjectStatus
  health: ProjectHealth | null
  startOn: string | null
  dueOn: string | null
  // Only its people, the Owner and Admins see it.
  isPrivate: boolean
  createdBy: string | null
  createdAt: string
  completedAt: string | null
}

export type ProjectMember = {
  projectId: string
  userId: string
  // Their part in this project ("Design lead").
  role: string | null
  isLead: boolean
}

// What a client may be given beyond the project itself and its Goals.
export type ClientAccess = 'tasks' | 'team' | 'files' | 'comment'

export type ProjectClient = {
  userId: string
  fullName: string | null
  email: string | null
  avatarUrl: string | null
  access: ClientAccess[]
}

export type ProjectPost = {
  id: string
  projectId: string
  kind: 'update' | 'comment'
  body: string
  health: ProjectHealth | null
  // Only the team sees it.
  internal: boolean
  authorId: string | null
  authorName: string
  byClient: boolean
  createdAt: string
}

// How far one Goal of a project is.
export type GoalProgress = {
  goalId: string
  projectId: string
  total: number
  done: number
  overdue: number
  blocked: number
  workedSeconds: number
}

export type IdeaType =
  | 'idea'
  | 'important'
  | 'improvement'
  | 'experiment'
  | 'opportunity'
  | 'problem'
  | 'research'
  | 'reminder'
  | 'question'

export type IdeaStatus =
  'open' | 'planned' | 'in_progress' | 'completed' | 'archived'

export type IdeaCredit = {
  id: string
  ideaId: string
  userId: string
  createdAt: string
}

export type Idea = {
  id: string
  workspaceId: string
  title: string
  description: string | null
  type: IdeaType
  status: IdeaStatus
  createdBy: string
  createdAt: string
  updatedAt: string
  archivedAt: string | null
  creditedUserIds: string[]
  taskCount: number
  goalCount: number
}

export type TaskDependency = {
  id: string
  workspaceId: string
  goalId: string | null
  blockingTaskId: string
  blockedTaskId: string
  createdBy: string
  createdAt: string
}

export type TaskBlockerStatus = 'active' | 'resolved'

// One reason a task can't move forward. A task may have many over its life
// (all kept as history) but only one active at a time. `mentionedUserIds` are
// the workspace members explicitly asked to help — stable user ids, never
// display names — and, together with the current assignee, the only people who
// may resolve an active blocker.
export type TaskBlocker = {
  id: string
  taskId: string
  workspaceId: string
  createdBy: string
  reason: string
  status: TaskBlockerStatus
  createdAt: string
  resolvedAt: string | null
  resolvedBy: string | null
  resolutionNote: string | null
  mentionedUserIds: string[]
}

export type TaskNote = {
  id: string
  taskId: string
  authorId: string
  content: string
  // Ids of who is named in it.
  mentions?: string[]
  createdAt: string
  updatedAt: string
}

// ── Daily Updates ───────────────────────────────────────────────────────────
// What a member explicitly reports before standup: what is done, any blocker,
// what's next. A reporting layer -- distinct from Activity (what happened) and
// from the Daily Report (the AI summary of it). See
// supabase/migrations/0049_daily_updates.sql.

export type DailyUpdateItemType = 'done' | 'blocker' | 'next'

// What a referenced task is, in OnTask's own terms: an ordinary flat task, or
// (inside a Goal) a Goal task or one of its subtasks. All three are
// workspace_tasks rows; the kind only decides how the reference reads.
export type DailyUpdateTaskKind = 'task' | 'goal_task' | 'goal_subtask'

// A referenced task as resolved when the update is read (title, state and Goal
// are the task's own, never text the member typed).
export type DailyUpdateTaskRef = {
  id: string
  title: string
  status: WorkspaceTaskStatus
  kind: DailyUpdateTaskKind
  goalId: string | null
  goalName: string | null
  parentTaskId: string | null
  parentTitle: string | null
}

export type DailyUpdateItem = {
  id: string
  type: DailyUpdateItemType
  content: string
  position: number
  // Set while the item references a task, even after that task was deleted.
  taskId: string | null
  // The task context captured when the update was submitted. Used when the
  // live task can no longer be resolved, so older updates still say what the
  // member was referring to.
  taskSnapshot: DailyUpdateTaskRef | null
  // null when there is no reference, or when the task no longer exists
  // (`taskId` set and `task` null: "Referenced task no longer available").
  task: DailyUpdateTaskRef | null
  mentionedUserIds: string[]
}

export type DailyUpdate = {
  id: string
  userId: string
  reportDate: string
  // The first submission -- never moves.
  submittedAt: string
  // Set once it was changed after submitting.
  editedAt: string | null
  items: DailyUpdateItem[]
}

export type NotificationType =
  | 'assigned'
  | 'reassigned'
  | 'completed'
  | 'reopened'
  | 'task_unblocked'
  | 'note_added'
  // Named in a task's note.
  | 'note_mention'
  | 'goal_completed'
  | 'invitation_accepted'
  | 'invitation_rejected'
  | 'member_joined'
  | 'member_removed'
  // This person was made an Admin or is one no longer; what they may do here
  // was changed; the workspace was handed over to them.
  | 'role_changed'
  | 'access_changed'
  | 'ownership_received'
  // Put on a project; something was posted on one; a client came on board.
  | 'project_added'
  | 'project_update'
  | 'project_comment'
  | 'project_client_joined'
  // A client is asked to agree to something; the one who asked is answered.
  | 'approval_requested'
  | 'approval_answered'
  // Written in a conversation this person is in; one per conversation until read.
  | 'message_received'
  // Named in one, answered, or put in a group.
  | 'message_mention'
  | 'message_reply'
  | 'conversation_added'
  | 'daily_report_ready'
  // The report of the week before; `metadata.week` is its Monday.
  | 'weekly_report_ready'
  // The Owner or an Admin emergency-stopped this member's running task timer.
  | 'timer_stopped'
  // Named in a task blocker, so able to resolve it — and someone else
  // resolved a blocker on a task this member is assigned to.
  | 'blocker_mention'
  | 'blocker_resolved'
  // Tagged in a member's Daily Update (once per update, however often it is
  // edited -- supabase/migrations/0049_daily_updates.sql).
  | 'daily_update_mention'
  // The assignee's own development work, as GitHub reported it -- one each per
  // Development Task, never one per commit.
  | 'development_branch_detected'
  | 'development_pr_opened'
  | 'development_pr_merged'
  // Something about the assignee's code needs them: the branch was deleted
  // before a PR, or the PR was closed without merging.
  | 'development_needs_attention'
  // An Event is about to start: a workspace event for its audience, a
  // personal one for its creator only.
  | 'event_reminder'
  | 'personal_event_reminder'
  // A workspace event was moved, or this member was added to / taken off it.
  | 'event_updated'
  | 'event_cancelled'
  // A task's due date is close, or has passed -- to whoever still has work to
  // do on it, or its creator when nobody is assigned.
  | 'task_due_reminder'
  | 'task_overdue'

export type NotificationEntityType =
  | 'task'
  | 'goal'
  | 'resource'
  | 'note'
  | 'workspace'
  | 'daily_update'
  | 'event'
  | 'project'
  | 'conversation'

export type WorkspaceNotification = {
  id: string
  userId: string
  workspaceId: string
  eventId: string | null
  goalId: string | null
  notificationType: NotificationType
  entityType: NotificationEntityType
  entityId: string | null
  title: string
  body: string | null
  actorId: string | null
  readAt: string | null
  createdAt: string
  // Extra facts for rendering, set by some types only. Event notifications
  // carry `occurrenceAt` (ISO), `offsetMinutes`, `timezone`, `scope` and
  // `dailyUpdatePrompt`.
  metadata?: Record<string, unknown> | null
}

// A notification as the bell renders it: the row plus the workspace it came
// from, so every entry can name (and deep-link to) its origin. See
// lib/workspaceNotifications.ts.
export type NotificationWithWorkspace = WorkspaceNotification & {
  workspaceSlug: string
  workspaceName: string
  workspaceType: WorkspaceType
  workspaceAccent: string
}

export type WorkspaceResource = {
  id: string
  workspaceId: string
  goalId: string | null
  // The project it was added to, if any: that project's clients may see it.
  projectId?: string | null
  uploadedBy: string
  fileName: string
  fileType: string
  fileSize: number
  // Empty for a file in Google Drive, which has a link instead.
  storagePath: string
  externalUrl?: string | null
  description: string | null
  createdAt: string
  updatedAt: string
}

// ── Phase 11: Automatic Daily Report (rolling 24h, workspace-timezone noon) ─
// structured_snapshot/narrative/meta are stored (and returned by ontask-llm)
// as-is, snake_case, matching that service's Pydantic schema field names
// exactly — only the outer row columns get the usual camelCase treatment.
// See llm/src/app/schemas/summary.py for the authoritative shape, and
// supabase/migrations/0018_automatic_daily_reports.sql for how it's actually
// assembled and scheduled.

export type SummaryTaskStatus = 'completed' | 'in_progress' | 'skipped'

// A task's state AT report_end, from the authoritative task record -- never
// derived from how many times it was completed or reopened in the window.
export type SummaryCurrentStatus =
  | 'queued'
  | 'working'
  | 'paused'
  | 'blocked'
  | 'completed'
  | 'skipped'
  | 'deleted'

// One task_events row (or a synthesized 'invitation_sent' entry attributed
// to the inviter) — the raw, factual activity log a member's narrative is
// grounded in. `metadata` is forwarded from the DB as-is; shape depends on
// `type` (from/to for assignment or progress changes, invited_email/status
// for invitations, ...).
export type StructuredSnapshotEvent = {
  type: string
  timestamp: string
  task_id: string | null
  // Resolved in SQL (the title on the event, else the task's own, else the one
  // its `deleted` event kept) so nothing downstream has to guess. Null only for
  // an event with no task, or a task that genuinely cannot be resolved -- never
  // a placeholder.
  task_title: string | null
  parent_title: string | null
  // What a task-less event is about: a goal's name, a file's name, an invited
  // address. Absent on snapshots from before migration 0042.
  subject?: string | null
  actor_user_id?: string | null
  actor_name?: string | null
  metadata: Record<string, unknown>
}

export type StructuredSnapshotTaskActivity = {
  task_id: string
  title: string
  parent_task_id: string | null
  parent_title: string | null
  // The workspace Goal this task belongs to, if any — never inferred, only
  // ever the real goals.name at report time (see
  // supabase/migrations/0027_daily_report_goal_awareness.sql).
  goal_id: string | null
  goal_name: string | null
  focused_seconds: number
  // Only set when a progress_changed event occurred that day — never
  // inferred from the task's current value.
  progress_start: number | null
  progress_end: number | null
  status_end: SummaryTaskStatus
  // Absent on snapshots from before migration 0042 (status_end is all they have).
  current_status?: SummaryCurrentStatus | null
  // Absent on snapshots before collaborative tasks; this is the member's own
  // status on the task, distinct from current_status/overall_status.
  participation_status?: WorkspaceTaskStatus | null
  overall_status?: SummaryCurrentStatus | null
}

export type StructuredSnapshotMember = {
  user_id: string
  display_name: string
  focused_seconds: number
  events: StructuredSnapshotEvent[]
  task_activity: StructuredSnapshotTaskActivity[]
  work_sessions?: StructuredSnapshotWorkSession[]
}

export type StructuredSnapshotWorkSession = {
  session_id: string
  started_at: string
  ended_at: string | null
  status_at_report_end: WorkSessionStatus
  current_break_started_at: string | null
  total_break_seconds: number
  overlapped_seconds: number
  active_seconds: number
  still_active_at_report_end: boolean
}

export type StructuredSnapshotInvitation = {
  invited_email: string
  invited_by_user_id: string
  invited_by_name: string
  status: string
  responded_at: string | null
}

export type StructuredSnapshotMemberChange = {
  user_id: string
  display_name: string
}

export type StructuredSnapshotWorkspaceChanges = {
  invitations: StructuredSnapshotInvitation[]
  members_joined: StructuredSnapshotMemberChange[]
  members_removed: StructuredSnapshotMemberChange[]
  tasks_created: number
  tasks_completed: number
  tasks_skipped: number
  tasks_deleted: number
}

export type StructuredSnapshotBlockerMember = {
  user_id: string
  display_name: string
}

// One task blocker that overlapped the reporting window, as
// generate_workspace_daily_snapshot assembled it (supabase/migrations/
// 0041_task_blockers.sql) — every field straight from the blocker tables, the
// reason and note exactly as the members wrote them. `resolved_*` are only set
// when the blocker was resolved INSIDE the window; one resolved later reads as
// still blocked at the end of it, so a regenerated report can't leak a future
// resolution. `blocked_seconds` is time blocked within the window only.
export type StructuredSnapshotBlocker = {
  blocker_id: string
  task_id: string
  task_title: string
  parent_title: string | null
  goal_id: string | null
  goal_name: string | null
  reason: string
  blocked_by_user_id: string
  blocked_by_name: string
  blocked_at: string
  mentioned: StructuredSnapshotBlockerMember[]
  resolved_at: string | null
  resolved_by_user_id: string | null
  resolved_by_name: string | null
  resolution_note: string | null
  still_blocked_at_report_end: boolean
  blocked_seconds: number
}

// The authoritative counts the report shows (migration 0042). Distinct TASKS:
// `tasks_completed` counts tasks completed in the window that are still
// completed at its end, so a task completed, reopened and running again is not
// one. Absent on older snapshots -- see lib/dailyReportMetrics.ts.
export type StructuredSnapshotMetrics = {
  tasks_worked_on: number
  tasks_completed: number
}

// A member's Daily Update as the snapshot carries it to the AI narrative
// (migration 0049): what they EXPLICITLY reported, with the referenced task's
// title, Goal and state resolved in SQL. Member-authored context -- recorded
// activity stays the authority, so nothing here is a fact about a task.
export type StructuredSnapshotDailyUpdateItem = {
  type: DailyUpdateItemType
  content: string
  task_id: string | null
  task_title: string | null
  parent_title: string | null
  goal_name: string | null
  task_status: string | null
  mentioned: { user_id: string; display_name: string }[]
}

export type StructuredSnapshotDailyUpdate = {
  user_id: string
  display_name: string
  report_date: string
  submitted_at: string
  edited_at: string | null
  items: StructuredSnapshotDailyUpdateItem[]
}

export type WorkspaceStructuredSnapshot = {
  workspace_id: string
  workspace_name: string
  // Absent on snapshots from before migration 0042.
  workspace_type?: WorkspaceType
  report_start: string
  report_end: string
  timezone: string
  total_focused_seconds: number
  metrics?: StructuredSnapshotMetrics
  members: StructuredSnapshotMember[]
  workspace_changes: StructuredSnapshotWorkspaceChanges
  // Absent on reports generated before task blockers existed.
  blockers?: StructuredSnapshotBlocker[]
  // Absent when nobody submitted a Daily Update in the window (and on every
  // report from before migration 0049).
  daily_updates?: StructuredSnapshotDailyUpdate[]
}

export type SummaryMemberNarrative = {
  user_id: string
  name?: string
  narrative?: string
  note?: string
}

// Since migration 0042 the Daily Report narrative is prose: `overall_summary`
// holds ALL of it (paragraphs separated by a blank line) and the other three
// fields are empty. They stay on the type because a report stored before then
// filled them. Newer work-context reports may instead carry member narratives
// plus a separate workspace summary.
export type SummaryNarrative = {
  overall_summary: string
  members: SummaryMemberNarrative[]
  summary?: string
  format_version?: number
  workspace_changes_summary: string
  highlights: string[]
}

export type SummaryProviderStatusEvent = {
  type: string
  status: string
  message: string
  provider: string
}

export type SummaryGenerationMeta = {
  provider: string
  model: string
  generated_at: string
  usage: {
    prompt_tokens: number
    completion_tokens: number
    total_tokens: number
  }
  status_events: SummaryProviderStatusEvent[]
  used_fallback_template: boolean
  validation_warnings: string[]
}

export type DailyReportGenerationType = 'automatic' | 'manual'
export type DailyReportGenerationStatus = 'pending' | 'completed' | 'failed'

export type WorkspaceDailySummary = {
  id: string
  workspaceId: string
  reportStart: string
  reportEnd: string
  reportTimezone: string
  version: number
  structuredSnapshot: WorkspaceStructuredSnapshot
  narrative: SummaryNarrative
  meta: SummaryGenerationMeta
  generationType: DailyReportGenerationType
  generationStatus: DailyReportGenerationStatus
  generatedBy: string | null
  generatedAt: string
  regeneratedBy: string | null
  regeneratedAt: string | null
  createdAt: string
}

// One home for the preference keys: slackEventCategories.ts, which is also
// what the dispatcher reads them with. This file and SlackIntegrationCard.tsx
// each used to declare their own copy of the six keys from 0045 -- three
// lists, none of them checked against the others, which is how a preference
// key and the dispatcher can quietly stop agreeing.
export type { SlackNotificationSettings }

export type SlackStatusData = {
  connected: boolean
  connection_status?:
    | 'connected'
    | 'disconnected'
    | 'invalid_token'
    | 'channel_missing'
    | 'configuration_incomplete'
    | string
  id?: string
  slack_team_id?: string
  slack_team_name?: string
  channel_id?: string
  channel_name?: string
  notification_settings?: SlackNotificationSettings
  can_manage?: boolean
}

// ── Events ──────────────────────────────────────────────────────────────────
// supabase/migrations/20260926220000_workspace_events.sql. An event is a
// wall-clock time in an IANA timezone plus a small recurrence rule; the server
// works out the occurrences (see lib/events.ts for how the UI reads them).

// personal: private to its creator, wherever it was created. workspace: every
// member sees it; reminders go to its audience.
export type EventScope = 'personal' | 'workspace'
// A personal event is always 'self'.
export type EventAudience = 'self' | 'everyone' | 'selected'
export type EventRecurrence =
  'none' | 'daily' | 'weekdays' | 'weekly' | 'monthly'
// A cancelled event is kept (listed under Past) and never reminds again. For a
// recurring event this is the whole series.
export type EventStatus = 'scheduled' | 'cancelled'

export type WorkspaceEvent = {
  id: string
  workspaceId: string
  // The workspace it lives in -- differs from the page's own workspace for a
  // personal event listed on the Personal Workspace's Events page.
  workspaceName: string
  workspaceSlug: string
  workspaceType: WorkspaceType
  scope: EventScope
  createdBy: string | null
  title: string
  description: string | null
  // Local date ("2026-09-28") and time ("09:00:00") in `timezone`.
  startsOn: string
  startTime: string
  timezone: string
  durationMinutes: number | null
  recurrence: EventRecurrence
  // Minutes before each occurrence; 0 = at event time; empty = no reminder.
  reminderOffsets: number[]
  audience: EventAudience
  audienceUserIds: string[]
  dailyUpdatePrompt: boolean
  status: EventStatus
  cancelledAt: string | null
  // The next few occurrences after the moment it was fetched (ISO instants),
  // oldest first; empty once cancelled or over.
  upcomingOccurrences: string[]
  // The latest occurrence that had started when it was fetched.
  lastOccurrenceAt: string | null
  // The video call. Only whoever made the event and those it is for get the
  // link; the others are told that there is one.
  meetingUrl?: string | null
  hasMeeting?: boolean
  createdAt: string
  updatedAt: string
}
