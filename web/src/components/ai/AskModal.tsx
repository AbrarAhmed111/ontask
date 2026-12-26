'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import { ArrowUp, Loader2, Sparkles, SquarePen, X } from 'lucide-react'
import { ReferencedLines } from '@/components/ai/ReferencedText'
import { Modal } from '@/components/ui/Modal'
import { useAsk } from '@/hooks/useAsk'
import { MAX_QUESTION } from '@/lib/ai/ask'
import {
  PERSONAL_WORKSPACE_NAME,
  isPersonalWorkspace,
  workspacePath,
} from '@/lib/workspaces'
import type { Workspace } from '@/types/workspace'

const EXAMPLES = [
  'What should I do first today?',
  'What is late, and why?',
  'What is blocked, and by whom?',
  'How is the work going this week?',
]
const PERSONAL_EXAMPLES = [
  'What should I do first today?',
  'What is late?',
  'What is due this week?',
  'What did I finish lately?',
]

// Ask OnTask: questions in plain words about one workspace, answered from what
// this person can see in it. It answers; it changes nothing.
export function AskModal({
  userId,
  workspace,
  firstQuestion,
  onClose,
}: {
  userId: string
  workspace: Pick<Workspace, 'id' | 'name' | 'slug' | 'type'>
  // Asked right away.
  firstQuestion?: string
  onClose: () => void
}) {
  const personal = isPersonalWorkspace(workspace)
  const base = workspacePath(workspace)
  const { turns, busy, error, ask, clear } = useAsk(userId, workspace.id)
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLDivElement>(null)

  const started = useRef(false)
  useEffect(() => {
    if (started.current || !firstQuestion) return
    started.current = true
    void ask(firstQuestion)
  })
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'nearest' })
  }, [turns.length, busy, error])

  const put = (text: string) => {
    if (busy || !text.trim()) return
    void ask(text)
    setQuestion('')
    inputRef.current?.focus()
  }
  const last = turns[turns.length - 1]

  return (
    <Modal title="Ask OnTask" bare onClose={onClose}>
      <div className="flex shrink-0 items-center gap-2 border-b border-line py-3 pl-4 pr-3">
        <Sparkles size={16} aria-hidden className="shrink-0 text-violet-600" />
        <p className="min-w-0 flex-1 truncate text-sm font-bold text-ink">
          Ask OnTask
          <span className="ml-2 text-xs font-normal text-muted">
            {personal ? PERSONAL_WORKSPACE_NAME : workspace.name}
          </span>
        </p>
        {turns.length > 0 && !busy && (
          <button
            type="button"
            onClick={() => {
              clear()
              inputRef.current?.focus()
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            <SquarePen size={13} /> Start over
          </button>
        )}
        <button
          type="button"
          data-modal-close
          aria-label="Close"
          onClick={onClose}
          className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={16} />
        </button>
      </div>

      <div
        role="log"
        aria-label="Conversation"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4"
      >
        {turns.length === 0 && (
          <div>
            <p className="text-xs leading-5 text-muted">
              Ask about{' '}
              {personal
                ? 'your tasks, goals, projects and events.'
                : 'the tasks, goals, projects, people and events here.'}{' '}
              It answers from what you can see, and changes nothing.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              {(personal ? PERSONAL_EXAMPLES : EXAMPLES).map(example => (
                <button
                  key={example}
                  type="button"
                  onClick={() => put(example)}
                  className="rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)]"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn, index) =>
          turn.role === 'person' ? (
            <p
              key={index}
              className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[var(--ws-accent-soft,#e9f0ec)] px-3.5 py-2 text-sm leading-6 text-ink"
            >
              <span className="sr-only">You: </span>
              {turn.text}
            </p>
          ) : (
            <div key={index} className="break-words text-sm leading-6 text-ink">
              <span className="sr-only">OnTask: </span>
              <ReferencedLines
                text={turn.text}
                names={turn.names}
                base={base}
                onFollow={onClose}
              />
            </div>
          ),
        )}
        {busy && (
          <p
            role="status"
            className="flex items-center gap-2 text-xs text-muted"
          >
            <Loader2 size={13} className="animate-spin" /> Looking…
          </p>
        )}
        {error && (
          <p role="alert" className="text-xs leading-5 text-coral">
            {error}{' '}
            {last?.role === 'person' && (
              <button
                type="button"
                onClick={() => put(last.text)}
                className="font-semibold underline"
              >
                Ask again
              </button>
            )}
          </p>
        )}
        <div ref={endRef} />
      </div>

      <form
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          put(question)
        }}
        className="shrink-0 border-t border-line p-3"
      >
        <div className="flex items-end gap-2 rounded-xl border border-line bg-surface py-1.5 pl-3 pr-1.5 focus-within:border-sage focus-within:ring-4 focus-within:ring-sage/15">
          <textarea
            ref={inputRef}
            autoFocus
            rows={question.length > 60 || question.includes('\n') ? 3 : 1}
            aria-label="Your question"
            placeholder={turns.length > 0 ? 'Ask more…' : 'Ask a question…'}
            maxLength={MAX_QUESTION}
            value={question}
            onChange={event => setQuestion(event.target.value)}
            onKeyDown={event => {
              // Enter is the input method's while it is composing.
              if (
                event.key !== 'Enter' ||
                event.shiftKey ||
                event.nativeEvent.isComposing
              )
                return
              event.preventDefault()
              put(question)
            }}
            className="min-w-0 flex-1 resize-none bg-transparent py-1 text-base leading-6 text-ink outline-none placeholder:text-muted sm:text-sm"
          />
          <button
            type="submit"
            aria-label="Ask"
            disabled={busy || !question.trim()}
            className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 disabled:opacity-40"
          >
            <ArrowUp size={15} />
          </button>
        </div>
        <p className="mt-1.5 text-[10px] text-muted">
          Written by AI. Check what matters before you act on it.
        </p>
      </form>
    </Modal>
  )
}
