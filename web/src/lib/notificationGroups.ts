import type {
  NotificationType,
  NotificationWithWorkspace,
} from '@/types/workspace'

// How the notification panel sorts and labels what it shows: by day (Today,
// Yesterday, Earlier this week, Older) and by what kind of thing happened, so
// a busy list can be scanned at a glance.

export type NotificationDayGroup = {
  label: 'Today' | 'Yesterday' | 'Earlier this week' | 'Older'
  notifications: NotificationWithWorkspace[]
}

function startOfLocalDay(date: Date) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

// The viewer's own calendar days (a notification list is personal). Order
// inside each group is kept as given (newest first).
export function groupNotificationsByDay(
  notifications: NotificationWithWorkspace[],
  now = new Date(),
): NotificationDayGroup[] {
  const today = startOfLocalDay(now)
  const yesterday = today - 86_400_000
  const weekAgo = today - 6 * 86_400_000
  const groups: NotificationDayGroup[] = [
    { label: 'Today', notifications: [] },
    { label: 'Yesterday', notifications: [] },
    { label: 'Earlier this week', notifications: [] },
    { label: 'Older', notifications: [] },
  ]
  for (const notification of notifications) {
    const at = new Date(notification.createdAt).getTime()
    const index = at >= today ? 0 : at >= yesterday ? 1 : at >= weekAgo ? 2 : 3
    groups[index].notifications.push(notification)
  }
  return groups.filter(group => group.notifications.length > 0)
}

export type NotificationCategory =
  | 'task'
  | 'done'
  | 'blocker'
  | 'people'
  | 'mention'
  | 'report'
  | 'code'
  | 'event'
  | 'alert'

const CATEGORY: Record<NotificationType, NotificationCategory> = {
  assigned: 'task',
  reassigned: 'task',
  reopened: 'task',
  note_added: 'mention',
  note_mention: 'mention',
  completed: 'done',
  goal_completed: 'done',
  task_unblocked: 'done',
  blocker_resolved: 'done',
  blocker_mention: 'blocker',
  invitation_accepted: 'people',
  invitation_rejected: 'people',
  member_joined: 'people',
  member_removed: 'people',
  role_changed: 'people',
  access_changed: 'people',
  ownership_received: 'people',
  project_added: 'people',
  project_client_joined: 'people',
  project_update: 'report',
  project_comment: 'mention',
  approval_requested: 'task',
  approval_answered: 'done',
  message_received: 'mention',
  message_mention: 'mention',
  message_reply: 'mention',
  conversation_added: 'people',
  daily_update_mention: 'mention',
  daily_report_ready: 'report',
  weekly_report_ready: 'report',
  development_branch_detected: 'code',
  development_pr_opened: 'code',
  development_pr_merged: 'code',
  development_needs_attention: 'alert',
  timer_stopped: 'alert',
  event_reminder: 'event',
  personal_event_reminder: 'event',
  event_updated: 'event',
  event_cancelled: 'event',
  task_due_reminder: 'task',
  task_overdue: 'alert',
}

export function notificationCategory(
  type: string | null | undefined,
): NotificationCategory {
  return (type && CATEGORY[type as NotificationType]) || 'task'
}

export type NotificationFilter = 'all' | 'unread'

export function filterNotifications(
  notifications: NotificationWithWorkspace[],
  filter: NotificationFilter,
) {
  return filter === 'unread'
    ? notifications.filter(notification => !notification.readAt)
    : notifications
}

// Notifications that just arrived and deserve an in-app toast: unread, not
// seen before by this tab, and recent (a reconnect replaying old rows, or the
// first load, never toasts).
export function freshArrivals(
  notifications: NotificationWithWorkspace[],
  alreadySeen: Set<string>,
  now = Date.now(),
  maxAgeMs = 60_000,
) {
  return notifications.filter(
    notification =>
      !notification.readAt &&
      !alreadySeen.has(notification.id) &&
      now - new Date(notification.createdAt).getTime() < maxAgeMs,
  )
}
