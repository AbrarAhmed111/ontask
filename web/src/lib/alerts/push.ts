import { sendNotification, WebPushError } from 'web-push'
import { isEventReminder, isEventStartAlert } from '@/lib/eventAlerts'
import {
  notificationBody,
  notificationHref,
} from '@/lib/workspaceNotifications'
import type { NotificationWithWorkspace } from '@/types/workspace'

// Push alerts, server side: what a device is sent, and sending it.
// public/sw.js is what shows it.

export type PushDevice = {
  endpoint: string
  keys: { p256dh: string; auth: string }
}

export type PushPayload = {
  // The notification, which opening the alert marks as read.
  id: string
  title: string
  body: string
  href: string
  // A newer alert with the same tag replaces the older one on the device.
  tag: string
  // Shown even while OnTask is in front: an event reminder.
  urgent: boolean
  // Stays on screen until it is dealt with: an event that starts now.
  sticky: boolean
  // For the number on the app's icon; absent when it could not be counted.
  unread?: number
}

// Push services take about 4 KB, encrypted.
const MAX_BODY = 300

export function pushPayload(
  notification: NotificationWithWorkspace,
  { now, unread }: { now?: number; unread?: number } = {},
): PushPayload {
  const body = notificationBody(notification, now) ?? ''
  return {
    id: notification.id,
    title: notification.title.slice(0, 150),
    body: body.length > MAX_BODY ? `${body.slice(0, MAX_BODY - 1)}…` : body,
    href: notificationHref(notification),
    // One alert for a conversation, however many messages it gets.
    tag:
      notification.entityType === 'conversation' && notification.entityId
        ? notification.entityId
        : notification.id,
    urgent: isEventReminder(notification.notificationType),
    sticky: isEventStartAlert({
      notification_type: notification.notificationType,
      metadata: notification.metadata,
    }),
    ...(unread === undefined ? {} : { unread }),
  }
}

// The push services of the browser makers. The address of a device comes from
// the browser, so any other host could be one somebody wants this server to
// call.
const PUSH_HOSTS = [
  /^fcm\.googleapis\.com$/,
  /^([a-z0-9-]+\.)*push\.services\.mozilla\.com$/,
  /^([a-z0-9-]+\.)*push\.apple\.com$/,
  /^([a-z0-9-]+\.)*notify\.windows\.com$/,
]

export function isPushService(endpoint: string): boolean {
  try {
    const url = new URL(endpoint)
    return (
      url.protocol === 'https:' &&
      url.port === '' &&
      PUSH_HOSTS.some(host => host.test(url.hostname))
    )
  } catch {
    return false
  }
}

export type VapidDetails = {
  subject: string
  publicKey: string
  privateKey: string
}

// null: push is not set up on this site. `origin` tells the push services whom
// to turn to.
export function vapidDetails(origin: string): VapidDetails | null {
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY
  const privateKey = process.env.VAPID_PRIVATE_KEY
  return publicKey && privateKey
    ? { subject: origin, publicKey, privateKey }
    : null
}

// 'gone': the device will never take another one, so it can be forgotten.
export type PushResult = 'sent' | 'gone' | 'failed'

export async function sendPush(
  device: PushDevice,
  payload: PushPayload,
  vapid: VapidDetails,
): Promise<PushResult> {
  if (!isPushService(device.endpoint)) return 'gone'
  try {
    await sendNotification(device, JSON.stringify(payload), {
      vapidDetails: vapid,
      // How long the push service keeps it for a device that is off. A
      // reminder is of no use later; the rest waits for a day.
      TTL: payload.urgent ? 60 * 60 : 24 * 60 * 60,
      // Anything lower waits until a sleeping phone is picked up.
      urgency: 'high',
      // At most 32 characters: a uuid without its dashes.
      topic: payload.tag.replace(/-/g, '').slice(0, 32),
      timeout: 10_000,
    })
    return 'sent'
  } catch (error) {
    if (
      error instanceof WebPushError &&
      (error.statusCode === 404 || error.statusCode === 410)
    )
      return 'gone'
    // Without the address, which is a secret.
    console.error(
      '[alerts] push failed:',
      error instanceof WebPushError ? error.statusCode : String(error),
    )
    return 'failed'
  }
}
