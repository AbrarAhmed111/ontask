import { randomBytes } from 'node:crypto'
import { NextRequest } from 'next/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The whole way through: connecting, using and disconnecting Google, with the
// database and Google played by these two.
type Row = Record<string, unknown>
const db = new Map<string, Row>()
const google = vi.fn<(url: string, init: RequestInit) => Response>()
let signedInAs: string | null = 'sam'
let cookie: string | undefined

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({
        data: { user: signedInAs ? { id: signedInAs } : null },
      }),
    },
  }),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    from: () => ({
      select: () => ({
        eq: (_: string, id: string) => ({
          maybeSingle: async () => ({ data: db.get(id) ?? null, error: null }),
        }),
      }),
      upsert: async (row: Row) => {
        db.set(row.user_id as string, row)
        return { error: null }
      },
      update: (values: Row) => ({
        eq: async (_: string, id: string) => {
          db.set(id, { ...db.get(id), ...values })
          return { error: null }
        },
      }),
      delete: () => ({
        eq: async (_: string, id: string) => {
          db.delete(id)
          return { error: null }
        },
      }),
    }),
  }),
}))
vi.mock('next/headers', () => ({
  cookies: async () => ({
    get: () => (cookie ? { value: cookie } : undefined),
  }),
}))

import { GET as calendar } from '@/app/api/integrations/google/calendar/route'
import { GET as callback } from '@/app/api/integrations/google/callback/route'
import { GET as connect } from '@/app/api/integrations/google/connect/route'
import { POST as disconnect } from '@/app/api/integrations/google/disconnect/route'
import { POST as meet } from '@/app/api/integrations/google/meet/route'
import { GET as status } from '@/app/api/integrations/google/route'
import { CALENDAR_SCOPE, MEET_SCOPE } from '@/lib/integrations/google/oauth'

const ORIGIN = 'https://ontask.example'
const json = (body: unknown, code = 200) =>
  new Response(JSON.stringify(body), { status: code })
const idToken = `x.${Buffer.from('{"email":"sam@gmail.com"}').toString('base64url')}.x`
const tokens = (over: Row = {}) =>
  json({
    access_token: 'access-1',
    refresh_token: 'refresh-1',
    expires_in: 3600,
    scope: `openid ${CALENDAR_SCOPE} ${MEET_SCOPE}`,
    id_token: idToken,
    ...over,
  })
const sentTo = (part: string) =>
  google.mock.calls.filter(([url]) => String(url).includes(part))
const form = (part: string) =>
  Object.fromEntries(sentTo(part)[0][1].body as URLSearchParams)

async function startConnecting(next = '/workspaces/acme/settings') {
  const response = await connect(
    new Request(
      `${ORIGIN}/api/integrations/google/connect?next=${encodeURIComponent(next)}`,
    ),
  )
  cookie = response.headers
    .getSetCookie()[0]
    ?.match(/^ontask-google-handshake=([^;]*)/)?.[1]
  return {
    to: new URL(response.headers.get('location')!),
    setCookie: response.headers.getSetCookie()[0],
  }
}
const comeBack = async (query: Record<string, string>) =>
  new URL(
    (
      await callback(
        new NextRequest(
          `${ORIGIN}/api/integrations/google/callback?${new URLSearchParams(query)}`,
        ),
      )
    ).headers.get('location')!,
  )
async function connected() {
  const { to } = await startConnecting()
  google.mockReturnValueOnce(tokens())
  await comeBack({ code: 'c', state: to.searchParams.get('state')! })
  google.mockClear()
}
const week = `${ORIGIN}/x?from=2026-12-21T00:00:00Z&to=2026-12-28T00:00:00Z`

beforeEach(() => {
  db.clear()
  cookie = undefined
  signedInAs = 'sam'
  google.mockReset()
  vi.stubGlobal('fetch', google)
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', ORIGIN)
  vi.stubEnv('NEXT_PUBLIC_GOOGLE_CLIENT_ID', 'client')
  vi.stubEnv('GOOGLE_CLIENT_SECRET', 'secret')
  vi.stubEnv('INTEGRATION_ENCRYPTION_KEY', randomBytes(32).toString('base64'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('connecting Google', () => {
  it('asks Google for the calendar and Meet, bound to this browser', async () => {
    const { to, setCookie } = await startConnecting()
    expect(to.origin + to.pathname).toBe(
      'https://accounts.google.com/o/oauth2/v2/auth',
    )
    expect(to.searchParams.get('redirect_uri')).toBe(
      `${ORIGIN}/api/integrations/google/callback`,
    )
    expect(to.searchParams.get('scope')!.split(' ')).toEqual([
      'openid',
      'email',
      CALENDAR_SCOPE,
      MEET_SCOPE,
    ])
    expect(to.searchParams.get('code_challenge_method')).toBe('S256')
    expect(setCookie).toMatch(/HttpOnly/i)
    expect(setCookie).toMatch(/SameSite=lax/i)
    // What is in the cookie cannot be read from it.
    expect(setCookie).not.toContain(to.searchParams.get('state')!)
  })

  it('keeps the tokens encrypted and goes back to where it began', async () => {
    const { to } = await startConnecting()
    google.mockReturnValueOnce(tokens())
    const back = await comeBack({
      code: 'the-code',
      state: to.searchParams.get('state')!,
    })
    expect(back.pathname).toBe('/workspaces/acme/settings')
    expect(back.searchParams.get('google')).toBe('connected')
    expect(form('/token')).toMatchObject({
      code: 'the-code',
      grant_type: 'authorization_code',
      code_verifier: expect.stringMatching(/^[\w-]{64}$/),
    })
    expect(JSON.stringify(db.get('sam'))).not.toMatch(/access-1|refresh-1/)
    expect(await (await status()).json()).toEqual({
      available: true,
      connection: {
        email: 'sam@gmail.com',
        expired: false,
        calendar: true,
        meet: true,
      },
    })
  })

  it.each([
    ['another state', { code: 'c', state: 'guess' }],
    ['no code', {}],
  ])('refuses %s', async (_, query) => {
    const { to } = await startConnecting()
    const back = await comeBack({
      state: to.searchParams.get('state')!,
      ...query,
    })
    expect(back.searchParams.get('google')).toBe('failed')
    expect(google).not.toHaveBeenCalled()
    expect(db.size).toBe(0)
  })

  it('refuses a link opened in another browser, by somebody else, or too late', async () => {
    const { to } = await startConnecting()
    const query = { code: 'c', state: to.searchParams.get('state')! }
    signedInAs = 'zed'
    expect((await comeBack(query)).searchParams.get('google')).toBe('failed')
    signedInAs = 'sam'
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 11 * 60_000)
    expect((await comeBack(query)).searchParams.get('google')).toBe('failed')
    vi.mocked(Date.now).mockRestore()
    cookie = undefined
    expect((await comeBack(query)).searchParams.get('google')).toBe('failed')
    expect(db.size).toBe(0)
  })

  it('takes no for an answer', async () => {
    const { to } = await startConnecting()
    const back = await comeBack({
      error: 'access_denied',
      state: to.searchParams.get('state')!,
    })
    expect(back.searchParams.get('google')).toBe('cancelled')
  })

  it.each([
    'https://evil.example/x',
    '//evil.example',
    '/workspaces/../../evil',
    '/workspaces\\@evil.example',
    '/api/integrations/google/disconnect',
  ])('never leads away from OnTask: %s', async next => {
    const { to } = await startConnecting(next)
    const back = await comeBack({
      error: 'x',
      state: to.searchParams.get('state')!,
    })
    expect(back.origin).toBe(ORIGIN)
    expect(back.pathname).toMatch(/^\/workspaces\//)
  })
})

describe('using the connection', () => {
  it('reads the calendar with the kept token', async () => {
    await connected()
    google.mockReturnValueOnce(
      json({
        items: [
          {
            id: 'm',
            summary: 'Review',
            start: { dateTime: '2026-12-22T10:00:00Z' },
            end: { dateTime: '2026-12-22T11:00:00Z' },
          },
          { id: 'gone', status: 'cancelled' },
        ],
      }),
    )
    const response = await calendar(new Request(week))
    expect((await response.json()).meetings).toHaveLength(1)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    const [url, init] = google.mock.calls[0]
    expect(new Headers(init.headers).get('authorization')).toBe(
      'Bearer access-1',
    )
    expect(new URL(url).searchParams.get('singleEvents')).toBe('true')
  })

  it('gets a new token when the old one ran out', async () => {
    await connected()
    db.get('sam')!.access_token_expires_at = new Date().toISOString()
    google
      .mockReturnValueOnce(
        tokens({ access_token: 'access-2', refresh_token: undefined }),
      )
      .mockReturnValueOnce(
        json({ meetingUri: 'https://meet.google.com/abc-defg-hij' }),
      )
    expect(await (await meet()).json()).toEqual({
      url: 'https://meet.google.com/abc-defg-hij',
    })
    expect(form('/token')).toMatchObject({
      grant_type: 'refresh_token',
      refresh_token: 'refresh-1',
    })
    expect(
      new Headers(sentTo('meet.')[0][1].headers).get('authorization'),
    ).toBe('Bearer access-2')
  })

  it.each([
    [
      'the refresh is refused',
      () => {
        db.get('sam')!.access_token_expires_at = new Date().toISOString()
        google.mockReturnValueOnce(json({ error: 'invalid_grant' }, 400))
      },
    ],
    ['the token is refused', () => google.mockReturnValueOnce(json({}, 401))],
    [
      'the key was changed',
      () =>
        vi.stubEnv(
          'INTEGRATION_ENCRYPTION_KEY',
          randomBytes(32).toString('base64'),
        ),
    ],
  ])('asks to connect again when %s', async (_, spoil) => {
    await connected()
    spoil()
    const response = await calendar(new Request(week))
    expect(response.status).toBe(409)
    expect((await response.json()).reason).toBe('expired')
    expect(db.get('sam')).toMatchObject({
      status: 'expired',
      refresh_token: null,
      access_token: null,
    })
  })

  it('stays connected when Google is only out of reach', async () => {
    await connected()
    google.mockReturnValueOnce(json({ error: 'backend' }, 503))
    const response = await calendar(new Request(week))
    expect(response.status).toBe(502)
    expect(JSON.stringify(await response.json())).not.toContain('backend')
    expect(db.get('sam')!.status).toBe('connected')
  })

  it('needs a connection that allows it', async () => {
    expect((await meet()).status).toBe(409)
    await connected()
    db.get('sam')!.scopes = [CALENDAR_SCOPE]
    expect(await (await meet()).json()).toMatchObject({
      reason: 'not_connected',
    })
    expect(google).not.toHaveBeenCalled()
  })

  it('does not take a token from somebody else’s row', async () => {
    await connected()
    db.set('zed', { ...db.get('sam')!, user_id: 'zed' })
    signedInAs = 'zed'
    expect((await calendar(new Request(week))).status).toBe(409)
    expect(google).not.toHaveBeenCalled()
  })

  it('reads only a sensible stretch of time', async () => {
    await connected()
    for (const query of ['', '?from=2026-01-01&to=2027-01-01', '?from=2&to=1'])
      expect((await calendar(new Request(`${ORIGIN}/x${query}`))).status).toBe(
        400,
      )
  })
})

describe('without', () => {
  it('a session, nothing works', async () => {
    signedInAs = null
    for (const response of [
      await status(),
      await meet(),
      await disconnect(),
      await calendar(new Request(week)),
    ])
      expect(response.status).toBe(401)
  })

  it('the settings, it says so and asks nothing of Google', async () => {
    vi.stubEnv('GOOGLE_CLIENT_SECRET', '')
    expect(await (await status()).json()).toEqual({
      available: false,
      connection: null,
    })
    expect((await startConnecting()).to.origin).toBe(ORIGIN)
    expect((await meet()).status).toBe(409)
    expect(google).not.toHaveBeenCalled()
  })
})

describe('disconnecting', () => {
  it('forgets the tokens and tells Google', async () => {
    await connected()
    google.mockReturnValueOnce(json({}))
    expect((await disconnect()).status).toBe(200)
    expect(db.size).toBe(0)
    expect(form('/revoke')).toEqual({ token: 'refresh-1' })
  })

  it('also when Google does not answer', async () => {
    await connected()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    google.mockImplementationOnce(() => {
      throw new Error('offline')
    })
    expect((await disconnect()).status).toBe(200)
    expect(db.size).toBe(0)
  })
})
