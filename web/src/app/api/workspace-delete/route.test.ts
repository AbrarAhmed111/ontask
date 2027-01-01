import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  user: null as { id: string } | null,
  rpc: vi.fn(),
  remove: vi.fn(),
}))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: mocks.user } }) },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    rpc: mocks.rpc,
    storage: {
      from: (bucket: string) => ({
        remove: (paths: string[]) => mocks.remove(bucket, paths),
      }),
    },
  }),
}))

import { POST } from './route'

const send = (body: unknown) =>
  POST(
    new Request('http://localhost/api/workspace-delete', {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  )

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.user = { id: 'me' }
  mocks.rpc.mockResolvedValue({ data: [], error: null })
  mocks.remove.mockResolvedValue({ error: null })
})

describe('POST /api/workspace-delete', () => {
  it('deletes for whoever is signed in, whatever the request says', async () => {
    const response = await send({ workspaceId: 'w1', userId: 'owner' })
    expect(response.status).toBe(200)
    expect(mocks.rpc).toHaveBeenCalledWith('delete_workspace', {
      p_workspace_id: 'w1',
      p_user_id: 'me',
    })
  })

  it('does nothing without a session or a workspace', async () => {
    expect((await send({})).status).toBe(400)
    mocks.user = null
    expect((await send({ workspaceId: 'w1' })).status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('touches no file when the database refuses or fails', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '42501' } })
    expect((await send({ workspaceId: 'w1' })).status).toBe(403)
    mocks.rpc.mockResolvedValue({ data: null, error: { code: '57014' } })
    expect((await send({ workspaceId: 'w1' })).status).toBe(500)
    expect(mocks.remove).not.toHaveBeenCalled()
  })

  it('removes the files, a thousand at a time, and survives one that stays', async () => {
    const files = Array.from({ length: 1001 }, (_, i) => ({
      bucket: 'workspace-resources',
      path: `w1/${i}`,
    }))
    mocks.rpc.mockResolvedValue({
      data: [...files, { bucket: 'chat-files', path: 'c/1' }],
      error: null,
    })
    mocks.remove.mockResolvedValue({ error: { message: 'no' } })
    expect((await send({ workspaceId: 'w1' })).status).toBe(200)
    expect(mocks.remove.mock.calls.map(([b, p]) => [b, p.length])).toEqual([
      ['workspace-resources', 1000],
      ['workspace-resources', 1],
      ['chat-files', 1],
    ])
  })
})
