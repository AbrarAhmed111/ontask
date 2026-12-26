import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// What the route does with what is due. What is due, and that it is announced
// once, is decided in the database: supabase/tests/20261231120000_ai.sql.

const mocks = vi.hoisted(() => ({
  due: [] as object[],
  workspaces: [] as object[],
  announce: vi.fn(),
  generate: vi.fn(),
}))
vi.mock('@/lib/ai/generateBrief', () => ({ generateBrief: mocks.generate }))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    rpc: async (name: string, args: { p_workspace_id: string }) =>
      name === 'weekly_reports_due'
        ? { data: mocks.due, error: null }
        : { data: mocks.announce(args), error: null },
    from: () => ({
      select: () => ({
        in: async () => ({ data: mocks.workspaces, error: null }),
      }),
    }),
  }),
}))

import { POST } from './route'

const call = (secret = 'right') =>
  POST(
    new Request('http://localhost/api/cron/weekly-reports', {
      method: 'POST',
      headers: { 'x-cron-secret': secret },
    }),
  )
const week = { start_on: '2026-12-21', end_on: '2026-12-27' }

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', 'right')
  vi.clearAllMocks()
  mocks.due = [
    { workspace_id: 'a', ...week },
    { workspace_id: 'b', ...week },
  ]
  mocks.workspaces = [
    { id: 'a', ai_enabled: true },
    { id: 'b', ai_enabled: false },
  ]
  mocks.announce.mockReturnValue(true)
  mocks.generate.mockResolvedValue(true)
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => vi.unstubAllEnvs())

describe('POST /api/cron/weekly-reports', () => {
  it('writes each report that is due and tells the members', async () => {
    expect(await (await call()).json()).toEqual({ due: 2, announced: 2 })
    expect(mocks.generate.mock.calls.map(([, options]) => options)).toEqual([
      expect.objectContaining({
        workspaceId: 'a',
        start: '2026-12-21',
        end: '2026-12-27',
        maxAge: '0 seconds',
        ai: true,
      }),
      expect.objectContaining({ workspaceId: 'b', ai: false }),
    ])
    expect(mocks.announce).toHaveBeenCalledWith({
      p_workspace_id: 'a',
      p_start: '2026-12-21',
    })
  })

  it('goes on when one fails', async () => {
    mocks.generate.mockRejectedValueOnce(new Error('no'))
    expect(await (await call()).json()).toEqual({ due: 2, announced: 1 })
    expect(mocks.announce).toHaveBeenCalledTimes(1)
  })

  it('needs the secret', async () => {
    expect((await call('wrong')).status).toBe(401)
    vi.stubEnv('CRON_SECRET', '')
    expect((await call('')).status).toBe(500)
    expect(mocks.generate).not.toHaveBeenCalled()
  })
})
