import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'
import { fetchMemberInsights } from '@/lib/ai/commentaryService'
import {
  Insight,
  MAX_REPORT_DAYS,
  insightFacts,
  parseWorkspaceReport,
  ruleInsights,
} from '@/lib/reports/report'

// AI one-liners for the Reports page ("Abrar is performing really great these
// days!", "Araysh is handling a lot at once -- lend a hand?").
//
// The facts come from get_workspace_activity_report, called with the CALLER's
// session, so row-level security proves they are a member before anything is
// read or generated. The model only gets qualitative labels and quotes task
// titles -- every number on the page comes from the report itself. Answers
// are cached per (workspace, period, range) in workspace_ai_insights, so the
// whole team sees the same lines and the model isn't called on every visit:
//   - a finished range is written once;
//   - a range that is still running (today, this week...) is refreshed at
//     most every REFRESH_AFTER_MS, or on demand at most every
//     MANUAL_REFRESH_AFTER_MS.
const REFRESH_AFTER_MS = 2 * 60 * 60 * 1000
const MANUAL_REFRESH_AFTER_MS = 10 * 60 * 1000
const PERIODS = new Set(['day', 'week', 'month', 'custom'])

type Cached = {
  insights: Insight[]
  source: 'ai' | 'rules'
  created_at: string
}

function normalizeInsights(value: unknown): Insight[] {
  if (!Array.isArray(value)) return []
  return value.flatMap(item => {
    if (!item || typeof item !== 'object') return []
    const record = item as Record<string, unknown>
    const text = typeof record.text === 'string' ? record.text.trim() : ''
    const kind = record.kind
    if (
      !text ||
      (kind !== 'praise' &&
        kind !== 'workload' &&
        kind !== 'fun' &&
        kind !== 'team')
    ) {
      return []
    }
    const userId =
      typeof record.userId === 'string'
        ? record.userId
        : typeof record.user_id === 'string'
          ? record.user_id
          : null
    return [{ userId, kind, text }]
  })
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: string
    period?: string
    start?: string
    end?: string
    timezone?: string
    phrase?: string
    refresh?: boolean
  } | null
  const workspaceId = body?.workspaceId
  const period = body?.period ?? ''
  const start = body?.start ? new Date(body.start) : null
  const end = body?.end ? new Date(body.end) : null
  if (
    !workspaceId ||
    !PERIODS.has(period) ||
    !start ||
    !end ||
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    end <= start
  ) {
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  }
  const days = Math.max(
    1,
    Math.round((end.getTime() - start.getTime()) / 86_400_000),
  )
  if (days > MAX_REPORT_DAYS) {
    return NextResponse.json({ error: 'Range too long' }, { status: 400 })
  }
  const timeZone = body?.timezone || 'UTC'
  const phrase =
    typeof body?.phrase === 'string' && body.phrase.length <= 40
      ? body.phrase
      : 'lately'

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  }

  // The caller's own session: a non-member gets an error here.
  const previousStart = new Date(
    start.getTime() - (end.getTime() - start.getTime()),
  )
  const [current, previous, workspaceResult] = await Promise.all([
    supabase.rpc('get_workspace_activity_report', {
      p_workspace_id: workspaceId,
      p_start: start.toISOString(),
      p_end: end.toISOString(),
      p_timezone: timeZone,
    }),
    supabase.rpc('get_workspace_activity_report', {
      p_workspace_id: workspaceId,
      p_start: previousStart.toISOString(),
      p_end: start.toISOString(),
      p_timezone: timeZone,
    }),
    supabase
      .from('workspaces')
      // All of it: before its migration there is no ai_enabled to name.
      .select('*')
      .eq('id', workspaceId)
      .maybeSingle(),
  ])
  const report = current.error ? null : parseWorkspaceReport(current.data)
  if (!report || !workspaceResult.data) {
    return NextResponse.json(
      { error: 'Not a member of this workspace' },
      { status: 403 },
    )
  }

  const service = createServiceRoleClient()
  const key = {
    workspace_id: workspaceId,
    period,
    range_start: start.toISOString(),
    range_end: end.toISOString(),
  }
  const { data: cachedRow } = await service
    .from('workspace_ai_insights')
    .select('insights, source, created_at')
    .match(key)
    .maybeSingle()
  const cached = cachedRow as Cached | null
  const running = end.getTime() > Date.now()
  if (cached) {
    const age = Date.now() - new Date(cached.created_at).getTime()
    const fresh =
      !running ||
      (body?.refresh ? age < MANUAL_REFRESH_AFTER_MS : age < REFRESH_AFTER_MS)
    if (fresh) {
      return NextResponse.json({
        insights: normalizeInsights(cached.insights),
        source: cached.source,
        generatedAt: cached.created_at,
        cached: true,
      })
    }
  }

  const facts = insightFacts(
    report,
    days,
    previous.error ? null : parseWorkspaceReport(previous.data),
  )
  const generated =
    workspaceResult.data.ai_enabled === false
      ? null
      : await fetchMemberInsights({
          workspace_name: workspaceResult.data.name,
          period_label: phrase,
          members: facts,
          max_insights: 6,
        })
  const insights: Insight[] = generated
    ? generated.insights.map(item => ({
        userId: item.user_id,
        kind: item.kind,
        text: item.text,
      }))
    : ruleInsights(facts, phrase)
  const source = generated?.source ?? 'rules'
  const createdAt = new Date().toISOString()

  const { error: saveError } = await service
    .from('workspace_ai_insights')
    .upsert(
      {
        ...key,
        insights,
        source,
        generated_by: user.id,
        created_at: createdAt,
      },
      { onConflict: 'workspace_id,period,range_start,range_end' },
    )
  if (saveError)
    console.error('[workspace-insights] cache write failed:', saveError)

  return NextResponse.json({
    insights,
    source,
    generatedAt: createdAt,
    cached: false,
  })
}
