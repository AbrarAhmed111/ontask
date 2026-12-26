import { NextResponse } from 'next/server'
import { generateBrief } from '@/lib/ai/generateBrief'
import { createServiceRoleClient } from '@/lib/supabase/service'

// Writes the weekly reports that are due and tells the members. Called by the
// `weekly-reports-tick` job (supabase/migrations/20261231120000_ai.sql), never
// by a browser, and only when there is one: Monday morning where the workspace
// is. What is due, who writes it and that it is announced once is decided in the
// database, so runs may overlap.
export const maxDuration = 60

const AT_ONCE = 3
// Leaves the ones already started time to finish; the next run does the rest.
const START_UNTIL_MS = 12_000

type Due = { workspace_id: string; start_on: string; end_on: string }

export async function POST(request: Request) {
  const secret = process.env.CRON_SECRET
  if (!secret) {
    console.error('CRON_SECRET is not configured')
    return NextResponse.json(
      { error: 'Cron endpoint is not configured' },
      { status: 500 },
    )
  }
  if (request.headers.get('x-cron-secret') !== secret)
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const service = createServiceRoleClient()
  const { data, error } = await service.rpc('weekly_reports_due')
  const due = (data ?? []) as Due[]
  const { data: workspaces, error: workspacesError } = await service
    .from('workspaces')
    .select('id, ai_enabled')
    .in(
      'id',
      due.map(d => d.workspace_id),
    )
  if (error || workspacesError) {
    console.error('[weekly-reports] listing failed:', error ?? workspacesError)
    return NextResponse.json(
      { error: 'Failed to list the reports that are due' },
      { status: 500 },
    )
  }
  const withAi = new Set(
    workspaces.filter(w => w.ai_enabled).map(w => w.id as string),
  )

  const report = async ({ workspace_id, start_on, end_on }: Due) => {
    try {
      await generateBrief(service, {
        workspaceId: workspace_id,
        start: start_on,
        end: end_on,
        // One from before the week was over is not the report of the week.
        maxAge: '0 seconds',
        ai: withAi.has(workspace_id),
      })
      const { data: announced, error: announceError } = await service.rpc(
        'announce_weekly_report',
        { p_workspace_id: workspace_id, p_start: start_on },
      )
      if (announceError) throw new Error(announceError.message)
      return announced === true
    } catch (reason) {
      console.error(`[weekly-reports] ${workspace_id} failed:`, reason)
      return false
    }
  }

  const stop = Date.now() + START_UNTIL_MS
  let announced = 0
  for (let i = 0; i < due.length && Date.now() < stop; i += AT_ONCE) {
    const results = await Promise.all(due.slice(i, i + AT_ONCE).map(report))
    announced += results.filter(Boolean).length
  }
  return NextResponse.json({ due: due.length, announced })
}
