import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Every field the trigger sends has to be read off the body here, or it is
// dropped between Postgres and the dispatcher (0046's eventId bug). The
// Development Task details are the newest such field.
const dispatchSlackNotification = vi.fn()
vi.mock('@/lib/integrations/slack/slackDispatcher', () => ({
  dispatchSlackNotification: (...args: unknown[]) =>
    dispatchSlackNotification(...args),
}))

const { POST } = await import('./route')

const SECRET = 'test-cron-secret'
const post = (
  body: unknown,
  headers: Record<string, string> = { 'x-cron-secret': SECRET },
) =>
  POST(
    new Request('http://localhost/api/integrations/slack/dispatch', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    }),
  )

beforeEach(() => {
  vi.stubEnv('CRON_SECRET', SECRET)
  vi.spyOn(console, 'error').mockImplementation(() => {})
  dispatchSlackNotification.mockReset()
  dispatchSlackNotification.mockResolvedValue({
    success: true,
    outcome: 'delivered',
  })
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('POST /api/integrations/slack/dispatch', () => {
  const event = { workspaceId: 'ws-a', eventType: 'completed' }

  it.each([
    ['no secret', {}],
    ['a wrong secret', { 'x-cron-secret': 'guess' }],
    ['an empty secret', { 'x-cron-secret': '' }],
  ])('refuses %s, and says so in the log', async (_, headers) => {
    const response = await post(event, headers as Record<string, string>)
    expect(response.status).toBe(401)
    expect(dispatchSlackNotification).not.toHaveBeenCalled()
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('refuses everything while CRON_SECRET is not configured', async () => {
    vi.stubEnv('CRON_SECRET', '')
    const response = await post(event, { 'x-cron-secret': '' })
    expect(response.status).toBe(500)
    expect(dispatchSlackNotification).not.toHaveBeenCalled()
  })

  it('passes a Development Task status change through whole', async () => {
    const development = {
      status: 'completed',
      workType: 'feature',
      branch: 'feature/google-oauth-abrar',
      repository: 'acme/ontask',
      prNumber: 142,
      prUrl: 'https://github.com/acme/ontask/pull/142',
      prTitle: 'Implement Google OAuth',
      baseBranch: 'main',
    }
    const response = await post({
      workspaceId: 'ws-a',
      eventType: 'development_status_changed',
      eventId: 'event-1',
      entityType: 'development_task',
      entityId: 'task-1',
      taskId: 'task-1',
      taskTitle: 'Implement Google OAuth',
      recipientUserIds: ['user-2'],
      development,
    })

    expect(response.status).toBe(200)
    expect(dispatchSlackNotification).toHaveBeenCalledWith(
      expect.objectContaining({
        eventType: 'development_status_changed',
        eventId: 'event-1',
        entityType: 'development_task',
        recipientUserIds: ['user-2'],
        development,
      }),
    )
  })

  it('refuses a body without a workspace or event type', async () => {
    const response = await post({ eventType: 'completed' })
    expect(response.status).toBe(400)
    expect(dispatchSlackNotification).not.toHaveBeenCalled()
  })
})
