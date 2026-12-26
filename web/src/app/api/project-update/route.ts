import { NextResponse } from 'next/server'
import { NOT_AVAILABLE, refuseAiUse } from '@/lib/ai/limits'
import {
  ProjectUpdateFacts,
  projectUpdateText,
  ruleProjectUpdate,
} from '@/lib/ai/projectUpdate'
import { withTitles } from '@/lib/ai/references'
import { callAiService } from '@/lib/ai/service'
import { createClient } from '@/lib/supabase/server'

// Drafts an update of a Project for its author to correct and post. Read with
// the caller's own session; a client of the Project is no member and gets none.
export const maxDuration = 60

const TIMEOUT_MS = 45_000

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    projectId?: unknown
  } | null
  const projectId = body?.projectId
  if (typeof projectId !== 'string' || !projectId)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const { data, error } = await supabase.rpc('project_update_facts', {
    p_project_id: projectId,
  })
  const facts = data as ProjectUpdateFacts | null
  if (error) {
    console.error('[project-update] reading the facts failed:', error)
    return NextResponse.json({ error: NOT_AVAILABLE }, { status: 500 })
  }
  if (!facts)
    return NextResponse.json({ error: 'Project not found.' }, { status: 404 })
  const refused = await refuseAiUse(supabase, facts.workspace_id, 'draft')
  if (refused) return refused

  const { text, refs } = projectUpdateText(facts)
  const answer = await callAiService<{ source: 'ai' | 'none'; text: string }>(
    '/api/project-update',
    { facts: text, refs: refs.shorts(), for_clients: facts.has_clients },
    TIMEOUT_MS,
  )
  return NextResponse.json({
    text:
      answer?.source === 'ai'
        ? withTitles(refs.toLasting(answer.text), refs.names())
        : ruleProjectUpdate(facts),
  })
}
