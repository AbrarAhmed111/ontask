import { NextResponse } from 'next/server'
import { refuseAiUse } from '@/lib/ai/limits'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { fetchLiveComments } from '@/lib/ai/commentaryService'
import {
  LiveMomentKind,
  MOMENT_FRESH_MS,
  TASK_EVENT_MOMENTS,
  firstName,
  parseSourceKey,
  ruleLiveComment,
  timeOfDay,
} from '@/lib/ai/liveMoments'

// Live commentary for the Workspace page. A browser that noticed a moment (a
// task completed, someone going on a break...) posts its SOURCE KEY here --
// never a description. The server:
//   1. checks the caller is a member (their own session, row-level security);
//   2. reads the record the key points at with the service role and checks it
//      belongs to this workspace, really is that kind of moment, and is fresh;
//   3. claims the key in workspace_live_comments (unique per workspace), so
//      however many browsers post the same moment, one line is written once;
//   4. asks the AI service for the line (rule-based if it can't), and saves
//      it -- every member's page gets it through realtime.
// The response also carries lines for keys that were already written, so the
// caller can show them without waiting.
const MAX_KEYS = 6

type Moment = {
  key: string
  userId: string
  displayName: string
  moment: LiveMomentKind
  taskTitle: string | null
  onARoll: boolean
  longBreak: boolean
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: string
    keys?: unknown
  } | null
  const workspaceId = body?.workspaceId
  const keys = Array.isArray(body?.keys)
    ? [
        ...new Set(body.keys.filter((k): k is string => typeof k === 'string')),
      ].slice(0, MAX_KEYS)
    : []
  if (!workspaceId || keys.length === 0) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }
  const { data: workspace } = await supabase
    .from('workspaces')
    // All of it: before its migration there is no ai_enabled to name.
    .select('*')
    .eq('id', workspaceId)
    .maybeSingle()
  if (!workspace) {
    return NextResponse.json({ error: 'Not a member' }, { status: 403 })
  }
  if (workspace.type !== 'shared') {
    return NextResponse.json({ comments: [] })
  }

  const service = createServiceRoleClient()
  const now = Date.now()
  const fresh = (iso: string | null | undefined) =>
    !!iso && now - new Date(iso).getTime() <= MOMENT_FRESH_MS

  // Lines already written for these keys.
  const { data: existing } = await service
    .from('workspace_live_comments')
    .select('source_key, subject_id, text, status')
    .eq('workspace_id', workspaceId)
    .in('source_key', keys)
  const known = new Set((existing ?? []).map(row => row.source_key as string))
  const ready = (existing ?? [])
    .filter(row => row.status === 'ready' && row.text)
    .map(row => ({
      sourceKey: row.source_key,
      subjectId: row.subject_id,
      text: row.text,
    }))

  // Check each new key against the record it names.
  const candidates: Omit<Moment, 'displayName' | 'onARoll'>[] = []
  for (const key of keys) {
    if (known.has(key)) continue
    const parsed = parseSourceKey(key)
    if (!parsed) continue
    if (parsed.kind === 'task_event') {
      const { data: event } = await service
        .from('task_events')
        .select(
          'id, workspace_id, actor_id, event_type, task_id, metadata, created_at',
        )
        .eq('id', parsed.eventId)
        .maybeSingle()
      const moment = event
        ? TASK_EVENT_MOMENTS[event.event_type as string]
        : undefined
      if (
        !event ||
        event.workspace_id !== workspaceId ||
        !moment ||
        !fresh(event.created_at)
      ) {
        continue
      }
      const metadata = (event.metadata ?? {}) as Record<string, unknown>
      let taskTitle = typeof metadata.title === 'string' ? metadata.title : null
      if (!taskTitle && event.task_id && moment !== 'goal_completed') {
        const { data: task } = await service
          .from('workspace_tasks')
          .select('title')
          .eq('id', event.task_id)
          .maybeSingle()
        taskTitle = (task?.title as string | undefined) ?? null
      }
      candidates.push({
        key,
        userId: event.actor_id as string,
        moment,
        taskTitle: taskTitle ? taskTitle.slice(0, 80) : null,
        longBreak: false,
      })
    } else {
      const { data: session } = await service
        .from('work_sessions')
        .select(
          'id, workspace_id, user_id, status, started_at, ended_at, current_break_started_at, updated_at',
        )
        .eq('id', parsed.sessionId)
        .maybeSingle()
      if (!session || session.workspace_id !== workspaceId) continue
      const ok =
        parsed.moment === 'clock_in'
          ? session.ended_at === null && fresh(session.started_at)
          : parsed.moment === 'break'
            ? session.status === 'break' &&
              session.ended_at === null &&
              fresh(session.current_break_started_at)
            : parsed.moment === 'back'
              ? session.status === 'working' &&
                session.ended_at === null &&
                fresh(session.updated_at)
              : session.ended_at !== null && fresh(session.ended_at)
      if (!ok) continue
      candidates.push({
        key,
        userId: session.user_id as string,
        moment: parsed.moment,
        taskTitle: null,
        longBreak: false,
      })
    }
  }

  if (candidates.length === 0) {
    return NextResponse.json({ comments: ready })
  }

  // Claim: only keys this request inserted are generated here.
  const { data: claimedRows, error: claimError } = await service
    .from('workspace_live_comments')
    .upsert(
      candidates.map(c => ({
        workspace_id: workspaceId,
        source_key: c.key,
        subject_id: c.userId,
        moment: c.moment,
        status: 'pending',
      })),
      { onConflict: 'workspace_id,source_key', ignoreDuplicates: true },
    )
    .select('source_key')
  if (claimError) {
    console.error('[live-comments] claim failed:', claimError)
    return NextResponse.json({ comments: ready })
  }
  const claimed = new Set(
    (claimedRows ?? []).map(row => row.source_key as string),
  )
  const mine = candidates.filter(c => claimed.has(c.key))
  if (mine.length === 0) {
    return NextResponse.json({ comments: ready })
  }

  // Names, and "on a roll" (several completions in the last few hours).
  const userIds = [...new Set(mine.map(c => c.userId))]
  const since = new Date(now - 6 * 60 * 60 * 1000).toISOString()
  const [{ data: profiles }, { data: recentCompletions }] = await Promise.all([
    service.from('profiles').select('id, full_name, email').in('id', userIds),
    service
      .from('task_events')
      .select('actor_id')
      .eq('workspace_id', workspaceId)
      .eq('event_type', 'completed')
      .in('actor_id', userIds)
      .gte('created_at', since),
  ])
  const nameOf = new Map(
    (profiles ?? []).map(p => [
      p.id as string,
      ((p.full_name as string | null)?.trim() ||
        (p.email as string | null) ||
        'Someone') as string,
    ]),
  )
  const completions = new Map<string, number>()
  for (const row of recentCompletions ?? []) {
    const id = row.actor_id as string
    completions.set(id, (completions.get(id) ?? 0) + 1)
  }
  const moments: Moment[] = mine.map(c => ({
    ...c,
    displayName: nameOf.get(c.userId) ?? 'Someone',
    onARoll: c.moment === 'completed' && (completions.get(c.userId) ?? 0) >= 3,
  }))

  const tod = timeOfDay(new Date(now), workspace.timezone || 'UTC')
  const generated =
    workspace.ai_enabled === false ||
    // Over the limit the written lines below do.
    (await refuseAiUse(supabase, workspaceId, 'live'))
      ? null
      : await fetchLiveComments({
          workspace_name: workspace.name,
          moments: moments.map(m => ({
            key: m.key,
            user_id: m.userId,
            display_name: m.displayName,
            moment: m.moment,
            task_title: m.taskTitle,
            on_a_roll: m.onARoll,
            long_break: m.longBreak,
            local_time_of_day: tod,
          })),
        })
  const byKey = new Map((generated ?? []).map(c => [c.key, c]))

  const written = await Promise.all(
    moments.map(async m => {
      const ai = byKey.get(m.key)
      const text =
        ai?.text?.trim().slice(0, 160) ||
        ruleLiveComment(
          m.moment,
          firstName(m.displayName),
          m.key,
          m.taskTitle,
          m.onARoll,
        )
      const { error } = await service
        .from('workspace_live_comments')
        .update({
          text,
          status: 'ready',
          source: ai?.source === 'ai' ? 'ai' : 'rules',
        })
        .eq('workspace_id', workspaceId)
        .eq('source_key', m.key)
      if (error) console.error('[live-comments] save failed:', error)
      return { sourceKey: m.key, subjectId: m.userId, text }
    }),
  )

  // Now and then, forget yesterday's lines.
  if (Math.random() < 0.05) void service.rpc('prune_workspace_live_comments')

  return NextResponse.json({ comments: [...ready, ...written] })
}
