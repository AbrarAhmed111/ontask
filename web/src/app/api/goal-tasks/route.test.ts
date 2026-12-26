import { beforeEach, describe, expect, it, vi } from 'vitest'

// What the AI is told about a Goal, and what comes of its answer.

const mocks = vi.hoisted(() => ({
  goal: null as object | null,
  use: 'ok',
  rpc: vi.fn(),
  callAi: vi.fn(),
}))
vi.mock('@/lib/ai/service', () => ({ callAiService: mocks.callAi }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
    from: () => {
      const query = {
        select: () => query,
        eq: () => query,
        order: () => query,
        maybeSingle: async () => ({ data: mocks.goal }),
        limit: async () => ({ data: [{ title: 'Write docs' }] }),
      }
      return query
    },
    rpc: async (name: string, args: unknown) => {
      mocks.rpc(name, args)
      return { data: mocks.use, error: null }
    },
  }),
}))

import { POST } from './route'

const suggest = (body: Record<string, unknown> = {}) =>
  POST(
    new Request('http://localhost/api/goal-tasks', {
      method: 'POST',
      body: JSON.stringify({ goalId: 'g', ...body }),
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  mocks.use = 'ok'
  mocks.goal = {
    workspace_id: 'ws',
    name: 'Launch',
    description: null,
    workspaces: { type: 'shared' },
    projects: { name: 'Website', description: 'For Bloom' },
    ideas: null,
  }
  mocks.callAi.mockResolvedValue({
    source: 'ai',
    tasks: [
      { title: ' Pick a date ', note: 'With sales', priority: 'high' },
      { title: 'Tell people', note: 5, priority: 'urgent' },
      { title: ' ' },
      null,
    ],
  })
})

describe('POST /api/goal-tasks', () => {
  it('tells what the Goal is part of and what is planned already', async () => {
    const response = await suggest({ wish: ' small steps ' })
    expect(mocks.rpc).toHaveBeenCalledWith('take_ai_use', {
      p_workspace_id: 'ws',
      p_kind: 'suggest',
    })
    expect(mocks.callAi.mock.calls[0].slice(0, 2)).toEqual([
      '/api/goal-tasks',
      {
        goal: 'Launch',
        description: '',
        background: 'It is part of the Project "Website". For Bloom',
        existing: ['Write docs'],
        wish: 'small steps',
        personal: false,
      },
    ])
    expect(await response.json()).toEqual({
      tasks: [
        { title: 'Pick a date', note: 'With sales', priority: 'high' },
        { title: 'Tell people', note: '', priority: null },
      ],
    })
  })

  it('goes no further without a Goal, or past the limit', async () => {
    mocks.goal = null
    expect((await suggest()).status).toBe(404)
    mocks.goal = { workspace_id: 'ws', name: 'Launch' }
    mocks.use = 'limit'
    expect((await suggest()).status).toBe(429)
    expect((await suggest({ wish: 'a'.repeat(301) })).status).toBe(400)
    expect(mocks.callAi).not.toHaveBeenCalled()
  })

  it('says so when nothing came back', async () => {
    mocks.callAi.mockResolvedValue({ source: 'none', tasks: [] })
    expect((await suggest()).status).toBe(502)
  })
})
