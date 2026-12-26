import { beforeEach, describe, expect, it, vi } from 'vitest'

// Who may have a summary written, from what, and what is kept of it. When one is
// due and who writes it is decided in the database:
// supabase/tests/20261231120000_ai.sql.

const mocks = vi.hoisted(() => ({
  user: { id: 'me' } as { id: string } | null,
  member: { workspace_id: 'ws' } as object | null,
  workspace: { ai_enabled: true } as { ai_enabled: boolean },
  row: null as Record<string, unknown> | null,
  claimed: true,
  facts: null as unknown,
  rpc: vi.fn(),
  saved: vi.fn(),
  callAi: vi.fn(),
}))
vi.mock('@/lib/ai/service', () => ({ callAiService: mocks.callAi }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
    from: (table: string) => {
      const query = {
        select: () => query,
        eq: () => query,
        match: () => query,
        maybeSingle: async () => ({
          data: table === 'workspace_members' ? mocks.member : mocks.row,
          error: null,
        }),
        single: async () => ({ data: mocks.workspace, error: null }),
      }
      return query
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    rpc: async (name: string, args: unknown) => {
      mocks.rpc(name, args)
      return {
        data: name === 'claim_workspace_brief' ? mocks.claimed : mocks.facts,
        error: null,
      }
    },
    from: () => ({
      update: (values: Record<string, unknown>) => ({
        match: async (where: unknown) => {
          mocks.saved(values, where)
          mocks.row = { ...mocks.row, ...values }
          return { error: null }
        },
      }),
    }),
  }),
}))

import { POST } from './route'

const facts = {
  workspace: 'Acme',
  shared: true,
  today: '2026-12-26',
  as_of: '2026-12-26T10:00:00Z',
  active: true,
  people: [{ id: 'sara', name: 'Sara Khan' }],
  finished_projects: [],
  finished_goals: [],
  worked_goals: [],
  finished_count: 1,
  finished_tasks: [
    { id: 'a', title: 'Write docs', people: ['sara'], goal: null },
  ],
  state: null,
}
const ask = (body: Record<string, unknown> = {}) =>
  POST(
    new Request('http://localhost/api/workspace-brief', {
      method: 'POST',
      body: JSON.stringify({
        workspaceId: 'ws',
        start: '2026-12-21',
        end: '2026-12-27',
        ...body,
      }),
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks, {
    user: { id: 'me' },
    member: { workspace_id: 'ws' },
    workspace: { ai_enabled: true },
    row: { claimed_at: 'now', generated_at: null },
    claimed: true,
    facts,
  })
  mocks.callAi.mockResolvedValue({
    source: 'ai',
    headline: 'Docs are done',
    summary: ['[[m1]] finished [[t1]].'],
    next: [],
  })
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

describe('POST /api/workspace-brief', () => {
  it('writes it with the AI and keeps references that last', async () => {
    const response = await ask()
    expect(response.status).toBe(200)
    expect(mocks.callAi).toHaveBeenCalledWith(
      '/api/brief',
      expect.objectContaining({
        refs: ['m1', 't1'],
        period: 'this week',
        personal: false,
        current: false,
      }),
      expect.any(Number),
    )
    expect(mocks.saved).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'ai',
        brief: {
          headline: 'Docs are done',
          summary: ['[[person:sara]] finished [[task:a]].'],
          next: [],
        },
        claimed_at: null,
        attempts: 0,
      }),
      { workspace_id: 'ws', start_on: '2026-12-21', end_on: '2026-12-27' },
    )
    expect(await response.json()).toMatchObject({ source: 'ai' })
  })

  it('uses its own sentences without an answer, or with AI features off', async () => {
    mocks.callAi.mockResolvedValue({ source: 'none' })
    expect(await (await ask()).json()).toMatchObject({
      source: 'rules',
      brief: { headline: '1 task finished' },
    })
    mocks.callAi.mockClear()
    mocks.workspace = { ai_enabled: false }
    expect(await (await ask()).json()).toMatchObject({ source: 'rules' })
    expect(mocks.callAi).not.toHaveBeenCalled()
  })

  it('gives what is there when none is due, and says so while one is written', async () => {
    mocks.claimed = false
    expect(await (await ask()).json()).toEqual({ pending: true })
    mocks.row = { generated_at: 'before', source: 'ai' }
    expect(await (await ask()).json()).toMatchObject({ source: 'ai' })
    expect(mocks.callAi).not.toHaveBeenCalled()
  })

  it('rewrites sooner when asked to', async () => {
    const age = () => mocks.rpc.mock.calls[0][1].p_max_age
    await ask()
    expect(age()).toBe('2 hours')
    mocks.rpc.mockClear()
    await ask({ refresh: true })
    expect(age()).toBe('10 minutes')
  })

  it('frees it for the next try when the facts fail', async () => {
    mocks.facts = null
    expect((await ask()).status).toBe(500)
    expect(mocks.saved).toHaveBeenCalledWith(
      { claimed_at: null },
      expect.anything(),
    )
  })

  it('shows the one before when writing a new one fails', async () => {
    mocks.facts = null
    mocks.row = { generated_at: 'before', source: 'ai' }
    const response = await ask({ refresh: true })
    expect(response.status).toBe(200)
    expect(await response.json()).toMatchObject({ generated_at: 'before' })
  })

  it('is for members only', async () => {
    mocks.member = null
    expect((await ask()).status).toBe(403)
    mocks.user = null
    expect((await ask()).status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it.each([
    [{ start: '2026-13-01' }],
    [{ start: '2026-12-28' }],
    [{ start: '2026-01-01' }],
    [{ workspaceId: 5 }],
  ])('refuses %j', async body => {
    expect((await ask(body)).status).toBe(400)
  })
})
