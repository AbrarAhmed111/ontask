import { describe, expect, it } from 'vitest'
import { rowsToNotifications } from '@/lib/workspaceNotifications'
import { buildAlertsEmail } from './alertsEmail'

const row = (id: string, overrides = {}) => ({
  id,
  user_id: 'u',
  workspace_id: 'ws',
  event_id: null,
  goal_id: null,
  notification_type: 'assigned' as const,
  entity_type: 'task' as const,
  entity_id: 'task-1',
  title: 'Sara gave you a task',
  body: 'Write the copy',
  actor_id: null,
  read_at: null,
  created_at: '2026-01-01T10:00:00Z',
  metadata: null,
  workspaces: {
    slug: 'acme',
    type: 'shared' as const,
    name: 'Acme',
    accent: 'forest',
  },
  ...overrides,
})
const build = (rows: ReturnType<typeof row>[]) =>
  buildAlertsEmail({
    notifications: rowsToNotifications(rows),
    origin: 'https://ontask.test',
  })

describe('buildAlertsEmail', () => {
  it('says in the subject what one is about', () => {
    expect(build([row('n1')]).subject).toBe(
      'Sara gave you a task: Write the copy',
    )
    expect(build([row('n1'), row('n2')]).subject).toBe(
      '2 things are waiting for you in OnTask',
    )
  })

  it('leads to each one, and to the setting that turns the emails off', () => {
    const { html, text } = build([row('n1')])
    for (const part of [html, text]) {
      expect(part).toContain(
        'https://ontask.test/workspaces/acme?task=task-1#read=n1',
      )
      expect(part).toContain(
        'https://ontask.test/workspaces/personal-workspace/settings?notifications-settings',
      )
    }
  })

  it('shows what people typed as text only', () => {
    const { html, subject } = build([
      row('n1', { title: '<img src=x>\r\nBcc: a@b.test', body: '"><script>' }),
    ])
    expect(html).not.toContain('<img')
    expect(html).not.toContain('<script')
    expect(subject).not.toMatch(/[\r\n]/)
  })

  it('counts what it leaves out', () => {
    const { html, text } = build(
      Array.from({ length: 15 }, (_, i) => row(`n${i}`)),
    )
    expect(html.match(/#read=/g)).toHaveLength(12)
    expect(html).toContain('And 3 more in OnTask.')
    expect(text).toContain('And 3 more in OnTask.')
  })

  it('leads a client to their project, not into the workspace', () => {
    const { html } = build([
      row('n1', {
        entity_type: 'project',
        entity_id: 'p-1',
        workspaces: null,
      } as never),
    ])
    expect(html).toContain('https://ontask.test/projects/p-1#read=n1')
  })
})
