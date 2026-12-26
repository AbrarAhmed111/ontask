import { NextResponse } from 'next/server'
import {
  AskFacts,
  MAX_QUESTION,
  MAX_TURNS,
  Turn,
  askFactsText,
  askHistory,
  namePeople,
  wordsToFind,
} from '@/lib/ai/ask'
import { NOT_AVAILABLE, refuseAiUse } from '@/lib/ai/limits'
import { Named, namesUsed } from '@/lib/ai/references'
import { callAiService } from '@/lib/ai/service'
import { parseWorkspaceReport } from '@/lib/reports/report'
import { createClient } from '@/lib/supabase/server'

// Ask OnTask: one question about a workspace, answered from what the asker may
// see there. Everything is read with their own session, and nothing is stored:
// the conversation lives in the browser and comes along with the next question.
export const maxDuration = 60

const TIMEOUT_MS = 45_000
const MAX_TURN_LENGTH = 4000
const NAMED = ['task', 'goal', 'project', 'person']

const isTurn = (value: unknown): value is Turn => {
  const turn = value as Turn | null
  return (
    (turn?.role === 'person' || turn?.role === 'assistant') &&
    typeof turn.text === 'string' &&
    turn.text.trim() !== '' &&
    turn.text.length <= MAX_TURN_LENGTH
  )
}
const isNamed = (value: unknown): value is Named => {
  const named = value as Named | null
  return (
    NAMED.includes(named?.kind as string) &&
    typeof named?.id === 'string' &&
    typeof named.name === 'string'
  )
}

export async function POST(request: Request) {
  const body = (await request.json().catch(() => null)) as {
    workspaceId?: unknown
    question?: unknown
    history?: unknown
    // What the answers in `history` name.
    names?: unknown
  } | null
  const workspaceId = body?.workspaceId
  const asked = typeof body?.question === 'string' ? body.question.trim() : ''
  if (typeof workspaceId !== 'string' || !asked || asked.length > MAX_QUESTION)
    return NextResponse.json({ error: 'Invalid request' }, { status: 400 })
  const history = (Array.isArray(body?.history) ? body.history : [])
    .filter(isTurn)
    .slice(-MAX_TURNS)
  const names = (Array.isArray(body?.names) ? body.names : [])
    .filter(isNamed)
    .slice(0, 500)

  const supabase = await createClient()
  const now = new Date()
  // All at once: somebody is waiting. Each of them checks the session itself.
  const [
    {
      data: { user },
    },
    refused,
    { data: rows },
    activity,
  ] = await Promise.all([
    supabase.auth.getUser(),
    refuseAiUse(supabase, workspaceId, 'ask'),
    supabase
      .from('workspace_members')
      .select('user_id, profiles(full_name, email)')
      .eq('workspace_id', workspaceId),
    supabase.rpc('get_workspace_activity_report', {
      p_workspace_id: workspaceId,
      p_start: new Date(now.getTime() - 7 * 86_400_000).toISOString(),
      p_end: now.toISOString(),
      p_timezone: 'UTC',
    }),
  ])
  if (!user)
    return NextResponse.json({ error: 'Not authenticated' }, { status: 401 })
  if (refused) return refused

  const people = (
    (rows ?? []) as unknown as {
      user_id: string
      profiles: { full_name: string | null; email: string | null } | null
    }[]
  ).map(({ user_id, profiles }) => ({
    id: user_id,
    name: profiles?.full_name?.trim() || profiles?.email || 'Someone',
  }))
  // A question that goes on from the last one ("and Sara?") is about the same.
  const before = history.filter(turn => turn.role === 'person').slice(-1)
  const about = namePeople(
    [...before.map(turn => turn.text), asked].join('\n'),
    people,
    () => ' ',
  )
  const { data: raw, error } = await supabase.rpc('ask_facts', {
    p_workspace_id: workspaceId,
    p_words: wordsToFind(about.text),
    p_people: about.mentioned,
  })
  const facts = raw as AskFacts | null
  if (!facts) {
    console.error('[ask] reading the facts failed:', error)
    return NextResponse.json({ error: NOT_AVAILABLE }, { status: 500 })
  }

  const { text, refs } = askFactsText(
    facts,
    activity.error ? null : parseWorkspaceReport(activity.data),
    user.id,
  )
  const reference = (id: string) => `[[${refs.shortOf('person', id)}]]`
  const answer = await callAiService<{ source: 'ai' | 'none'; answer: string }>(
    '/api/ask',
    {
      facts: text,
      refs: refs.shorts(),
      question: namePeople(asked, facts.people, reference).text,
      asker: refs.shortOf('person', user.id) ?? null,
      personal: !facts.shared,
      history: askHistory(history, names, facts.people, refs),
    },
    TIMEOUT_MS,
  )
  if (answer?.source !== 'ai')
    return NextResponse.json({ error: NOT_AVAILABLE }, { status: 502 })
  const lasting = refs.toLasting(answer.answer)
  return NextResponse.json({
    answer: lasting,
    names: namesUsed([lasting], refs.names()),
  })
}
