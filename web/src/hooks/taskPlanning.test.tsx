import 'fake-indexeddb/auto'
import { FormEvent } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useTaskViews } from '@/hooks/useTaskViews'
import { useWorkspaceLabels } from '@/hooks/useWorkspaceLabels'
import { useWorkspaceTasks } from '@/hooks/useWorkspaceTasks'
import { clearAllCache } from '@/lib/cache/cacheStore'
import { NO_FILTERS } from '@/lib/tasks/taskFilters'
import { EMPTY_TASK_FORM } from '@/lib/tasks/taskForm'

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

const labelRow = (id: string, name: string, color = 'blue') => ({
  id,
  workspace_id: 'ws-1',
  name,
  color,
  created_by: ME,
  created_at: '2026-12-24T00:00:00Z',
})

beforeEach(async () => {
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
})
afterEach(() => vi.unstubAllGlobals())

describe('useWorkspaceLabels', () => {
  const mount = () => renderHook(() => useWorkspaceLabels('ws-1', ME), {})

  it('lists them by name and follows live changes', async () => {
    fakeSupabase.setRows('workspace_labels', [
      labelRow('2', 'ops'),
      labelRow('1', 'Bug'),
    ])
    const { result } = mount()
    await settle()
    expect(result.current.labels.map(l => l.name)).toEqual(['Bug', 'ops'])

    fakeSupabase.setRows('workspace_labels', [labelRow('1', 'Defect')])
    await act(async () => fakeSupabase.emit('workspace_labels', {}))
    await settle()
    expect(result.current.labels.map(l => l.name)).toEqual(['Defect'])
  })

  it('is unavailable, not broken, before its migration is applied', async () => {
    fakeSupabase.failReads('workspace_labels', true)
    const { result } = mount()
    await settle()
    expect(result.current.available).toBe(false)
    expect(result.current.labels).toEqual([])
  })

  it('creates one with a colour not in use, and refuses a taken name', async () => {
    fakeSupabase.setRows('workspace_labels', [labelRow('1', 'Bug', 'blue')])
    const { result } = mount()
    await settle()

    await act(async () => {
      expect(await result.current.createLabel(' bug ')).toEqual({
        ok: false,
        error: 'There is already a label called “bug”.',
      })
    })
    expect(fakeSupabase.writes).toEqual([])

    await act(async () => {
      expect(await result.current.createLabel(' Copy ')).toMatchObject({
        ok: true,
        label: { name: 'Copy', color: 'green' },
      })
    })
    expect(result.current.labels.map(l => l.name)).toEqual(['Bug', 'Copy'])
  })

  it('says so when someone created the same name first', async () => {
    const { result } = mount()
    await settle()
    fakeSupabase.failWrites('workspace_labels', { code: '23505', message: '' })
    await act(async () => {
      expect(await result.current.createLabel('Bug')).toEqual({
        ok: false,
        error: 'Someone just created that label.',
      })
    })
  })

  it('reports a delete the server refused', async () => {
    fakeSupabase.setRows('workspace_labels', [labelRow('1', 'Bug')])
    const { result } = mount()
    await settle()
    // Row-level security: no error, no rows.
    fakeSupabase.setRows('workspace_labels', [])
    await act(async () => {
      expect(await result.current.deleteLabel('1')).toBe(
        "Couldn't delete the label.",
      )
    })
    expect(result.current.labels).toHaveLength(1)
  })
})

describe('useTaskViews', () => {
  it('reads stored filters defensively and saves new ones', async () => {
    fakeSupabase.setRows('task_views', [
      {
        id: 'v1',
        workspace_id: 'ws-1',
        created_by: ME,
        name: 'Old',
        filters: { due: 'today', priorities: ['someday'] },
        shared: true,
        created_at: '',
      },
    ])
    const { result } = renderHook(() => useTaskViews('ws-1', ME), {})
    await settle()
    expect(result.current.views[0].filters).toEqual({
      ...NO_FILTERS,
      due: 'today',
    })

    const filters = { ...NO_FILTERS, search: 'login' }
    await act(async () => {
      expect(await result.current.saveView(' Login ', filters, false)).toBe(
        true,
      )
    })
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'task_views',
        op: 'insert',
        value: {
          workspace_id: 'ws-1',
          created_by: ME,
          name: 'Login',
          filters,
          shared: false,
        },
      },
    ])
    expect(result.current.views.map(v => v.name)).toEqual(['Login', 'Old'])
  })
})

describe('saving a task’s plan', () => {
  const submit = { preventDefault: () => {} } as FormEvent
  const mount = async () => {
    const hook = renderHook(() => useWorkspaceTasks('ws-1', user, []), {})
    await settle()
    return hook
  }
  const row = {
    id: 't1',
    workspace_id: 'ws-1',
    parent_task_id: null,
    goal_id: null,
    created_by: ME,
    assigned_to: null,
    title: 'Pay rent',
    planned_seconds: null,
    actual_seconds: 0,
    status: 'queued',
    progress_label: null,
    progress_percentage: null,
    started_at: null,
    completed_at: null,
    due_on: '2026-12-31',
    due_time: '15:00:00',
    reminder_offsets: [0],
    recurrence: 'monthly',
    label_ids: ['l1'],
  }
  const created = () =>
    fakeSupabase.rpcCalls.find(
      call => call.name === 'create_workspace_task_with_collaborators',
    )!.args

  it('reads it from the row', async () => {
    fakeSupabase.setRows('workspace_tasks', [row])
    const { result } = await mount()
    expect(result.current.tasks[0]).toMatchObject({
      dueOn: '2026-12-31',
      dueTime: '15:00',
      reminderOffsets: [0],
      recurrence: 'monthly',
      labelIds: ['l1'],
    })
  })

  it('leaves the new arguments out of a plain task', async () => {
    const { result } = await mount()
    act(
      () =>
        void result.current.addTask(submit, { ...EMPTY_TASK_FORM, name: 'x' }),
    )
    expect(Object.keys(created())).not.toContain('p_due_on')
    expect(Object.keys(created())).toHaveLength(11)
  })

  it('sends all of them for a planned one', async () => {
    const { result } = await mount()
    act(
      () =>
        void result.current.addTask(submit, {
          ...EMPTY_TASK_FORM,
          name: 'x',
          priority: 'high',
          dueOn: '2026-12-28',
          reminderOffsets: [1440, 0, 15],
          recurrence: 'weekly',
          labelIds: ['l1'],
        }),
    )
    expect(created()).toMatchObject({
      p_priority: 'high',
      p_label_ids: ['l1'],
      p_due_on: '2026-12-28',
      p_due_time: null,
      p_reminder_offsets: [0, 1440],
      p_recurrence: 'weekly',
    })
    expect(result.current.tasks.at(-1)).toMatchObject({
      priority: 'high',
      dueOn: '2026-12-28',
    })
  })

  it('puts a due date back when saving it fails', async () => {
    fakeSupabase.setRows('workspace_tasks', [row])
    const { result } = await mount()
    fakeSupabase.failWrites('workspace_tasks', { message: 'offline' })
    act(() => result.current.updateTask('t1', { dueOn: '2027-01-15' }))
    expect(result.current.tasks[0].dueOn).toBe('2027-01-15')
    await settle()
    expect(result.current.tasks[0].dueOn).toBe('2026-12-31')
    expect(result.current.error).toBe("Couldn't save your changes.")
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'workspace_tasks',
        op: 'update',
        value: { due_on: '2027-01-15' },
      },
    ])
  })
})
