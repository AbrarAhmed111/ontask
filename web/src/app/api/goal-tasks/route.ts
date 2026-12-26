import { NextResponse } from 'next/server'
import { MAX_WISH, readSuggestions } from '@/lib/ai/goalTasks'
import { NOT_AVAILABLE, refuseAiUse } from '@/lib/ai/limits'
import { callAiService } from '@/lib/ai/service'
import { createClient } from '@/lib/supabase/server'

// Suggests tasks for a Goal. Read with the caller's own session; what they pick
// is added by the page like any other task, so nothing is written here.
export const maxDuration = 60

const TIMEOUT_MS = 45_000

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    goalId?: unknown
    wish?: unknown
  } | null
  const goalId = body?.goalId
  const wish = typeof body?.wish === 'string' ? body.wish.trim() : ''
  if (typeof goalId !== 'string' || !goalId || wish.length > MAX_WISH)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })

  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  const { data: goal } = await supabase
    .from('goals')
    .select(
      'workspace_id, name, description, workspaces(type), projects(name, description), ideas(title, description)',
    )
    .eq('id', goalId)
    .maybeSingle()
  if (!goal)
    return NextResponse.json({ error: 'Goal not found.' }, { status: 404 })
  const refused = await refuseAiUse(
    supabase,
    goal.workspace_id as string,
    'suggest',
  )
  if (refused) return refused

  const { data: tasks } = await supabase
    .from('workspace_tasks')
    .select('title')
    .eq('goal_id', goalId)
    .order('created_at')
    .limit(200)
  const one = <T>(value: unknown) =>
    (Array.isArray(value) ? value[0] : value) as T | null | undefined
  const project = one<{ name: string; description: string | null }>(
    goal.projects,
  )
  const idea = one<{ title: string; description: string | null }>(goal.ideas)
  const background = [
    project &&
      `It is part of the Project "${project.name}". ${project.description ?? ''}`,
    idea && `It came from the idea "${idea.title}". ${idea.description ?? ''}`,
  ]
    .filter(Boolean)
    .join('\n')

  const answer = await callAiService<{ source: 'ai' | 'none'; tasks: unknown }>(
    '/api/goal-tasks',
    {
      goal: (goal.name as string).slice(0, 300),
      description: ((goal.description as string | null) ?? '').slice(0, 4000),
      background: background.slice(0, 4000),
      existing: (tasks ?? []).map(t => t.title as string),
      wish,
      personal: one<{ type: string }>(goal.workspaces)?.type === 'personal',
    },
    TIMEOUT_MS,
  )
  const suggestions =
    answer?.source === 'ai' ? readSuggestions(answer.tasks) : []
  if (suggestions.length === 0)
    return NextResponse.json({ error: NOT_AVAILABLE }, { status: 502 })
  return NextResponse.json({ tasks: suggestions })
}
