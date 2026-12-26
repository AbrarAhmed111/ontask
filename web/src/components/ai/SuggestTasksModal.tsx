'use client'

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react'
import { Loader2, Sparkles } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { MAX_WISH, SuggestedTask, readSuggestions } from '@/lib/ai/goalTasks'
import type { Goal } from '@/types/workspace'

type Row = SuggestedTask & { key: number; picked: boolean }

// Tasks the AI suggests for a Goal. The person picks and rewords them; only
// what they pick is added.
export function SuggestTasksModal({
  goal,
  onAdd,
  onClose,
}: {
  goal: Pick<Goal, 'id' | 'name'>
  onAdd: (event: FormEvent, tasks: SuggestedTask[]) => void
  onClose: () => void
}) {
  const [rows, setRows] = useState<Row[]>([])
  const [wish, setWish] = useState('')
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const picked = rows.filter(row => row.picked && row.title.trim())

  const suggest = useCallback(
    async (wanted: string) => {
      setBusy(true)
      setError(null)
      try {
        const response = await fetch('/api/goal-tasks', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ goalId: goal.id, wish: wanted }),
        })
        const answer = await response.json()
        if (response.ok)
          setRows(
            readSuggestions(answer.tasks).map((task, key) => ({
              ...task,
              key,
              picked: true,
            })),
          )
        else setError(answer.error)
      } catch {
        setError('Couldn’t reach OnTask. Check your connection and try again.')
      }
      setBusy(false)
    },
    [goal.id],
  )
  const started = useRef(false)
  useEffect(() => {
    if (started.current) return
    started.current = true
    void suggest('')
  }, [suggest])

  const change = (key: number, part: Partial<Row>) =>
    setRows(current =>
      current.map(row => (row.key === key ? { ...row, ...part } : row)),
    )

  return (
    <Modal eyebrow={goal.name} title="Suggested tasks" onClose={onClose} fill>
      <form
        className="mb-4 flex shrink-0 gap-2"
        onSubmit={event => {
          event.preventDefault()
          if (!busy) void suggest(wish)
        }}
      >
        <input
          type="text"
          aria-label="What to keep in mind"
          placeholder="Only the design part, smaller steps…"
          maxLength={MAX_WISH}
          value={wish}
          onChange={event => setWish(event.target.value)}
          className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15 sm:text-sm"
        />
        <Button type="submit" variant="secondary" disabled={busy}>
          <Sparkles size={14} /> Again
        </Button>
      </form>
      {error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}
      <form
        className="flex min-h-0 flex-1 flex-col"
        onSubmit={event => {
          event.preventDefault()
          if (picked.length === 0) return
          onAdd(
            event,
            picked.map(({ title, note, priority }) => ({
              title: title.trim(),
              note,
              priority,
            })),
          )
        }}
      >
        <div
          aria-busy={busy}
          className="-mx-1 min-h-0 flex-1 overflow-y-auto px-1 pb-1"
        >
          {busy ? (
            <div role="status" className="space-y-2">
              <span className="sr-only">Thinking of tasks…</span>
              {[0, 1, 2, 3].map(i => (
                <Skeleton key={i} className="h-14 rounded-xl" />
              ))}
            </div>
          ) : (
            <ul className="space-y-2">
              {rows.map(row => (
                <li
                  key={row.key}
                  className={`flex items-start gap-3 rounded-xl border px-3 py-2.5 transition ${row.picked ? 'border-line bg-surface' : 'border-line/60 bg-surface/40'}`}
                >
                  <input
                    type="checkbox"
                    aria-label={`Add “${row.title}”`}
                    checked={row.picked}
                    onChange={event =>
                      change(row.key, { picked: event.target.checked })
                    }
                    className="mt-1.5 h-4 w-4 shrink-0 accent-[var(--ws-accent,#375b4b)]"
                  />
                  <div className="min-w-0 flex-1">
                    <input
                      type="text"
                      aria-label="Title"
                      maxLength={200}
                      value={row.title}
                      onChange={event =>
                        change(row.key, { title: event.target.value })
                      }
                      className={`w-full rounded border-b border-transparent bg-transparent text-base font-semibold leading-6 outline-none focus:border-sage sm:text-sm ${row.picked ? 'text-ink' : 'text-muted'}`}
                    />
                    {row.note && (
                      <p className="text-xs leading-5 text-muted">{row.note}</p>
                    )}
                  </div>
                  {row.priority && (
                    <span className="mt-1 shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold capitalize text-muted">
                      {row.priority}
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className="mt-4 flex shrink-0 items-center justify-end gap-2 border-t border-line/70 py-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || picked.length === 0}>
            {busy && <Loader2 size={14} className="animate-spin" />}
            {picked.length === 1 ? 'Add 1 task' : `Add ${picked.length} tasks`}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
