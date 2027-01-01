import {
  NotificationEntityType,
  NotificationType,
  NotificationWithWorkspace,
  WorkspaceType,
} from '@/types/workspace'
import {
  PERSONAL_WORKSPACE_NAME,
  PERSONAL_WORKSPACE_SLUG,
} from '@/lib/workspaces'
import { formatOccurrence } from '@/lib/events'

type EmbeddedWorkspace = {
  slug: string
  type: WorkspaceType
  name: string
  accent: string
}

export type NotificationRow = {
  id: string
  user_id: string
  workspace_id: string
  event_id: string | null
  goal_id: string | null
  notification_type: NotificationType
  entity_type: NotificationEntityType
  entity_id: string | null
  title: string
  body: string | null
  actor_id: string | null
  read_at: string | null
  created_at: string
  // Absent until the Events migration is applied.
  metadata?: Record<string, unknown> | null
  // Embedded via the workspaces(id) FK. Routing is entirely slug-based (never
  // workspace_id), so the slug is what a notification deep-links with; a
  // personal workspace is addressed by its alias, not its stored slug.
  workspaces: EmbeddedWorkspace | EmbeddedWorkspace[] | null
}

// Where a notification leads. Always its workspace; for one about a task, also
// that task, so the page can bring it into view (and open the Goal it's in);
// for a Daily Update mention, the Daily Updates page; for GitHub progress on a
// Development Task, that task opened in the Overview's Development section; for
// a change in what this person may do, where the workspace says what that is;
// for the weekly report, the Reports page at that week.
// Routing is slug-based -- the notification's workspaceSlug is already the
// personal alias for a personal workspace.
const ACCESS_TYPES = ['role_changed', 'access_changed', 'ownership_received']

export function notificationHref(
  notification: Pick<
    NotificationWithWorkspace,
    'workspaceSlug' | 'entityType' | 'entityId'
  > &
    Partial<Pick<NotificationWithWorkspace, 'notificationType' | 'metadata'>>,
): string {
  const base = `/workspaces/${notification.workspaceSlug}`
  // Being tagged in a Daily Update leads to the Daily Updates page.
  if (notification.entityType === 'daily_update') return `${base}/daily-updates`
  // An event opens on its workspace's Events page. A deleted one isn't in the
  // list any more, so the page simply shows the list.
  if (notification.entityType === 'event')
    return notification.entityId
      ? `${base}/events?event=${encodeURIComponent(notification.entityId)}`
      : `${base}/events`
  if (notification.entityType === 'conversation' && notification.entityId) {
    const { messageId, projectId } = notification.metadata ?? {}
    // One that is about a certain message goes to it.
    const isAboutOne =
      notification.notificationType === 'message_mention' ||
      notification.notificationType === 'message_reply'
    const query = `?c=${encodeURIComponent(notification.entityId)}${
      isAboutOne && typeof messageId === 'string'
        ? `&m=${encodeURIComponent(messageId)}`
        : ''
    }`
    // A client has no way into the workspace; they read it with their project.
    return notification.workspaceSlug || typeof projectId !== 'string'
      ? `${base}/messages${query}`
      : `/projects/${encodeURIComponent(projectId)}/messages${query}`
  }
  if (notification.entityType === 'project' && notification.entityId) {
    const project = `projects/${encodeURIComponent(notification.entityId)}`
    // A client has no way into the workspace; their page is their own.
    return notification.workspaceSlug ? `${base}/${project}` : `/${project}`
  }
  if (notification.notificationType === 'weekly_report_ready') {
    const week = notification.metadata?.week
    return typeof week === 'string'
      ? `${base}/reports?week=${encodeURIComponent(week)}`
      : `${base}/reports`
  }
  if (
    notification.notificationType &&
    ACCESS_TYPES.includes(notification.notificationType)
  )
    return `${base}/settings?team-settings`
  if (
    notification.notificationType?.startsWith('development_') &&
    notification.entityId
  ) {
    return `${base}?devtask=${encodeURIComponent(notification.entityId)}`
  }
  return notification.entityType === 'task' && notification.entityId
    ? `${base}?task=${encodeURIComponent(notification.entityId)}`
    : base
}

const fromRow = (row: NotificationRow) => ({
  id: row.id,
  userId: row.user_id,
  workspaceId: row.workspace_id,
  eventId: row.event_id,
  goalId: row.goal_id,
  notificationType: row.notification_type,
  entityType: row.entity_type,
  entityId: row.entity_id,
  title: row.title,
  body: row.body,
  actorId: row.actor_id,
  readAt: row.read_at,
  createdAt: row.created_at,
  metadata: row.metadata ?? null,
})

// null when the embed didn't resolve. The notifications policy requires
// current membership of the workspace (0034), and so does the workspaces
// policy the embed goes through -- so an unresolved workspace means the user
// isn't authorised to see it. Failing closed beats rendering a notification
// that can't say where it came from. The one exception is a client of a project,
// who is in no workspace: what they get is about their project only.
export function rowToNotification(
  row: NotificationRow,
): NotificationWithWorkspace | null {
  const workspace = Array.isArray(row.workspaces)
    ? row.workspaces[0]
    : row.workspaces
  const isForClient =
    row.entity_type === 'project' ||
    (row.entity_type === 'conversation' &&
      typeof row.metadata?.projectId === 'string')
  if (!workspace && !isForClient) return null
  if (!workspace)
    return {
      ...fromRow(row),
      workspaceSlug: '',
      workspaceName: 'Shared with you',
      workspaceType: 'shared',
      workspaceAccent: 'forest',
    }
  const personal = workspace.type === 'personal'
  return {
    ...fromRow(row),
    workspaceSlug: personal ? PERSONAL_WORKSPACE_SLUG : workspace.slug,
    workspaceName: personal ? PERSONAL_WORKSPACE_NAME : workspace.name,
    workspaceType: workspace.type,
    workspaceAccent: workspace.accent,
  }
}

const EVENT_REMINDER_TYPES = new Set([
  'event_reminder',
  'personal_event_reminder',
])

// What a notification says under its title. An event reminder is re-worded
// from its occurrence instant at read time -- "Today · 9:00 AM" stays true
// however long it waits in the bell -- on the event's own clock; everything
// else shows the body it was written with.
export function notificationBody(
  notification: Pick<
    NotificationWithWorkspace,
    'notificationType' | 'body' | 'metadata'
  >,
  now: number = Date.now(),
): string | null {
  const meta = notification.metadata
  const occurrenceAt =
    typeof meta?.occurrenceAt === 'string' ? meta.occurrenceAt : null
  const timezone = typeof meta?.timezone === 'string' ? meta.timezone : null
  if (
    !EVENT_REMINDER_TYPES.has(notification.notificationType) ||
    !occurrenceAt ||
    !timezone ||
    Number.isNaN(Date.parse(occurrenceAt))
  )
    return notification.body
  const label =
    notification.notificationType === 'personal_event_reminder'
      ? 'Personal Event'
      : 'Workspace Event'
  const when = formatOccurrence(
    new Date(occurrenceAt).toISOString(),
    timezone,
    now,
  )
  return meta?.dailyUpdatePrompt === true
    ? `${label} · ${when}\nMake sure your Daily Update is ready.`
    : `${label} · ${when}`
}

// A second action a notification offers besides opening it, if any.
export function notificationAction(
  notification: Pick<
    NotificationWithWorkspace,
    'notificationType' | 'metadata' | 'workspaceSlug' | 'workspaceType'
  >,
): { label: string; href: string } | null {
  if (
    notification.notificationType === 'event_reminder' &&
    notification.metadata?.dailyUpdatePrompt === true &&
    notification.workspaceType === 'shared'
  )
    return {
      label: 'Write Daily Update',
      href: `/workspaces/${notification.workspaceSlug}/daily-updates`,
    }
  return null
}

export function rowsToNotifications(
  rows: NotificationRow[],
): NotificationWithWorkspace[] {
  return rows.flatMap(row => {
    const notification = rowToNotification(row)
    return notification ? [notification] : []
  })
}

// Which notifications a bell shows:
//   personal -> everything the user can see: their Personal Workspace's plus
//               every shared workspace they belong to
//   shared   -> only that one workspace's -- never another shared workspace's
export type NotificationScope =
  { kind: 'personal' } | { kind: 'shared'; workspaceId: string }

// null while a shared workspace's id hasn't resolved from its slug yet --
// there's nothing safe to show until it has.
export function notificationScopeFor({
  workspaceId,
  isPersonal,
}: {
  workspaceId: string
  isPersonal: boolean
}): NotificationScope | null {
  if (isPersonal) return { kind: 'personal' }
  return workspaceId ? { kind: 'shared', workspaceId } : null
}

export function isInScope(
  notification: Pick<NotificationWithWorkspace, 'workspaceId'>,
  scope: NotificationScope,
): boolean {
  return (
    scope.kind === 'personal' || notification.workspaceId === scope.workspaceId
  )
}

// The card on the workspaces page that leads to a notification: 'personal', or
// the id of a shared workspace or of a project shared with a client.
export const PERSONAL_PLACE = 'personal'

// The ids of these notifications by the card that leads to them.
export function notificationsByPlace(
  rows: NotificationRow[],
): Record<string, string[]> {
  const places: Record<string, string[]> = {}
  for (const notification of rowsToNotifications(rows)) {
    const { workspaceSlug, entityType, entityId, metadata } = notification
    const place =
      notification.workspaceType === 'personal'
        ? PERSONAL_PLACE
        : workspaceSlug
          ? notification.workspaceId
          : // A client, who is in no workspace.
            entityType === 'project'
            ? entityId
            : (metadata?.projectId as string)
    if (place) (places[place] ??= []).push(notification.id)
  }
  return places
}

export type NotificationGroup = {
  workspaceId: string
  name: string
  type: WorkspaceType
  accent: string
  unreadCount: number
  notifications: NotificationWithWorkspace[]
}

const newestFirst = (
  a: Pick<NotificationWithWorkspace, 'createdAt'>,
  b: Pick<NotificationWithWorkspace, 'createdAt'>,
) => Date.parse(b.createdAt) - Date.parse(a.createdAt)

// One group per workspace for the Personal Workspace's combined panel: the
// Personal Workspace first, then shared workspaces by their most recent
// notification. Workspaces with nothing to show get no group.
export function groupNotificationsByWorkspace(
  notifications: NotificationWithWorkspace[],
): NotificationGroup[] {
  const groups = new Map<string, NotificationGroup>()
  for (const notification of notifications) {
    let group = groups.get(notification.workspaceId)
    if (!group) {
      group = {
        workspaceId: notification.workspaceId,
        name: notification.workspaceName,
        type: notification.workspaceType,
        accent: notification.workspaceAccent,
        unreadCount: 0,
        notifications: [],
      }
      groups.set(notification.workspaceId, group)
    }
    group.notifications.push(notification)
    if (!notification.readAt) group.unreadCount += 1
  }

  const result = [...groups.values()]
  for (const group of result) group.notifications.sort(newestFirst)
  return result.sort((a, b) => {
    if (a.type !== b.type) return a.type === 'personal' ? -1 : 1
    return newestFirst(a.notifications[0], b.notifications[0])
  })
}
