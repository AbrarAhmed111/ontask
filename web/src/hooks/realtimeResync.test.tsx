import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useLatestLiveComments } from '@/hooks/useLatestLiveComments'
import { useWorkspaceActiveTasks } from '@/hooks/useWorkspaceActiveTasks'
import { useWorkspaceGithub } from '@/hooks/useWorkspaceGithub'
import { useWorkspaceReport } from '@/hooks/useWorkspaceReport'
import { useWorkspaceSummary } from '@/hooks/useWorkspaceSummary'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import type { ReportRange } from '@/lib/reports/report'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const user = {
  id: 'me',
  email: 'me@example.com',
  fullName: 'Me',
  avatarUrl: null,
}

// Realtime does not replay what it missed, so each of these must read again
// when a failed channel recovers.
const screens: [string, () => unknown, () => number][] = [
  [
    'daily report',
    () => useWorkspaceSummary('ws', user, 'UTC', '18:00'),
    () => readsOf('workspace_daily_summaries'),
  ],
  [
    'GitHub connection',
    () => useWorkspaceGithub('ws', 'me', true),
    () => readsOf('workspace_github_connections'),
  ],
  [
    'AI comments',
    () => useLatestLiveComments('ws', true),
    () => readsOf('workspace_live_comments'),
  ],
  [
    "teammates' current tasks",
    () => useWorkspaceActiveTasks('ws', user),
    () => readsOf('workspace_tasks'),
  ],
  [
    'finished-range report',
    () => useWorkspaceReport('ws', range, true),
    () =>
      fakeSupabase.rpcCalls.filter(
        c => c.name === 'get_workspace_activity_report',
      ).length,
  ],
]
const range = {
  period: 'day',
  start: '2026-01-01T00:00:00Z',
  end: '2026-01-02T00:00:00Z',
  timeZone: 'UTC',
} as unknown as ReportRange

const readsOf = (table: string) =>
  fakeSupabase.reads.filter(r => r.table === table).length

beforeEach(() => {
  fakeSupabase.reset()
  stubBrowser()
})
afterEach(() => vi.unstubAllGlobals())

describe('reload after realtime recovers', () => {
  it.each(screens)('%s', async (_name, useScreen, reads) => {
    const hook = renderHook(useScreen, undefined)
    await settle()
    const before = reads()
    expect(before).toBeGreaterThan(0)

    const channel = trackChannelStatus('test')
    act(() => channel('CHANNEL_ERROR'))
    act(() => channel('SUBSCRIBED'))
    await settle()
    expect(reads()).toBe(before + 1)

    hook.unmount()
    act(() => channel('CLOSED'))
  })

  it('keeps showing current tasks when the reload fails', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      {
        id: 't1',
        workspace_id: 'ws',
        assigned_to: 'me',
        status: 'working',
        title: 'Task',
        planned_seconds: 60,
        actual_seconds: 0,
      },
    ])
    const hook = renderHook(
      () => useWorkspaceActiveTasks('ws', user),
      undefined,
    )
    await settle()
    expect(hook.result.current.size).toBe(1)

    fakeSupabase.failReads('workspace_tasks', true)
    const channel = trackChannelStatus('test')
    act(() => channel('CHANNEL_ERROR'))
    act(() => channel('SUBSCRIBED'))
    await settle()
    expect(hook.result.current.size).toBe(1)
    hook.unmount()
    act(() => channel('CLOSED'))
  })
})
