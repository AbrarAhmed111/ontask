import { beforeEach, describe, expect, it, vi } from 'vitest'

// Drafting an update: by the AI where it answers, in fixed sentences where not.

const mocks = vi.hoisted(() => ({
  facts: null as object | null,
  use: 'ok',
  callAi: vi.fn(),
}))
vi.mock('@/lib/ai/service', () => ({ callAiService: mocks.callAi }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
    rpc: async (name: string) => ({
      data: name === 'take_ai_use' ? mocks.use : mocks.facts,
      error: null,
    }),
  }),
}))

import { POST } from './route'

const draft = (projectId: unknown = 'p') =>
  POST(
    new Request('http://localhost/api/project-update', {
      method: 'POST',
      body: JSON.stringify({ projectId }),
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  mocks.use = 'ok'
  mocks.facts = {
    workspace_id: 'ws',
    name: 'Website',
    status: 'active',
    health: null,
    due_on: null,
    since: '2026-12-20T10:00:00Z',
    today: '2026-12-26',
    has_clients: true,
    total: 2,
    done: 1,
    finished_goals: [],
    finished: ['Fix login'],
    working: [],
    late: [],
    soon: [],
    blocked: [],
  }
  mocks.callAi.mockResolvedValue({ source: 'ai', text: 'We did [[t1]].' })
})

describe('POST /api/project-update', () => {
  it('gives plain text, with titles for references', async () => {
    expect(await (await draft()).json()).toEqual({
      text: 'We did “Fix login”.',
    })
    expect(mocks.callAi.mock.calls[0][1]).toMatchObject({
      refs: ['t1'],
      for_clients: true,
    })
  })

  it('has a draft without the AI too', async () => {
    mocks.callAi.mockResolvedValue(null)
    expect((await (await draft()).json()).text).toContain('“Fix login”')
  })

  it('goes no further without a Project, or with AI features off', async () => {
    mocks.use = 'off'
    expect((await draft()).status).toBe(403)
    mocks.facts = null
    expect((await draft()).status).toBe(404)
    expect((await draft(7)).status).toBe(400)
    expect(mocks.callAi).not.toHaveBeenCalled()
  })
})
