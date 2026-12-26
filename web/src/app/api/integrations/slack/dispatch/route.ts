import { NextResponse } from 'next/server'
import { dispatchSlackNotification } from '@/lib/integrations/slack/slackDispatcher'

// Called by the database when something happens in a workspace (the triggers in
// supabase/migrations/20270101120000_slack_dispatch_secret.sql), never by a
// browser. pg_net does not send a refused message again, so a refusal is logged:
// it means that cron_secret in app_cron_config is not this CRON_SECRET.
export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('CRON_SECRET is not configured')
    return NextResponse.json(
      { error: 'Slack dispatch is not configured' },
      { status: 500 },
    )
  }
  if (request.headers.get('x-cron-secret') !== secret) {
    console.error('[Slack] Refused a dispatch with a missing or wrong secret')
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    const body = await request.json()
    const {
      workspaceId,
      eventType,
      // 0046 started sending the task_events row id as `eventId` so the
      // dispatcher's idempotency insert would finally run -- but this route
      // never read it off the body, so `if (eventId)` stayed false and a
      // repeated http_post still produced a repeated Slack message. Every
      // field the triggers send has to be destructured here or it is dropped
      // between Postgres and the dispatcher.
      eventId,
      entityType,
      entityId,
      taskId,
      taskTitle,
      parentTitle,
      goalId,
      goalName,
      entityName,
      actorId,
      recipientUserId,
      recipientUserIds,
      remainingCollaboratorUserIds,
      previousAssigneeId,
      selfRemoved,
      blockerReason,
      reportId,
      development,
    } = body

    if (!workspaceId || !eventType) {
      return NextResponse.json(
        { error: 'workspaceId and eventType are required' },
        { status: 400 },
      )
    }

    const result = await dispatchSlackNotification({
      workspaceId,
      eventType,
      eventId,
      entityType,
      entityId,
      taskId,
      taskTitle,
      parentTitle,
      goalId,
      goalName,
      entityName,
      actorId,
      recipientUserId,
      recipientUserIds,
      remainingCollaboratorUserIds,
      previousAssigneeId,
      selfRemoved,
      blockerReason,
      reportId,
      development,
    })

    return NextResponse.json(result)
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'Failed to dispatch Slack message'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
