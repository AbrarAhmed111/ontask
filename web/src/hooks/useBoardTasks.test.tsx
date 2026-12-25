import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useBoardTasks } from '@/hooks/useBoardTasks'
import { clearAllCache } from '@/lib/cache/cacheStore'
import type {
  TaskCollaboratorRow,
  WorkspaceTaskRow,
} from '@/lib/tasks/workspaceMappers'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const ME = 'user-me'
const user = {
  id: ME,
  email: 'me@example.com',
  fullName: 'Me',
  avatarUrl: null,
}

const row = (
  id: string,
  overrides: Partial<WorkspaceTaskRow> = {},
): WorkspaceTaskRow => ({
  id,
  workspace_id: 'ws-1',
  parent_task_id: null,
  goal_id: null,
  created_by: ME,
  assigned_to: null,
  title: `Task ${id}`,
  planned_seconds: null,
  actual_seconds: 0,
  status: 'queued',
  progress_label: null,
  progress_percentage: null,
  started_at: null,
  completed_at: null,
  completed_cleared_at: null,
  ...overrides,
})
const part = (
  taskId: string,
  userId: string,
  status: TaskCollaboratorRow['participation_status'] = 'queued',
): TaskCollaboratorRow => ({
  id: `${taskId}:${userId}`,
  task_id: taskId,
  workspace_id: 'ws-1',
  user_id: userId,
  participation_status: status,
  started_at: status === 'working' ? '2026-12-25T10:00:00Z' : null,
  completed_at: null,
  removed_at: null,
})

beforeEach(async () => {
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
})
afterEach(() => vi.unstubAllGlobals())

const mount = async () => {
  const hook = renderHook(() => useBoardTasks('ws-1', user, []), {})
  await settle(8)
  return hook
}
const calls = (name: string) =>
  fakeSupabase.rpcCalls.filter(call => call.name === name)

describe('useBoardTasks', () => {
  it('holds the tasks in and out of Goals, and leaves out cleared ones', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      row('flat'),
      row('goal', { goal_id: 'g1' }),
      row('cleared', { completed_cleared_at: '2026-12-01T00:00:00Z' }),
    ])
    const { result, unmount } = await mount()
    expect(result.current.tasks.map(t => t.id)).toEqual(['flat', 'goal'])
    expect(result.current.ready).toBe(true)
    unmount()
  })

  it('asks for focus time only in lists where a task is shared', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      row('flat'),
      row('shared', { goal_id: 'g1' }),
      row('solo', { goal_id: 'g2' }),
    ])
    fakeSupabase.setRows('task_collaborators', [
      part('shared', ME),
      part('shared', 'sara'),
      part('solo', ME),
    ])
    fakeSupabase.onRpc('list_workspace_task_focus_totals', () => ({
      error: null,
      data: [{ task_id: 'shared', user_id: 'sara', focused_seconds: 90 }],
    }))
    const { result, unmount } = await mount()
    expect(
      calls('list_workspace_task_focus_totals').map(c => c.args.p_goal_id),
    ).toEqual(['g1'])
    expect(result.current.byId.get('shared')?.totalFocusSeconds).toBe(90)
    unmount()
  })

  it('names the unfinished tasks a task waits on', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      row('a', { goal_id: 'g', title: 'Contract' }),
      row('b', { goal_id: 'g', status: 'completed' }),
      row('c', { goal_id: 'g' }),
    ])
    fakeSupabase.setRows('task_dependencies', [
      {
        id: 'd1',
        workspace_id: 'ws-1',
        blocking_task_id: 'a',
        blocked_task_id: 'c',
      },
      {
        id: 'd2',
        workspace_id: 'ws-1',
        blocking_task_id: 'b',
        blocked_task_id: 'c',
      },
    ])
    const { result, unmount } = await mount()
    expect(result.current.waitingOn('c')).toEqual(['Contract'])
    expect(result.current.waitingOn('a')).toEqual([])
    unmount()
  })

  it('puts a task back in To do at once, and stops only my part', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      row('t', { status: 'working', started_at: '2026-12-25T10:00:00Z' }),
    ])
    fakeSupabase.setRows('task_collaborators', [
      part('t', ME, 'working'),
      part('t', 'sara', 'working'),
    ])
    const { result, unmount } = await mount()
    act(() => result.current.returnToQueue(result.current.tasks[0]))
    expect(calls('return_workspace_task_to_queue')).toEqual([
      { name: 'return_workspace_task_to_queue', args: { p_task_id: 't' } },
    ])
    const [task] = result.current.tasks
    expect(task.status).toBe('working')
    expect(task.collaborators?.map(c => c.participationStatus)).toEqual([
      'queued',
      'working',
    ])
    unmount()
  })

  it('puts the card back and says why when the server refuses', async () => {
    fakeSupabase.setRows('workspace_tasks', [row('t', { status: 'paused' })])
    fakeSupabase.setRows('task_collaborators', [part('t', ME, 'paused')])
    fakeSupabase.onRpc('return_workspace_task_to_queue', () => ({
      error: {
        code: '55000',
        message: 'this task is blocked -- resolve its blocker first',
      },
    }))
    const { result, unmount } = await mount()
    act(() => result.current.returnToQueue(result.current.tasks[0]))
    expect(result.current.tasks[0].status).toBe('queued')
    await settle()
    expect(result.current.tasks[0].status).toBe('paused')
    expect(result.current.error).toBe(
      'This task is blocked: resolve its blocker first',
    )
    unmount()
  })

  it('clears the finished tasks of each list they are in, once each', async () => {
    fakeSupabase.setRows('workspace_tasks', [
      row('a', { status: 'completed' }),
      row('b', { status: 'completed', goal_id: 'g1' }),
      row('c', { status: 'skipped', goal_id: 'g1' }),
      row('open', { goal_id: 'g2' }),
    ])
    const { result, unmount } = await mount()
    act(() =>
      result.current.clearDone(
        result.current.tasks.filter(t => t.status !== 'queued'),
      ),
    )
    expect(
      calls('clear_completed_workspace_tasks').map(c => c.args.p_goal_id),
    ).toEqual([null, 'g1'])
    expect(
      result.current.tasks.filter(t => t.completedClearedAt).map(t => t.id),
    ).toEqual(['a', 'b', 'c'])
    unmount()
  })

  it('follows live changes: a new task, a cleared one, a deleted one', async () => {
    fakeSupabase.setRows('workspace_tasks', [row('a'), row('b')])
    const { result, unmount } = await mount()
    act(() => {
      fakeSupabase.emit('workspace_tasks', {
        eventType: 'INSERT',
        new: row('c', { goal_id: 'g1' }),
      })
      fakeSupabase.emit('workspace_tasks', {
        eventType: 'UPDATE',
        new: row('a', {
          status: 'completed',
          completed_cleared_at: '2026-12-25T10:00:00Z',
        }),
      })
      fakeSupabase.emit('workspace_tasks', {
        eventType: 'DELETE',
        old: { id: 'b' },
      })
    })
    expect(result.current.tasks.map(t => t.id)).toEqual(['c'])
    unmount()
  })
})
