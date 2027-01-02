import { useCallback, useEffect, useRef, useState } from 'react'
import {
  AnswerTask,
  AskEvent,
  Proposal,
  proposalNames,
  proposalWords,
  readLines,
} from '@/lib/ai/answer'
import type { Turn } from '@/lib/ai/ask'
import { Named, lastingReference } from '@/lib/ai/references'
import {
  deleteCache,
  getCacheEpoch,
  readCache,
  writeCache,
} from '@/lib/cache/cacheStore'

// What became of a proposal. One from before a reload is not offered again: what
// it was made from may have changed since.
export type ProposalState = 'open' | 'saved' | 'dropped' | 'expired'

export type AskTurn = Turn & {
  names: Named[]
  // The rest is an answer's only.
  tasks?: AnswerTask[]
  followUps?: string[]
  proposal?: Proposal
  state?: ProposalState
  // The task a saved proposal made or changed.
  savedAs?: Named
  // Why it ends early, if it does.
  cut?: 'stopped' | 'broken'
}

const KEPT_TURNS = 30
const KEPT_MS = 30 * 86_400_000
const ENTITY = 'ask'

const OFFLINE = 'Couldn’t reach OnTask. Check your connection and try again.'

// A turn as the assistant reads it with the next question: what it proposed, and
// whether that was done, belongs to the conversation.
export function turnForHistory(turn: AskTurn): { turn: Turn; names: Named[] } {
  const { role, text, names, proposal, state, savedAs } = turn
  if (!proposal) return { turn: { role, text }, names }
  const outcome =
    state === 'saved'
      ? `The person confirmed it, so it is done${savedAs ? `: ${lastingReference(savedAs)}` : ''}.`
      : 'The person has not confirmed it, so nothing was changed.'
  return {
    turn: { role, text: `${text}\n(${proposalWords(proposal)} ${outcome})` },
    names: [
      ...names,
      ...proposalNames(proposal),
      ...(savedAs ? [savedAs] : []),
    ],
  }
}

// The conversation with Ask OnTask about one workspace (api/ask). It is kept on
// this device (lib/cache/cacheStore.ts) and goes with everything else there when
// the person signs out or loses the workspace.
export function useAsk(userId: string, workspaceId: string) {
  const [turns, setTurns] = useState<AskTurn[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const current = useRef<AskTurn[]>([])
  const running = useRef<AbortController | null>(null)

  const show = useCallback((next: AskTurn[]) => {
    current.current = next
    setTurns(next)
  }, [])
  const keep = useCallback(
    (since: number) => {
      // Signed out, or the workspace lost, meanwhile.
      if (!workspaceId || getCacheEpoch() !== since) return
      void writeCache(
        userId,
        ENTITY,
        workspaceId,
        current.current.slice(-KEPT_TURNS),
        workspaceId,
      )
    },
    [userId, workspaceId],
  )

  useEffect(() => {
    let gone = false
    show([])
    setError(null)
    if (workspaceId)
      void readCache<AskTurn[]>(userId, ENTITY, workspaceId).then(hit => {
        // A question asked before this came back counts more.
        if (gone || !hit || current.current.length > 0) return
        if (Date.now() - hit.cachedAt > KEPT_MS) {
          void deleteCache(userId, ENTITY, workspaceId)
          return
        }
        show(
          hit.data.map(turn =>
            turn.state === 'open' ? { ...turn, state: 'expired' } : turn,
          ),
        )
      })
    return () => {
      gone = true
      running.current?.abort()
      running.current = null
    }
  }, [userId, workspaceId, show])

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || running.current || !workspaceId) return
    const before = current.current
    // Asked again after an error: the question is there already.
    const last = before[before.length - 1]
    const history =
      last?.role === 'person' && last.text === text
        ? before.slice(0, -1)
        : before
    const asked: AskTurn[] = [...history, { role: 'person', text, names: [] }]
    const controller = new AbortController()
    running.current = controller
    const since = getCacheEpoch()
    show(asked)
    setBusy(true)
    setError(null)

    let answer: AskTurn | null = null
    let problem: string | null = null
    let ended = false
    const put = (next: AskTurn) => {
      answer = next
      show([...asked, next])
    }
    try {
      const told = history.map(turnForHistory)
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          question: text,
          history: told.map(({ turn }) => turn),
          names: told.flatMap(({ names }) => names),
        }),
        signal: controller.signal,
      })
      if (!response.ok || !response.body) {
        problem =
          ((await response.json().catch(() => null)) as { error?: string })
            ?.error ?? OFFLINE
      } else
        for await (const event of readLines<AskEvent>(response.body)) {
          if (controller.signal.aborted) break
          const so: AskTurn = answer ?? {
            role: 'assistant',
            text: '',
            names: [],
            tasks: [],
          }
          if (event.type === 'text')
            put({
              ...so,
              text: so.text ? `${so.text}\n${event.text}` : event.text,
              names: [...so.names, ...event.names],
              tasks: [...(so.tasks ?? []), ...event.tasks],
            })
          else if (event.type === 'end') {
            ended = true
            put({
              ...so,
              followUps: event.followUps,
              ...(event.proposal
                ? { proposal: event.proposal, state: 'open' as const }
                : {}),
              ...(event.complete ? {} : { cut: 'broken' as const }),
            })
          } else problem = event.error
        }
    } catch {
      if (!controller.signal.aborted && !answer) problem = OFFLINE
    }
    // Another conversation is on screen by now.
    if (running.current !== controller) return
    running.current = null
    const soFar = answer as AskTurn | null
    if (!ended && soFar) {
      put({ ...soFar, cut: controller.signal.aborted ? 'stopped' : 'broken' })
      problem = null
    }
    setBusy(false)
    setError(problem)
    keep(since)
  }

  return {
    turns,
    busy,
    error,
    ask,
    // What is there already stays.
    stop: () => running.current?.abort(),
    // The newest question once more, in place of its answer.
    again: () => {
      const question = current.current.findLast(t => t.role === 'person')
      if (!question || running.current) return
      show(current.current.slice(0, current.current.lastIndexOf(question) + 1))
      void ask(question.text)
    },
    settle: (
      turn: AskTurn,
      change: Pick<AskTurn, 'state' | 'savedAs' | 'proposal'>,
    ) => {
      show(current.current.map(t => (t === turn ? { ...t, ...change } : t)))
      keep(getCacheEpoch())
    },
    clear: () => {
      running.current?.abort()
      running.current = null
      setBusy(false)
      show([])
      setError(null)
      void deleteCache(userId, ENTITY, workspaceId)
    },
  }
}

export type AskConversation = ReturnType<typeof useAsk>
