import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { NotificationWithWorkspace } from '@/types/workspace'

const { sendNotification, WebPushError } = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  WebPushError: class extends Error {
    constructor(public statusCode: number) {
      super('push service said no')
    }
  },
}))
vi.mock('web-push', () => ({ sendNotification, WebPushError }))

import { isPushService, pushPayload, sendPush } from './push'

const notification = (
  overrides: Partial<NotificationWithWorkspace> = {},
): NotificationWithWorkspace => ({
  id: '11111111-1111-4111-8111-111111111111',
  userId: 'u',
  workspaceId: 'ws',
  eventId: null,
  goalId: null,
  notificationType: 'assigned',
  entityType: 'task',
  entityId: 'task-1',
  title: 'Sara gave you a task',
  body: 'Write the copy',
  actorId: null,
  readAt: null,
  createdAt: '2026-01-01T10:00:00Z',
  metadata: null,
  workspaceSlug: 'acme',
  workspaceName: 'Acme',
  workspaceType: 'shared',
  workspaceAccent: 'forest',
  ...overrides,
})

const device = {
  endpoint: 'https://fcm.googleapis.com/fcm/send/abc',
  keys: { p256dh: 'k', auth: 'a' },
}
const vapid = { subject: 'https://x.test', publicKey: 'p', privateKey: 's' }

describe('pushPayload', () => {
  it('says what the bell says, and leads to the same place', () => {
    expect(pushPayload(notification())).toEqual({
      id: '11111111-1111-4111-8111-111111111111',
      title: 'Sara gave you a task',
      body: 'Write the copy',
      href: '/workspaces/acme?task=task-1',
      tag: '11111111-1111-4111-8111-111111111111',
      urgent: false,
      sticky: false,
    })
  })

  it('keeps one alert for a conversation', () => {
    const message = pushPayload(
      notification({
        notificationType: 'message_received',
        entityType: 'conversation',
        entityId: 'c-1',
      }),
    )
    expect(message.tag).toBe('c-1')
    expect(message.href).toBe('/workspaces/acme/messages?c=c-1')
  })

  it('shows an event reminder in any case, and keeps the start on screen', () => {
    const reminder = (offsetMinutes: number) =>
      pushPayload(
        notification({
          notificationType: 'event_reminder',
          entityType: 'event',
          metadata: { offsetMinutes },
        }),
      )
    expect(reminder(15)).toMatchObject({ urgent: true, sticky: false })
    expect(reminder(0)).toMatchObject({ urgent: true, sticky: true })
  })

  it('stays within what a push service takes', () => {
    const long = pushPayload(notification({ body: 'x'.repeat(5000) }))
    expect(long.body).toHaveLength(300)
    expect(long.body.endsWith('…')).toBe(true)
  })
})

describe('isPushService', () => {
  it.each([
    'https://fcm.googleapis.com/fcm/send/abc',
    'https://updates.push.services.mozilla.com/wpush/v2/abc',
    'https://web.push.apple.com/abc',
    'https://db5p.notify.windows.com/w/?token=abc',
  ])('knows %s', endpoint => {
    expect(isPushService(endpoint)).toBe(true)
  })

  it.each([
    'http://fcm.googleapis.com/fcm/send/abc',
    'https://fcm.googleapis.com:8443/x',
    'https://fcm.googleapis.com.evil.test/x',
    'https://evilpush.apple.com/x',
    'https://169.254.169.254/latest/meta-data',
    'https://localhost/x',
    'https://fcm.googleapis.com@evil.test/x',
    'not an address',
  ])('refuses %s', endpoint => {
    expect(isPushService(endpoint)).toBe(false)
  })
})

describe('sendPush', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    sendNotification.mockReset().mockResolvedValue({ statusCode: 201 })
  })
  afterEach(() => vi.restoreAllMocks())

  it('sends', async () => {
    const payload = pushPayload(notification())
    expect(await sendPush(device, payload, vapid)).toBe('sent')
    const [to, body, options] = sendNotification.mock.calls[0]
    expect(to).toBe(device)
    expect(JSON.parse(body)).toEqual(payload)
    expect(options.vapidDetails).toBe(vapid)
    expect(options.topic).toMatch(/^[0-9a-f]{32}$/)
  })

  it('wakes a sleeping phone, and waits for one that is off', async () => {
    await sendPush(device, pushPayload(notification()), vapid)
    expect(sendNotification.mock.calls[0][2]).toMatchObject({
      urgency: 'high',
      TTL: 86_400,
    })
    const reminder = notification({ notificationType: 'event_reminder' })
    await sendPush(device, pushPayload(reminder), vapid)
    expect(sendNotification.mock.calls[1][2].TTL).toBe(3600)
  })

  it('calls nobody but a push service', async () => {
    const elsewhere = { ...device, endpoint: 'https://10.0.0.1/x' }
    expect(await sendPush(elsewhere, pushPayload(notification()), vapid)).toBe(
      'gone',
    )
    expect(sendNotification).not.toHaveBeenCalled()
  })

  it.each([
    [404, 'gone'],
    [410, 'gone'],
    [429, 'failed'],
    [500, 'failed'],
  ])('%i means %s', async (status, result) => {
    sendNotification.mockRejectedValue(new WebPushError(status))
    expect(await sendPush(device, pushPayload(notification()), vapid)).toBe(
      result,
    )
  })

  it('never writes the address of a device to the log', async () => {
    sendNotification.mockRejectedValue(new WebPushError(500))
    await sendPush(device, pushPayload(notification()), vapid)
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(
      'fcm.googleapis.com',
    )
  })
})
