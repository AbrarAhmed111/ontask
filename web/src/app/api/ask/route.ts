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
import {
  AskEvent,
  COULD_NOT,
  ServiceEvent,
  answerTask,
  isHard,
  readLines,
  readProposal,
} from '@/lib/ai/answer'
import { guideText } from '@/lib/ai/appGuide'
import { NOT_AVAILABLE, refuseAiUse } from '@/lib/ai/limits'
import { Named, namesUsed } from '@/lib/ai/references'
import { callAiService, openAiStream } from '@/lib/ai/service'
import { parseWorkspaceReport } from '@/lib/reports/report'
import { createClient } from '@/lib/supabase/server'

// Ask OnTask: one question about a workspace, answered from what the asker may
// see there. Everything is read with their own session, and nothing is stored:
// the conversation lives in the browser and comes along with the next question.
// The answer comes line by line (AskEvent in lib/ai/answer.ts). What it proposes
// to do is only shown: saving it is up to the person, with their own session.
export const maxDuration = 60

const TIMEOUT_MS = 45_000
const MAX_TURN_LENGTH = 4000
const NAMED = ['task', 'goal', 'project', 'person', 'place']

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
    { data: workspace },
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
    supabase
      .from('workspaces')
      .select('events_enabled')
      .eq('id', workspaceId)
      .maybeSingle(),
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
  const guide = guideText(
    {
      role: facts.people.find(p => p.id === user.id)?.role ?? 'member',
      isPersonal: !facts.shared,
      hasEvents: !facts.shared || workspace?.events_enabled !== false,
    },
    refs,
  )
  const sent = {
    facts: text,
    refs: refs.shorts(),
    question: namePeople(asked, facts.people, reference).text,
    asker: refs.shortOf('person', user.id) ?? null,
    personal: !facts.shared,
    history: askHistory(history, names, facts.people, refs),
    guide,
    today: facts.now.slice(0, 10),
    hard: isHard(asked),
  }

  // Stops with the person who asked: Stop, or a closed page.
  const stop = new AbortController()
  const signal = AbortSignal.any([
    stop.signal,
    request.signal,
    AbortSignal.timeout(TIMEOUT_MS),
  ])
  const service = await openAiStream('/api/ask/stream', sent, signal)
  const tasks = new Map(facts.tasks.map(task => [task.id, task]))
  const line = (short: string): AskEvent => {
    const lasting = refs.toLasting(short)
    const used = namesUsed([lasting], refs.names())
    return {
      type: 'text',
      text: lasting,
      names: used,
      tasks: used.flatMap(({ kind, id }) => {
        const task = kind === 'task' ? tasks.get(id) : undefined
        return task ? [answerTask(task)] : []
      }),
    }
  }

  async function* answer(): AsyncGenerator<AskEvent> {
    if (service?.status === 404) {
      // The service of the release before this one: the whole answer at once.
      const whole = await callAiService<{
        source: 'ai' | 'none'
        answer: string
      }>('/api/ask', sent, TIMEOUT_MS)
      if (whole?.source === 'ai') {
        for (const part of whole.answer.split('\n').filter(l => l.trim()))
          yield line(part)
        yield { type: 'end', followUps: [], proposal: null, complete: true }
      } else yield { type: 'error', error: NOT_AVAILABLE }
      return
    }
    if (!service?.ok || !service.body) {
      if (service) console.error(`[ask] the service answered ${service.status}`)
      yield { type: 'error', error: NOT_AVAILABLE }
      return
    }
    let said = false
    for await (const event of readLines<ServiceEvent>(service.body)) {
      if (event.type === 'text') {
        said = true
        yield line(event.text)
      } else if (event.type === 'end') {
        const read = event.action
          ? readProposal(event.action, facts!, refs, user!.id)
          : event.action_failed
            ? { refused: COULD_NOT }
            : null
        if (read && 'refused' in read) yield line(read.refused)
        yield {
          type: 'end',
          followUps: event.follow_ups ?? [],
          proposal: read && 'proposal' in read ? read.proposal : null,
          complete: event.complete !== false,
        }
        return
      } else break
    }
    // It broke off. What is there stays.
    yield said
      ? { type: 'end', followUps: [], proposal: null, complete: false }
      : { type: 'error', error: NOT_AVAILABLE }
  }

  const events = answer()
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const { done, value } = await events.next()
          if (done) controller.close()
          else controller.enqueue(encoder.encode(`${JSON.stringify(value)}\n`))
        } catch (error) {
          if (!signal.aborted) console.error('[ask] the answer broke:', error)
          const lost: AskEvent = { type: 'error', error: NOT_AVAILABLE }
          try {
            controller.enqueue(encoder.encode(`${JSON.stringify(lost)}\n`))
            controller.close()
          } catch {
            // Nobody is there any more.
          }
        }
      },
      cancel() {
        stop.abort()
      },
    }),
    {
      headers: {
        'Content-Type': 'application/x-ndjson; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'X-Accel-Buffering': 'no',
      },
    },
  )
}
