import { NextResponse } from 'next/server'
import { sendEmailAlerts, sendPushAlerts } from '@/lib/alerts/sendAlerts'
import { sendErrorAlerts } from '@/lib/errors/appErrors'
import { createServiceRoleClient } from '@/lib/supabase/service'

// Sends the push and email alerts that are due. Called by the database, never by
// a browser: at once when there is something to push, and each minute by the
// `alerts-tick` job (supabase/migrations/20261230120000_alerts.sql). Runs may
// overlap; the database gives each alert to one of them.
export const maxDuration = 60
const WORK_MS = 40_000

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET
  // From the configuration only: it goes into emails.
  const origin = process.env.NEXT_PUBLIC_BASE_URL?.replace(/\/+$/, '')
  if (!secret || !origin) {
    console.error('CRON_SECRET or NEXT_PUBLIC_BASE_URL is not configured')
    return NextResponse.json(
      { error: 'Cron endpoint is not configured' },
      { status: 500 },
    )
  }
  if (request.headers.get('x-cron-secret') !== secret) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const service = createServiceRoleClient()
  const deadline = Date.now() + WORK_MS
  // Neither one stops the other.
  const [push, email] = await Promise.allSettled([
    sendPushAlerts(service, origin, deadline),
    sendEmailAlerts(service, origin, deadline),
  ])
  await sendErrorAlerts(service).catch(error =>
    console.error('[alerts] the email about errors failed:', error),
  )
  for (const result of [push, email])
    if (result.status === 'rejected')
      console.error('[alerts] sending failed:', result.reason)

  const failed = push.status === 'rejected' || email.status === 'rejected'
  return NextResponse.json(
    {
      push: push.status === 'fulfilled' ? push.value : null,
      email: email.status === 'fulfilled' ? email.value : null,
    },
    { status: failed ? 500 : 200 },
  )
}
