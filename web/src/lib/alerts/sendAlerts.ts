import type { SupabaseClient } from '@supabase/supabase-js'
import {
  type PushDevice,
  pushPayload,
  sendPush,
  vapidDetails,
} from '@/lib/alerts/push'
import { mailerConfigured, sendMail, verifyMailer } from '@/lib/email/mailer'
import { buildAlertsEmail } from '@/lib/email/templates/alertsEmail'
import {
  type NotificationRow,
  rowToNotification,
  rowsToNotifications,
} from '@/lib/workspaceNotifications'

// Sends what waits in alert_queue (20261230120000_alerts.sql). Taking a row
// keeps it from any other run for five minutes; finishing removes it. One that
// is taken and not finished comes back, three times at most.

const PUSH_BATCH = 50
const EMAIL_BATCH = 20

export async function sendPushAlerts(
  service: SupabaseClient,
  origin: string,
  deadline: number,
): Promise<number> {
  const vapid = vapidDetails(origin)
  if (!vapid) return 0
  let sent = 0
  while (Date.now() < deadline) {
    const { data, error } = await service.rpc('claim_push_alerts', {
      p_limit: PUSH_BATCH,
    })
    if (error) throw error
    const alerts = (data ?? []) as {
      notification: NotificationRow
      devices: PushDevice[]
    }[]

    const unread = await countUnread(
      service,
      alerts
        .filter(alert => alert.devices.length > 0)
        .map(alert => alert.notification.user_id),
    )
    const gone: string[] = []
    const done = await Promise.all(
      alerts.map(async ({ notification: row, devices }) => {
        const notification = rowToNotification(row)
        // Nobody to send it to, or nothing they may see.
        if (!notification || devices.length === 0) return row.id
        const payload = pushPayload(notification, {
          unread: unread.get(row.user_id),
        })
        const results = await Promise.all(
          devices.map(async device => {
            const result = await sendPush(device, payload, vapid)
            if (result === 'gone') gone.push(device.endpoint)
            return result
          }),
        )
        if (results.includes('sent')) sent++
        // Tried again only if no device has it: twice is worse than one
        // device missing it.
        return results.includes('sent') || !results.includes('failed')
          ? row.id
          : null
      }),
    )

    if (gone.length > 0)
      await service.from('push_subscriptions').delete().in('endpoint', gone)
    await finish(service, 'push', done)
    if (alerts.length < PUSH_BATCH) break
  }
  return sent
}

// Whoever can't be counted is left out: the alert matters more than the number.
async function countUnread(
  service: SupabaseClient,
  userIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>()
  await Promise.all(
    [...new Set(userIds)].map(async userId => {
      const { count, error } = await service
        .from('notifications')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', userId)
        .is('read_at', null)
      if (!error && count !== null) counts.set(userId, count)
    }),
  )
  return counts
}

export async function sendEmailAlerts(
  service: SupabaseClient,
  origin: string,
  deadline: number,
): Promise<number> {
  if (!mailerConfigured()) return 0
  // Before anything is taken: a mail server that is down uses up no tries.
  await verifyMailer()
  let sent = 0
  while (Date.now() < deadline) {
    const { data, error } = await service.rpc('claim_email_alerts', {
      p_limit: EMAIL_BATCH,
    })
    if (error) throw error
    const people = (data ?? []) as {
      email: string
      notifications: NotificationRow[]
    }[]

    // One after the other: mail servers dislike many connections at once.
    for (const { email, notifications: rows } of people) {
      const notifications = rowsToNotifications(rows)
      try {
        if (notifications.length > 0) {
          await sendMail({
            to: email,
            ...buildAlertsEmail({ notifications, origin }),
          })
          sent++
        }
        await finish(
          service,
          'email',
          rows.map(row => row.id),
        )
      } catch (sendError) {
        console.error('[alerts] email failed:', sendError)
      }
    }
    if (people.length < EMAIL_BATCH) break
  }
  return sent
}

async function finish(
  service: SupabaseClient,
  channel: 'push' | 'email',
  ids: (string | null)[],
) {
  const done = ids.filter(id => id !== null)
  if (done.length === 0) return
  const { error } = await service.rpc('finish_alerts', {
    p_channel: channel,
    p_notification_ids: done,
  })
  if (error) throw error
}
