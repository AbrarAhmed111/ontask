import 'fake-indexeddb/auto'
import type { FormEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useMyWork } from '@/hooks/useMyWork'
import { clearAllCache } from '@/lib/cache/cacheStore'
import type { MyTaskWorkspace, MyWorkRow } from '@/lib/planning/myWork'
import { EMPTY_TASK_FORM } from '@/lib/tasks/taskForm'
import type { WorkspaceTaskRow } from '@/lib/tasks/workspaceMappers'
import type { WorkspaceTaskStatus } from '@/types/workspace'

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
const HOME: MyTaskWorkspace = {
  id: 'ws-home',
  name: 'Personal Workspace',
  slug: 'personal-workspace',
  type: 'personal',
  accent: 'forest',
  timezone: 'UTC',
}

const taskRow = (
  id: string,
  workspaceId: string,
  over: Partial<WorkspaceTaskRow> = {},
): WorkspaceTaskRow => ({
  id,
  workspace_id: workspaceId,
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
  ...over,
})
const person = (
  taskId: string,
  workspaceId: string,
  userId: string,
  status: WorkspaceTaskStatus = 'queued',
): MyWorkRow['people'][number] => ({
  id: `${taskId}:${userId}`,
  task_id: taskId,
  workspace_id: workspaceId,
  user_id: userId,
  participation_status: status,
  started_at: status === 'working' ? '2026-12-25T10:00:00Z' : null,
  completed_at: null,
  removed_at: null,
  full_name: userId === ME ? 'Me' : 'Sara',
  email: `${userId}@example.com`,
  avatar_url: null,
})
const mine = (
  id: string,
  over: Partial<MyWorkRow> = {},
  task: Partial<WorkspaceTaskRow> = {},
): MyWorkRow => ({
  task: taskRow(id, 'ws-acme', { assigned_to: ME, ...task }),
  workspace_name: 'Acme',
  workspace_slug: 'acme',
  workspace_type: 'shared',
  workspace_accent: 'ocean',
  workspace_timezone: 'Asia/Karachi',
  goal_name: null,
  parent_title: null,
  subtasks: 0,
  open_subtasks: 0,
  waiting_on: [],
  people: [person(id, 'ws-acme', ME)],
  labels: [],
  ...over,
})
const atHome = (id: string): MyWorkRow =>
  mine(
    id,
    {
      workspace_name: "Me's workspace",
      workspace_slug: 'me-1234',
      workspace_type: 'personal',
      people: [],
    },
    { workspace_id: HOME.id, assigned_to: null },
  )

let rows: MyWorkRow[] = []
beforeEach(async () => {
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
  rows = []
  fakeSupabase.onRpc('list_my_work', () => ({ data: rows, error: null }))
})
afterEach(() => vi.unstubAllGlobals())

const mount = async () => {
  const hook = renderHook(() => useMyWork(user, HOME, []), {})
  await settle(8)
  return hook
}
const calls = (name: string) =>
  fakeSupabase.rpcCalls.filter(call => call.name === name)
const ids = (hook: { current: ReturnType<typeof useMyWork> }) =>
  hook.current.items.map(({ task }) => task.id)

describe('useMyWork', () => {
  it('holds my tasks of every workspace, each with its own', async () => {
    rows = [
      mine('a', {
        goal_name: 'Launch',
        waiting_on: [{ id: 'z', title: 'Contract' }],
      }),
      atHome('b'),
    ]
    const { result, unmount } = await mount()
    expect(result.current.ready).toBe(true)
    const [a, b] = result.current.items
    expect(a).toMatchObject({
      goalName: 'Launch',
      waitingOn: [{ id: 'z', name: 'Contract' }],
      workspace: { name: 'Acme', slug: 'acme', timezone: 'Asia/Karachi' },
      people: [{ userId: ME, fullName: 'Me' }],
    })
    expect(a.task.collaborators).toHaveLength(1)
    // The Personal Workspace has one name and one address everywhere.
    expect(b.workspace).toMatchObject({
      name: 'Personal Workspace',
      slug: 'personal-workspace',
    })
    unmount()
  })

  it('takes a finished task off at once, and brings it back if refused', async () => {
    rows = [mine('a'), mine('b')]
    fakeSupabase.onRpc('complete_workspace_task', () => ({
      data: null,
      error: { message: 'this task is waiting', code: '55000' },
    }))
    const { result, unmount } = await mount()
    act(() => result.current.finishTask(result.current.items[0].task))
    expect(ids(result)).toEqual(['b'])
    await settle(4)
    expect(ids(result)).toEqual(['a', 'b'])
    expect(result.current.error).toBeTruthy()
    unmount()
  })

  it('takes a shared task off when only my part is finished', async () => {
    rows = [
      mine('a', {
        people: [
          person('a', 'ws-acme', ME),
          person('a', 'ws-acme', 'sara', 'working'),
        ],
      }),
    ]
    const { result, unmount } = await mount()
    act(() => result.current.finishTask(result.current.items[0].task))
    expect(ids(result)).toEqual([])
    expect(result.current.tasks[0].status).not.toBe('completed')
    unmount()
  })

  it('pauses my running task in another workspace when I start one', async () => {
    rows = [
      mine(
        'a',
        { people: [person('a', 'ws-acme', ME, 'working')] },
        { status: 'working', started_at: '2026-12-25T10:00:00Z' },
      ),
      atHome('b'),
    ]
    const { result, unmount } = await mount()
    act(() => result.current.startTask('b'))
    const byId = (id: string) =>
      result.current.items.find(({ task }) => task.id === id)?.task.status
    expect(byId('b')).toBe('working')
    expect(byId('a')).toBe('paused')
    expect(calls('start_workspace_task')).toHaveLength(1)
    unmount()
  })

  it("logs a change with the task's own workspace", async () => {
    rows = [mine('a')]
    const { result, unmount } = await mount()
    act(() => result.current.updateTask('a', { name: 'Renamed' }))
    await settle(4)
    expect(result.current.items[0].task.name).toBe('Renamed')
    const events = fakeSupabase.writes.filter(w => w.table === 'task_events')
    expect(events.length).toBeGreaterThan(0)
    for (const event of events)
      expect(JSON.stringify(event)).toContain('"workspace_id":"ws-acme"')
    unmount()
  })

  it('adds a task to the Personal Workspace', async () => {
    const { result, unmount } = await mount()
    act(() => {
      result.current.addTask({ preventDefault: () => {} } as FormEvent, {
        ...EMPTY_TASK_FORM,
        name: 'Buy milk',
      })
    })
    expect(result.current.items).toHaveLength(1)
    expect(result.current.items[0]).toMatchObject({
      task: { name: 'Buy milk', workspaceId: HOME.id },
      workspace: HOME,
    })
    unmount()
  })

  it('reads again only for changes that concern me', async () => {
    rows = [mine('a', { waiting_on: [{ id: 'z', title: 'Contract' }] })]
    const { unmount } = await mount()
    const wait = () =>
      act(async () => {
        await new Promise(resolve => setTimeout(resolve, 400))
      })
    const reads = async (table: string, row: Record<string, unknown>) => {
      const before = calls('list_my_work').length
      act(() =>
        fakeSupabase.emit(table, { eventType: 'UPDATE', new: row, old: {} }),
      )
      await wait()
      return calls('list_my_work').length - before
    }
    const other = taskRow('x', 'ws-acme') as unknown as Record<string, unknown>
    expect(await reads('workspace_tasks', other)).toBe(0)
    expect(await reads('workspace_tasks', { ...other, id: 'a' })).toBe(1)
    // What it waits for, a new subtask, and anything of my own.
    expect(await reads('workspace_tasks', { ...other, id: 'z' })).toBe(1)
    expect(
      await reads('workspace_tasks', { ...other, parent_task_id: 'a' }),
    ).toBe(1)
    expect(
      await reads('workspace_tasks', { ...other, workspace_id: HOME.id }),
    ).toBe(1)
    // Being put on a task, and someone else on one of mine.
    const part = person('x', 'ws-acme', ME)
    expect(await reads('task_collaborators', { ...part })).toBe(1)
    const sara = person('x', 'ws-acme', 'sara')
    expect(await reads('task_collaborators', { ...sara })).toBe(0)
    expect(await reads('task_collaborators', { ...sara, task_id: 'a' })).toBe(1)
    unmount()
  })

  it('says so when the database does not have it yet', async () => {
    fakeSupabase.onRpc('list_my_work', () => ({
      data: null,
      error: { message: 'Could not find the function', code: 'PGRST202' },
    }))
    const { result, unmount } = await mount()
    expect(result.current.available).toBe(false)
    expect(result.current.error).toBeNull()
    unmount()
  })
})
