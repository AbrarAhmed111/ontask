'use client'

import { FormEvent, useEffect, useRef, useState } from 'react'
import {
  ArrowUp,
  CornerDownRight,
  Loader2,
  RotateCcw,
  Sparkles,
  Square,
  SquarePen,
  X,
} from 'lucide-react'
import { AnswerBody } from '@/components/ai/AnswerBody'
import { ProposalCard } from '@/components/ai/ProposalCard'
import { CopyButton } from '@/components/ui/CopyButton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import type { AskConversation } from '@/hooks/useAsk'
import { useCloseOnBack } from '@/hooks/useCloseOnBack'
import { useIsPhone } from '@/hooks/useIsPhone'
import { MAX_QUESTION } from '@/lib/ai/ask'
import { splitReferences } from '@/lib/ai/references'
import type { AskTurn } from '@/hooks/useAsk'
import { PERSONAL_WORKSPACE_NAME, workspacePath } from '@/lib/workspaces'
import type { Workspace } from '@/types/workspace'

const EXAMPLES = [
  'What should I do first today?',
  'What is late, and why?',
  'Remind me to call a client tomorrow',
  'How do I invite someone?',
]
const PERSONAL_EXAMPLES = [
  'What should I do first today?',
  'What is due this week?',
  'Remind me to pay the rent on Friday',
  'How do I get reminders?',
]

// An answer as words, with the real names in it.
const inWords = ({ text, names }: AskTurn) =>
  splitReferences(text, names)
    .map(piece => (typeof piece === 'string' ? piece : piece.name))
    .join('')

// Ask OnTask: a conversation in plain words about one workspace, answered from
// what this person can see in it. It can prepare a change, which the person then
// saves or drops (ProposalCard). Beside the page, or over it on a phone.
export function AskPanel({
  workspace,
  conversation,
  onClose,
}: {
  workspace: Workspace
  conversation: AskConversation
  onClose: () => void
}) {
  const { members, isPersonal } = useWorkspaceDetail()
  const isPhone = useIsPhone()
  const base = workspacePath(workspace)
  const { turns, busy, error, ask, stop, again, settle, clear } = conversation
  const [question, setQuestion] = useState('')
  const inputRef = useRef<HTMLTextAreaElement>(null)
  const logRef = useRef<HTMLDivElement>(null)
  // Follows the answer, unless somebody scrolled up to read.
  const atEnd = useRef(true)
  useCloseOnBack(onClose)

  // On a phone the keyboard would cover what there is to choose from.
  useEffect(() => {
    if (!window.matchMedia?.('(pointer: coarse)').matches)
      inputRef.current?.focus()
  }, [])
  useEffect(() => {
    const log = logRef.current
    if (log && atEnd.current) log.scrollTop = log.scrollHeight
  }, [turns, busy, error])

  const put = (text: string) => {
    if (busy || !text.trim()) return
    atEnd.current = true
    void ask(text)
    setQuestion('')
  }
  const last = turns[turns.length - 1]
  // A page opened from here would be behind it.
  const onFollow = isPhone ? onClose : undefined

  return (
    <aside
      role="dialog"
      aria-label="Ask OnTask"
      data-ask-panel
      onKeyDown={event => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        onClose()
      }}
      className={`fixed z-40 flex flex-col bg-panel text-ink print:hidden max-sm:inset-x-0 max-sm:top-[var(--visible-top)] max-sm:z-50 max-sm:h-[var(--visible-height)] max-sm:pb-[var(--home-bar)] max-sm:pt-[var(--status-bar)] sm:inset-y-0 sm:right-0 sm:w-[420px] sm:border-l sm:border-line sm:max-xl:shadow-2xl motion-safe:animate-[panelIn_200ms_ease-out]`}
    >
      <div className="flex min-h-14 shrink-0 items-center gap-1 border-b border-line py-2 pl-4 pr-2">
        <Sparkles size={16} aria-hidden className="shrink-0 text-violet-600" />
        <p className="ml-1 min-w-0 flex-1 truncate text-sm font-bold text-ink">
          Ask OnTask
          <span className="ml-2 text-xs font-normal text-muted">
            {isPersonal ? PERSONAL_WORKSPACE_NAME : workspace.name}
          </span>
        </p>
        {turns.length > 0 && (
          <button
            type="button"
            onClick={() => {
              clear()
              inputRef.current?.focus()
            }}
            className="inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-lg px-2 text-detail font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-11"
          >
            <SquarePen size={13} /> New chat
          </button>
        )}
        <button
          type="button"
          aria-label="Close"
          onClick={onClose}
          className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-11 max-sm:w-11"
        >
          <X size={17} />
        </button>
      </div>

      <div
        ref={logRef}
        role="log"
        // Line by line it would be read in pieces; the finished answer is below.
        aria-live="off"
        aria-label="Conversation"
        tabIndex={0}
        onScroll={event => {
          const log = event.currentTarget
          atEnd.current =
            log.scrollHeight - log.scrollTop - log.clientHeight < 40
        }}
        className="min-h-0 flex-1 space-y-5 overflow-y-auto overscroll-contain px-4 py-4 outline-none"
      >
        {turns.length === 0 && !busy && (
          <div>
            <p className="text-lg font-bold text-ink">How can I help?</p>
            <p className="mt-1 text-sm leading-6 text-muted">
              Ask about{' '}
              {isPersonal ? 'your work' : 'the work and the people here'}, or
              how something works in OnTask. I can also prepare a task or a
              change, which you then confirm.
            </p>
            <div className="mt-4 grid gap-2">
              {(isPersonal ? PERSONAL_EXAMPLES : EXAMPLES).map(example => (
                <button
                  key={example}
                  type="button"
                  onClick={() => put(example)}
                  className="rounded-xl border border-line bg-surface px-3.5 py-2.5 text-left text-sm font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)] max-sm:min-h-12"
                >
                  {example}
                </button>
              ))}
            </div>
          </div>
        )}
        {turns.map((turn, index) => {
          if (turn.role === 'person')
            return (
              <p
                key={index}
                className="ml-auto w-fit max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-br-md bg-[var(--ws-accent-soft,#e9f0ec)] px-3.5 py-2 text-sm leading-6 text-ink"
              >
                <span className="sr-only">You: </span>
                {turn.text}
              </p>
            )
          const newest = turn === last
          const writing = newest && busy
          return (
            <div
              key={index}
              className="space-y-3 break-words text-sm leading-6 text-ink"
            >
              <span className="sr-only">OnTask: </span>
              <AnswerBody
                turn={turn}
                base={base}
                timeZone={workspace.timezone}
                members={isPersonal ? [] : members}
                onFollow={onFollow}
              />
              {turn.proposal && (
                <ProposalCard
                  turn={turn}
                  proposal={turn.proposal}
                  base={base}
                  onFollow={onFollow}
                  onSettle={change => settle(turn, change)}
                />
              )}
              {turn.cut && (
                <p className="text-xs text-muted">
                  {turn.cut === 'stopped'
                    ? 'Stopped.'
                    : 'The answer broke off here.'}
                </p>
              )}
              {!writing && turn.text && (
                <div className="flex items-center gap-2">
                  <CopyButton value={inWords(turn)} name="Copy this answer" />
                  {newest && turn.state !== 'saved' && (
                    <button
                      type="button"
                      onClick={again}
                      className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-2 py-1 text-tiny font-bold text-[var(--ws-accent,#375b4b)] transition hover:border-[var(--ws-accent,#375b4b)]"
                    >
                      <RotateCcw size={11} /> Try again
                    </button>
                  )}
                </div>
              )}
              {newest && !busy && (turn.followUps?.length ?? 0) > 0 && (
                <div className="grid justify-items-start gap-1.5">
                  {turn.followUps!.map(next => (
                    <button
                      key={next}
                      type="button"
                      onClick={() => put(next)}
                      className="inline-flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-1.5 text-left text-xs font-semibold text-ink transition hover:border-[var(--ws-accent,#375b4b)] max-sm:min-h-10"
                    >
                      <CornerDownRight
                        size={12}
                        aria-hidden
                        className="shrink-0 text-muted"
                      />
                      {next}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )
        })}
        {busy && last?.role === 'person' && (
          <p className="flex items-center gap-2 text-xs text-muted">
            <Loader2 size={13} className="animate-spin" /> Looking…
          </p>
        )}
        {error ? (
          <p role="alert" className="text-xs leading-5 text-coral">
            {error}{' '}
            {last?.role === 'person' && (
              <button
                type="button"
                onClick={() => put(last.text)}
                className="font-semibold underline"
              >
                Try again
              </button>
            )}
          </p>
        ) : (
          !busy &&
          last?.role === 'person' && (
            <p className="text-xs text-muted">
              No answer yet.{' '}
              <button
                type="button"
                onClick={() => put(last.text)}
                className="font-semibold text-ink underline"
              >
                Try again
              </button>
            </p>
          )
        )}
      </div>
      <p role="status" className="sr-only">
        {busy ? 'Looking…' : last?.role === 'assistant' ? inWords(last) : ''}
      </p>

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
            rows={question.length > 45 || question.includes('\n') ? 3 : 1}
            aria-label="Your question"
            placeholder={turns.length > 0 ? 'Ask more…' : 'Ask or tell me…'}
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
          {busy ? (
            <button
              type="button"
              aria-label="Stop"
              title="Stop"
              onClick={() => {
                stop()
                inputRef.current?.focus()
              }}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 max-sm:h-10 max-sm:w-10"
            >
              <Square size={12} fill="currentColor" />
            </button>
          ) : (
            <button
              type="submit"
              aria-label="Ask"
              disabled={!question.trim()}
              className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 disabled:opacity-40 max-sm:h-10 max-sm:w-10"
            >
              <ArrowUp size={15} />
            </button>
          )}
        </div>
        <p className="mt-1.5 text-tiny text-muted">
          Written by AI. Check what matters before you act on it.
        </p>
      </form>
    </aside>
  )
}
