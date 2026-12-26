import { beforeEach, describe, expect, it, vi } from 'vitest'
import { GET } from '@/app/api/link-preview/route'

const state = vi.hoisted(() => ({
  user: null as { id: string } | null,
  body: null as string | null,
}))
const load = vi.hoisted(() => vi.fn())
vi.mock('@/lib/messages/linkPreview', () => ({ loadLinkPreview: load }))
vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: { user: state.user } }) },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: state.body === null ? null : { body: state.body },
          }),
        }),
      }),
    }),
  }),
}))

const message = '0d4f2f9a-6a55-4f5d-8a47-45839d10f197'
const ask = (url: string, id = message) =>
  GET(
    new Request(
      `http://localhost/api/link-preview?${new URLSearchParams({ url, message: id })}`,
    ),
  )

describe('the card of a link', () => {
  beforeEach(() => {
    state.user = { id: 'me' }
    state.body = 'See https://x.co/a today'
    load.mockReset().mockResolvedValue({ title: 'A' })
  })

  it('is made for a link in a message one can read', async () => {
    const response = await ask('https://x.co/a')
    expect(await response.json()).toEqual({ preview: { title: 'A' } })
    expect(response.headers.get('Cache-Control')).toContain('private')
  })

  it('fetches nothing else', async () => {
    expect((await ask('https://x.co/other')).status).toBe(404)
    expect((await ask('https://x.co/a', 'nonsense')).status).toBe(400)
    // Hidden by the database: somebody else's conversation.
    state.body = null
    expect((await ask('https://x.co/a')).status).toBe(404)
    state.user = null
    expect((await ask('https://x.co/a')).status).toBe(401)
    expect(load).not.toHaveBeenCalled()
  })
})
