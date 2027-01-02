import { beforeEach, describe, expect, it, vi } from 'vitest'
import { saveProposal } from '@/lib/ai/actions'
import type { Proposal } from '@/lib/ai/answer'

const mocks = vi.hoisted(() => ({
  row: null as Record<string, unknown> | null,
  rpc: vi.fn(),
  update: vi.fn(),
  updated: [{ id: 'a' }] as unknown[],
}))
vi.mock('@/hooks/useWorkspaceTaskActions', () => ({
  timerErrorMessage: (_: unknown, fallback: string) => fallback,
}))
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    rpc: mocks.rpc,
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: mocks.row, error: null }),
          is: async () => ({
            data: mocks.row?.task_collaborators ?? [],
            error: null,
          }),
        }),
      }),
      update: (change: unknown) => {
        mocks.update(change)
        return {
          eq: () => ({
            select: async () => ({ data: mocks.updated, error: null }),
          }),
        }
      },
    }),
  }),
}))

const on = (user_id: string, participation_status = 'queued') => ({
  user_id,
  participation_status,
})
const row = {
  id: 'a',
  title: 'Fix login',
  status: 'queued',
  priority: null,
  due_on: '2027-01-04',
  due_time: '09:00:00',
  assigned_to: 'me',
  task_collaborators: [on('me'), on('sara')],
}
const task = {
  id: 'a',
  title: 'Fix login',
  status: 'queued' as const,
  open: true,
  priority: null,
  dueOn: '2027-01-04',
  dueTime: '09:00:00',
  people: ['me', 'sara'],
}
const save = (proposal: Proposal) =>
  saveProposal(proposal, { workspaceId: 'ws', userId: 'me', newId: 'new' })
const date: Proposal = {
  kind: 'change_date',
  task,
  dueOn: '2027-01-05',
  dueTime: null,
}
const done = { done: { id: 'a', name: 'Fix login' } }

beforeEach(() => {
  vi.clearAllMocks()
  mocks.row = row
  mocks.updated = [{ id: 'a' }]
  mocks.rpc.mockResolvedValue({ error: null })
})

describe('saveProposal', () => {
  it('adds a task, and not twice', async () => {
    const add: Proposal = {
      kind: 'add_task',
      title: ' Call Sara ',
      dueOn: '2027-01-08',
      dueTime: null,
      remind: true,
      people: ['me'],
      priority: 'high',
      goalId: null,
      goals: [],
    }
    expect(await save(add)).toEqual({ done: { id: 'new', name: 'Call Sara' } })
    expect(mocks.rpc).toHaveBeenCalledWith(
      'create_workspace_task_with_collaborators',
      expect.objectContaining({
        p_id: 'new',
        p_title: 'Call Sara',
        p_user_ids: ['me'],
        p_due_on: '2027-01-08',
        p_reminder_offsets: [0],
      }),
    )
    mocks.rpc.mockResolvedValue({ error: { code: '23505' } })
    expect(await save(add)).toHaveProperty('done')
    await save({ ...add, dueOn: null, dueTime: '09:00' })
    expect(mocks.rpc.mock.lastCall![1]).toMatchObject({
      p_due_time: null,
      p_reminder_offsets: [],
    })
  })

  it('changes the date and leaves the time', async () => {
    expect(await save(date)).toEqual(done)
    expect(mocks.update).toHaveBeenCalledWith({ due_on: '2027-01-05' })
  })

  it('shows a task that changed since, without saving', async () => {
    mocks.row = { ...row, due_on: '2027-02-01' }
    expect(await save(date)).toMatchObject({
      changed: { dueOn: '2027-01-05', task: { dueOn: '2027-02-01' } },
    })
    expect(mocks.update).not.toHaveBeenCalled()
  })

  it('says when it may not, or there is nothing to change', async () => {
    mocks.updated = []
    expect(await save(date)).toEqual({
      error: 'You no longer have permission to do this.',
    })
    mocks.row = null
    expect(await save(date)).toEqual({ error: 'This task is no longer there.' })
    mocks.row = { ...row, status: 'completed' }
    expect(await save(date)).toHaveProperty('error')
  })

  it('assigns, and keeps who has finished their part', async () => {
    const assign: Proposal = { kind: 'assign', task, people: ['me', 'lee'] }
    mocks.row = {
      ...row,
      task_collaborators: [...row.task_collaborators, on('omar', 'completed')],
    }
    expect(await save(assign)).toEqual(done)
    expect(mocks.rpc).toHaveBeenCalledWith('set_workspace_task_collaborators', {
      p_task_id: 'a',
      p_user_ids: ['omar', 'me', 'lee'],
    })
    // Somebody else was put on it meanwhile: the same change, to those.
    mocks.row = {
      ...row,
      task_collaborators: [...row.task_collaborators, on('omar')],
    }
    expect(await save(assign)).toMatchObject({
      changed: { people: ['me', 'omar', 'lee'] },
    })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })

  it('finishes the part of who asks, unless it is blocked', async () => {
    const finish: Proposal = { kind: 'finish', task }
    expect(await save(finish)).toEqual(done)
    expect(mocks.rpc).toHaveBeenCalledWith('complete_workspace_task', {
      p_task_id: 'a',
      p_skip: false,
    })
    mocks.row = { ...row, status: 'blocked' }
    expect(await save(finish)).toEqual({
      error: expect.stringContaining('blocked'),
    })
    mocks.row = {
      ...row,
      task_collaborators: [on('me', 'completed'), on('sara')],
    }
    expect(await save(finish)).toEqual({
      error: 'You have finished your part of it already.',
    })
    expect(mocks.rpc).toHaveBeenCalledTimes(1)
  })
})
