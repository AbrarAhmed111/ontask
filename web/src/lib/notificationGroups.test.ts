import { describe, expect, it } from 'vitest'
import {
  filterNotifications,
  freshArrivals,
  groupNotificationsByDay,
  notificationCategory,
} from '@/lib/notificationGroups'
import type { NotificationWithWorkspace } from '@/types/workspace'

const at = (iso: string, overrides: Partial<NotificationWithWorkspace> = {}) =>
  ({
    id: iso,
    userId: 'u',
    workspaceId: 'w',
    eventId: null,
    goalId: null,
    notificationType: 'assigned',
    entityType: 'task',
    entityId: null,
    title: 't',
    body: null,
    actorId: null,
    readAt: null,
    createdAt: iso,
    workspaceSlug: 's',
    workspaceName: 'W',
    workspaceType: 'shared',
    workspaceAccent: 'forest',
    ...overrides,
  }) as NotificationWithWorkspace

describe('groupNotificationsByDay', () => {
  it('splits by the viewer’s days and drops empty groups', () => {
    const now = new Date(2026, 10, 29, 15, 0)
    const groups = groupNotificationsByDay(
      [
        at(new Date(2026, 10, 29, 9).toISOString()),
        at(new Date(2026, 10, 28, 23).toISOString()),
        at(new Date(2026, 10, 1).toISOString()),
      ],
      now,
    )
    expect(groups.map(g => [g.label, g.notifications.length])).toEqual([
      ['Today', 1],
      ['Yesterday', 1],
      ['Older', 1],
    ])
  })
})

describe('filters and arrivals', () => {
  const now = Date.parse('2026-11-29T12:00:00Z')
  const list = [
    at('2026-11-29T11:59:30Z'),
    at('2026-11-29T11:00:00Z'),
    at('2026-11-29T11:59:40Z', { readAt: '2026-11-29T11:59:50Z' }),
  ]

  it('unread filter keeps only unread', () => {
    expect(filterNotifications(list, 'unread')).toHaveLength(2)
    expect(filterNotifications(list, 'all')).toHaveLength(3)
  })

  it('a fresh arrival is recent, unread and not seen yet', () => {
    expect(freshArrivals(list, new Set(), now).map(n => n.id)).toEqual([
      '2026-11-29T11:59:30Z',
    ])
    expect(freshArrivals(list, new Set(['2026-11-29T11:59:30Z']), now)).toEqual(
      [],
    )
  })

  it('every type has a category', () => {
    expect(notificationCategory('blocker_mention')).toBe('blocker')
    expect(notificationCategory('development_pr_merged')).toBe('code')
    expect(notificationCategory('weekly_report_ready')).toBe(
      notificationCategory('daily_report_ready'),
    )
    expect(notificationCategory('something_new')).toBe('task')
  })
})
