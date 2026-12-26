import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// What the route does with what the database hands out. What is handed out, to
// whom and how often is decided there: supabase/tests/20261230120000_alerts.sql.

const mocks = vi.hoisted(() => ({
  rpc: vi.fn(),
  countUnread: vi.fn(),
  removed: vi.fn(),
  sendPush: vi.fn(),
  sendMail: vi.fn(),
  verifyMailer: vi.fn(),
  mailerConfigured: vi.fn(),
}))
vi.mock('@/lib/supabase/service', () => ({
  createServiceRoleClient: () => ({
    rpc: mocks.rpc,
    from: (table: string) => ({
      select: () => ({
        eq: (_: string, userId: string) => ({
          is: async () => mocks.countUnread(userId),
        }),
      }),
      delete: () => ({
        in: async (column: string, values: string[]) =>
          mocks.removed(table, column, values),
      }),
    }),
  }),
}))
vi.mock('@/lib/alerts/push', async original => ({
  ...(await original<typeof import('@/lib/alerts/push')>()),
  sendPush: mocks.sendPush,
}))
vi.mock('@/lib/email/mailer', () => ({
  sendMail: mocks.sendMail,
  verifyMailer: mocks.verifyMailer,
  mailerConfigured: mocks.mailerConfigured,
}))

import { POST } from './route'

const row = (id: string, overrides = {}) => ({
  id,
  user_id: 'u',
  workspace_id: 'ws',
  event_id: null,
  goal_id: null,
  notification_type: 'assigned',
  entity_type: 'task',
  entity_id: 'task-1',
  title: `Title ${id}`,
  body: null,
  actor_id: null,
  read_at: null,
  created_at: '2026-01-01T10:00:00Z',
  metadata: null,
  workspaces: { slug: 'acme', type: 'shared', name: 'Acme', accent: 'forest' },
  ...overrides,
})
const phone = { endpoint: 'https://phone', keys: { p256dh: 'k', auth: 'a' } }
const laptop = { endpoint: 'https://laptop', keys: { p256dh: 'k', auth: 'a' } }

let push: unknown[] = []
let email: unknown[] = []
const finished = (channel: string) =>
  mocks.rpc.mock.calls
    .filter(
      ([name, args]) => name === 'finish_alerts' && args.p_channel === channel,
    )
    .flatMap(([, args]) => args.p_notification_ids)

const call = async (secret: string | null = 'sekret') => {
  const response = await POST(
    new Request('http://localhost/api/cron/alerts', {
      method: 'POST',
      headers: secret ? { 'x-cron-secret': secret } : {},
    }),
  )
  return { status: response.status, body: await response.json() }
}

beforeEach(() => {
  push = []
  email = []
  vi.stubEnv('CRON_SECRET', 'sekret')
  vi.stubEnv('NEXT_PUBLIC_BASE_URL', 'https://ontask.test/')
  vi.stubEnv('NEXT_PUBLIC_VAPID_PUBLIC_KEY', 'public')
  vi.stubEnv('VAPID_PRIVATE_KEY', 'private')
  vi.spyOn(console, 'error').mockImplementation(() => {})
  mocks.rpc.mockImplementation(async (name: string) => {
    const data =
      name === 'claim_push_alerts'
        ? push.splice(0)
        : name === 'claim_email_alerts'
          ? email.splice(0)
          : null
    return { data, error: null }
  })
  mocks.countUnread.mockReturnValue({ count: 7, error: null })
  mocks.sendPush.mockResolvedValue('sent')
  mocks.sendMail.mockResolvedValue(undefined)
  mocks.verifyMailer.mockResolvedValue(true)
  mocks.mailerConfigured.mockReturnValue(true)
})
afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  Object.values(mocks).forEach(mock => mock.mockReset())
})

describe('POST /api/cron/alerts', () => {
  it('answers only the database', async () => {
    expect((await call(null)).status).toBe(401)
    expect((await call('wrong')).status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('does nothing without its settings', async () => {
    vi.stubEnv('NEXT_PUBLIC_BASE_URL', '')
    expect((await call()).status).toBe(500)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('takes nothing it could not send', async () => {
    vi.stubEnv('VAPID_PRIVATE_KEY', '')
    mocks.mailerConfigured.mockReturnValue(false)
    expect((await call()).body).toEqual({ push: 0, email: 0 })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })

  it('sends a push to every device, and is done with it', async () => {
    push = [{ notification: row('n1'), devices: [phone, laptop] }]
    expect((await call()).body.push).toBe(1)
    expect(mocks.sendPush).toHaveBeenCalledTimes(2)
    expect(mocks.sendPush.mock.calls[0][1]).toMatchObject({
      href: '/workspaces/acme?task=task-1',
      unread: 7,
    })
    expect(finished('push')).toEqual(['n1'])
  })

  it('sends it without the number when that cannot be counted', async () => {
    push = [{ notification: row('n1'), devices: [phone] }]
    mocks.countUnread.mockReturnValue({ count: null, error: { message: 'x' } })
    expect((await call()).body.push).toBe(1)
    expect(mocks.sendPush.mock.calls[0][1]).not.toHaveProperty('unread')
  })

  it('forgets a device that is gone', async () => {
    push = [{ notification: row('n1'), devices: [phone, laptop] }]
    mocks.sendPush.mockImplementation(async device =>
      device === phone ? 'gone' : 'sent',
    )
    await call()
    expect(mocks.removed).toHaveBeenCalledWith(
      'push_subscriptions',
      'endpoint',
      ['https://phone'],
    )
  })

  it('tries again only what reached no device', async () => {
    push = [
      { notification: row('half'), devices: [phone, laptop] },
      { notification: row('none'), devices: [phone] },
      { notification: row('nobody'), devices: [] },
    ]
    mocks.sendPush.mockImplementation(async device =>
      device === phone ? 'failed' : 'sent',
    )
    await call()
    expect(finished('push')).toEqual(['half', 'nobody'])
  })

  it('sends one email with everything, and is done with it', async () => {
    email = [{ email: 'sam@x.test', notifications: [row('n1'), row('n2')] }]
    expect((await call()).body.email).toBe(1)
    expect(mocks.sendMail).toHaveBeenCalledTimes(1)
    const mail = mocks.sendMail.mock.calls[0][0]
    expect(mail.to).toBe('sam@x.test')
    expect(mail.text).toContain(
      'https://ontask.test/workspaces/acme?task=task-1#read=n1',
    )
    expect(finished('email')).toEqual(['n1', 'n2'])
  })

  it('goes on after an address that does not work', async () => {
    email = [
      { email: 'broken@x.test', notifications: [row('n1')] },
      { email: 'sam@x.test', notifications: [row('n2')] },
    ]
    mocks.sendMail.mockRejectedValueOnce(new Error('no such mailbox'))
    expect((await call()).body.email).toBe(1)
    expect(finished('email')).toEqual(['n2'])
  })

  it('takes no emails while the mail server is down, but still pushes', async () => {
    push = [{ notification: row('n1'), devices: [phone] }]
    mocks.verifyMailer.mockRejectedValue(new Error('down'))
    expect(await call()).toEqual({
      status: 500,
      body: { push: 1, email: null },
    })
    expect(mocks.rpc.mock.calls.map(([name]) => name)).not.toContain(
      'claim_email_alerts',
    )
  })
})
