import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const createServiceRoleClient = vi.fn()
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => createServiceRoleClient(),
}))
const verifyMailer = vi.fn()
const sendMail = vi.fn()
vi.mock('@/lib/email/mailer', () => ({
  verifyMailer: () => verifyMailer(),
  sendMail: (options: unknown) => sendMail(options),
}))

import { POST } from './route'

let mayAsk = true
type Account = { id: string; email: string; recovery_sent_at?: string }
const ALICE: Account = { id: 'user-a', email: 'alice@example.com' }

function fakeSupabase(accounts: Account[]) {
  const generateLink = vi.fn(async () => ({
    data: { properties: { hashed_token: 'hash-1' } },
    error: null,
  }))
  const rpc = vi.fn(async () => ({ data: mayAsk, error: null }))
  const client = {
    rpc,
    from: () => ({
      select: () => ({
        eq: (_column: string, email: string) => ({
          limit: async () => ({
            data: accounts
              .filter(a => a.email === email)
              .map(({ id }) => ({ id })),
            error: null,
          }),
        }),
      }),
    }),
    auth: {
      admin: {
        getUserById: async (id: string) => ({
          data: { user: accounts.find(a => a.id === id) ?? null },
          error: null,
        }),
        generateLink,
      },
    },
  }
  createServiceRoleClient.mockReturnValue(client)
  return { generateLink, rpc }
}

// Runs the request to the end without really waiting for its minimum duration.
async function post(body: unknown, headers: Record<string, string> = {}) {
  const pending = POST(
    new Request('http://localhost:3210/api/auth/password-reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }),
  )
  await vi.runAllTimersAsync()
  const response = await pending
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  mayAsk = true
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-25T10:00:00Z'))
  vi.spyOn(console, 'error').mockImplementation(() => {})
  verifyMailer.mockReset().mockResolvedValue(undefined)
  sendMail.mockReset().mockResolvedValue(undefined)
  createServiceRoleClient.mockReset()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/auth/password-reset', () => {
  it('stops one place on the internet from asking without end', async () => {
    const { generateLink, rpc } = fakeSupabase([ALICE])
    mayAsk = false
    const { status } = await post(
      { email: ALICE.email },
      { 'x-real-ip': '203.0.113.9' },
    )
    expect(status).toBe(429)
    expect(generateLink).not.toHaveBeenCalled()
    // Counted without keeping the address itself.
    expect(JSON.stringify(rpc.mock.calls)).not.toContain('203.0.113.9')
  })

  it('emails a link that carries its own token, so any browser can use it', async () => {
    const { generateLink } = fakeSupabase([ALICE])

    const { status, body } = await post({ email: '  Alice@Example.com ' })

    expect(status).toBe(200)
    expect(body).toEqual({ success: true })
    expect(generateLink).toHaveBeenCalledWith({
      type: 'recovery',
      email: 'alice@example.com',
    })
    expect(sendMail).toHaveBeenCalledTimes(1)
    const mail = sendMail.mock.calls[0][0]
    expect(mail.to).toBe('alice@example.com')
    const link = 'http://localhost:3210/reset-password?token_hash=hash-1'
    expect(mail.html).toContain(`href="${link}"`)
    expect(mail.text).toContain(link)
  })

  it('answers the same for an address without an account, and sends nothing', async () => {
    const { generateLink } = fakeSupabase([ALICE])

    const unknown = await post({ email: 'nobody@example.com' })
    const known = await post({ email: ALICE.email })

    expect(unknown).toEqual(known)
    expect(generateLink).toHaveBeenCalledTimes(1)
    expect(sendMail).toHaveBeenCalledTimes(1)
  })

  it('takes as long for an unknown address as for a known one', async () => {
    fakeSupabase([])
    let settled = false
    const pending = POST(
      new Request('http://localhost:3210/api/auth/password-reset', {
        method: 'POST',
        body: JSON.stringify({ email: 'nobody@example.com' }),
      }),
    ).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(1000)
    expect(settled).toBe(false)
    await vi.runAllTimersAsync()
    await pending
    expect(settled).toBe(true)
  })

  it('does not send a second email within a minute, nor replace the first link', async () => {
    const { generateLink } = fakeSupabase([
      { ...ALICE, recovery_sent_at: '2026-12-25T09:59:30Z' },
    ])

    const { status, body } = await post({ email: ALICE.email })

    expect(status).toBe(200)
    expect(body).toEqual({ success: true })
    expect(generateLink).not.toHaveBeenCalled()
    expect(sendMail).not.toHaveBeenCalled()
  })

  it('sends again once the minute has passed', async () => {
    fakeSupabase([{ ...ALICE, recovery_sent_at: '2026-12-25T09:58:59Z' }])

    await post({ email: ALICE.email })

    expect(sendMail).toHaveBeenCalledTimes(1)
  })

  it('does not reveal an account through a failed send', async () => {
    fakeSupabase([ALICE])
    sendMail.mockRejectedValue(new Error('mailbox unavailable'))

    const { status, body } = await post({ email: ALICE.email })

    expect(status).toBe(200)
    expect(body).toEqual({ success: true })
    expect(console.error).toHaveBeenCalled()
  })

  it.each([
    [
      'the mail server cannot be reached',
      () => verifyMailer.mockRejectedValue(new Error('down')),
    ],
    [
      'the service key is missing',
      () =>
        createServiceRoleClient.mockImplementation(() => {
          throw new Error('not configured')
        }),
    ],
  ])('says so, whoever asks, when %s', async (_case, arrange) => {
    fakeSupabase([ALICE])
    arrange()

    const { status, body } = await post({ email: 'nobody@example.com' })

    expect(status).toBe(503)
    expect(body.error).toMatch(/can.t send/i)
  })

  it.each([['not json'], [{}], [{ email: 'nope' }], [{ email: 42 }]])(
    'rejects %j',
    async body => {
      fakeSupabase([ALICE])
      expect((await post(body)).status).toBe(400)
      expect(createServiceRoleClient).not.toHaveBeenCalled()
    },
  )

  describe('in production', () => {
    beforeEach(() => vi.stubEnv('NODE_ENV', 'production'))

    it('takes the link address from the configuration, never from the request', async () => {
      vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://ontask.example/')
      fakeSupabase([ALICE])

      await post(
        { email: ALICE.email },
        { host: 'evil.example', 'x-forwarded-host': 'evil.example' },
      )

      const mail = sendMail.mock.calls[0][0]
      expect(mail.text).toContain(
        'https://ontask.example/reset-password?token_hash=hash-1',
      )
      expect(mail.html).not.toContain('evil.example')
      expect(mail.html).not.toContain('localhost')
    })

    it('refuses to send a link when that address is not configured', async () => {
      vi.stubEnv('NEXT_PUBLIC_BASE_URL', '')
      fakeSupabase([ALICE])

      expect((await post({ email: ALICE.email })).status).toBe(503)
      expect(sendMail).not.toHaveBeenCalled()
    })
  })
})
