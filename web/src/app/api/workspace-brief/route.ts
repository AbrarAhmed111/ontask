import { NextResponse } from 'next/server'
import { generateBrief } from '@/lib/ai/generateBrief'
import { MAX_REPORT_DAYS, dayCount, parseLocalDate } from '@/lib/reports/report'
import { createClient } from '@/lib/supabase/server'
import { createServiceRoleClient } from '@/lib/supabase/service'

// Writes the summary of a period for the Reports page, if there is none yet or
// it is old: one row in workspace_briefs, which every member reads, so the
// model is not asked again for each visit. Answers with that row, or with
// `pending` while somebody else's request is writing the first one.
export const maxDuration = 60

const MAX_AGE = '2 hours'
const MAX_AGE_ON_REQUEST = '10 minutes'

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: unknown
    // Days on the workspace's clock, both included.
    start?: unknown
    end?: unknown
    refresh?: unknown
  } | null
  const { workspaceId, start, end } = body ?? {}
  if (
    typeof workspaceId !== 'string' ||
    typeof start !== 'string' ||
    typeof end !== 'string' ||
    !parseLocalDate(start) ||
    !parseLocalDate(end) ||
    end < start ||
    dayCount(start, end) > MAX_REPORT_DAYS
  )
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  // Membership, not only seeing the workspace: somebody invited sees that too.
  const { data: member } = await supabase
    .from('workspace_members')
    .select('workspace_id')
    .eq('workspace_id', workspaceId)
    .eq('user_id', user.id)
    .maybeSingle()
  if (!member)
    return NextResponse.json(
      { error: 'Not a member of this workspace' },
      { status: 403 },
    )
  const { data: workspace } = await supabase
    .from('workspaces')
    .select('ai_enabled')
    .eq('id', workspaceId)
    .single()

  try {
    await generateBrief(createServiceRoleClient(), {
      workspaceId,
      start,
      end,
      maxAge: body?.refresh === true ? MAX_AGE_ON_REQUEST : MAX_AGE,
      ai: workspace?.ai_enabled === true,
    })
  } catch (error) {
    // An older one may still be there to show.
    console.error('[workspace-brief] writing failed:', error)
  }

  const { data: row, error } = await supabase
    .from('workspace_briefs')
    .select('facts, brief, source, generated_at, claimed_at')
    .match({ workspace_id: workspaceId, start_on: start, end_on: end })
    .maybeSingle()
  if (row?.generated_at) return NextResponse.json(row)
  if (row?.claimed_at) return NextResponse.json({ pending: true })
  if (error) console.error('[workspace-brief] reading failed:', error)
  return NextResponse.json(
    { error: 'The summary could not be written' },
    { status: 500 },
  )
}
