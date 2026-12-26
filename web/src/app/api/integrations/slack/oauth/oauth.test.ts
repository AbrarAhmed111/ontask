import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Connecting Slack from start to finish: what Slack sends back is only accepted
// in the browser that started it, from somebody who may manage the workspace.
type Row = Record<string, unknown>
let signedInAs: string | null
let roles: Record<string, string>
const saved: Row[] = []
const exchangeOAuthCode = vi.fn()

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: signedInAs ? { id: signedInAs } : null },
      }),
    },
    from: (table: string) => {
      const where: Record<string, string> = {}
      const one = async () => {
        if (table === 'workspaces')
          return { data: { id: where.id, slug: where.id }, error: null }
        const role = roles[`${where.workspace_id}/${where.user_id}`]
        return role
          ? { data: { role }, error: null }
          : { data: null, error: { message: 'no rows' } }
      }
      const query = {
        select: () => query,
        eq: (column: string, value: string) => {
          where[column] = value
          return query
        },
        single: one,
        maybeSingle: one,
      }
      return query
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    from: () => ({
      upsert: async (row: Row) => {
        saved.push(row)
        return { error: null }
      },
    }),
  }),
}))
vi.mock('@/lib/integrations/slack/slackClient', () => ({
  exchangeOAuthCode: (...args: unknown[]) => exchangeOAuthCode(...args),
}))

import { GET as authorize } from './authorize/route'
import { GET as callback } from './callback/route'

const ORIGIN = 'https://ontask.example'
const COOKIE = 'ontask-slack-handshake'

async function start(workspaceId = 'acme') {
  const response = await authorize(
    new Request(
      `${ORIGIN}/api/integrations/slack/oauth/authorize?workspace_id=${workspaceId}`,
    ),
  )
  const setCookie = response.headers.getSetCookie()[0] ?? ''
  return {
    response,
    setCookie,
    cookie: setCookie.split(';')[0],
    state: new URL(response.headers.get('location')!).searchParams.get(
      'state',
    )!,
  }
}
const comeBack = (state: string, cookie?: string) =>
  callback(
    new NextRequest(
      `${ORIGIN}/api/integrations/slack/oauth/callback?${new URLSearchParams({ code: 'c', state })}`,
      { headers: cookie ? { cookie } : {} },
    ),
  )
const expectRefused = (response: Response, status: number) => {
  expect(response.status).toBe(status)
  expect(exchangeOAuthCode).not.toHaveBeenCalled()
  expect(saved).toEqual([])
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN)
  vi.stubEnv('SLACK_CLIENT_ID', 'client')
  signedInAs = 'sam'
  roles = { 'acme/sam': 'admin', 'other/sam': 'owner' }
  saved.length = 0
  exchangeOAuthCode.mockReset().mockResolvedValue({
    ok: true,
    access_token: 'xoxb-1',
    team: { id: 'T1', name: 'Acme' },
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.useRealTimers()
})

describe('connecting Slack', () => {
  it('saves the connection for the workspace it was started for', async () => {
    const { state, cookie, setCookie } = await start()
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=lax/i)

    const response = await comeBack(state, cookie)
    expect(response.headers.get('location')).toBe(
      `${ORIGIN}/workspaces/acme?slack=connected`,
    )
    expect(saved).toEqual([
      expect.objectContaining({
        workspace_id: 'acme',
        bot_access_token: 'xoxb-1',
        connected_by: 'sam',
      }),
    ])
    // Good for one use.
    expect(response.headers.getSetCookie()[0]).toMatch(
      new RegExp(`^${COOKIE}=;.*Max-Age=0`, 'i'),
    )
  })

  it('starts with another state each time, which says nothing', async () => {
    const [first, second] = [await start(), await start()]
    expect(first.state).not.toBe(second.state)
    expect(Buffer.from(first.state, 'base64url').toString()).not.toContain(
      'acme',
    )
  })

  // What the state used to be: anybody could write one.
  const forged = Buffer.from(
    JSON.stringify({
      userId: 'sam',
      workspaceId: 'acme',
      timestamp: Date.now(),
    }),
  ).toString('base64url')

  it('refuses a forged state in a browser that started nothing', async () => {
    expectRefused(await comeBack(forged), 400)
  })

  it('refuses a forged state while another connection is under way', async () => {
    const { cookie } = await start()
    expectRefused(await comeBack(forged, cookie), 400)
  })

  it('refuses a real state from another browser', async () => {
    const { state } = await start()
    expectRefused(await comeBack(state), 400)
    const { cookie } = await start()
    expectRefused(await comeBack(state, cookie), 400)
  })

  it.each(['', 'null', '{}', '[]', 'not json'])(
    'refuses a damaged cookie (%s)',
    async text => {
      const value = Buffer.from(text).toString('base64url')
      expectRefused(await comeBack('undefined', `${COOKIE}=${value}`), 400)
    },
  )

  it('refuses one that took too long', async () => {
    vi.useFakeTimers()
    const { state, cookie } = await start()
    vi.advanceTimersByTime(15 * 60 * 1000 + 1)
    expectRefused(await comeBack(state, cookie), 400)
  })

  it('refuses somebody else signed in to the same browser', async () => {
    const { state, cookie } = await start()
    signedInAs = 'zed'
    roles['acme/zed'] = 'owner'
    expectRefused(await comeBack(state, cookie), 401)
    signedInAs = null
    expectRefused(await comeBack(state, cookie), 401)
  })

  it.each([['member'], [undefined]])(
    'refuses somebody whose role became %s meanwhile',
    async role => {
      const { state, cookie } = await start()
      if (role) roles['acme/sam'] = role
      else delete roles['acme/sam']
      expectRefused(await comeBack(state, cookie), 403)
    },
  )
})
