import { useEffect, useRef, useState } from 'react'
import type { Turn } from '@/lib/ai/ask'
import type { Named } from '@/lib/ai/references'

export type AskTurn = Turn & { names: Named[] }

// Conversations of this visit, one for each person and workspace, so following a
// link out of an answer does not lose it. Nowhere else: a reload ends them.
const kept = new Map<string, AskTurn[]>()

// Questions to Ask OnTask about one workspace (api/ask).
export function useAsk(userId: string, workspaceId: string) {
  const key = `${userId}:${workspaceId}`
  const [turns, setTurns] = useState<AskTurn[]>(() => kept.get(key) ?? [])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  const show = (next: AskTurn[]) => {
    kept.set(key, next)
    if (mounted.current) setTurns(next)
  }

  const ask = async (question: string) => {
    const text = question.trim()
    if (!text || busy) return
    const before = kept.get(key) ?? []
    // Asked again after an error: the question is there already.
    const last = before[before.length - 1]
    const history =
      last?.role === 'person' && last.text === text
        ? before.slice(0, -1)
        : before
    const asked: AskTurn[] = [...history, { role: 'person', text, names: [] }]
    show(asked)
    setBusy(true)
    setError(null)
    let problem: string | null = null
    try {
      const response = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId,
          question: text,
          history: history.map(turn => ({ role: turn.role, text: turn.text })),
          names: history.flatMap(turn => turn.names),
        }),
      })
      const answer = await response.json()
      if (response.ok)
        show([
          ...asked,
          { role: 'assistant', text: answer.answer, names: answer.names },
        ])
      else problem = answer.error
    } catch {
      problem = 'Couldn’t reach OnTask. Check your connection and try again.'
    }
    if (!mounted.current) return
    setBusy(false)
    setError(problem)
  }

  return {
    turns,
    busy,
    error,
    ask,
    clear: () => {
      show([])
      setError(null)
    },
  }
}
