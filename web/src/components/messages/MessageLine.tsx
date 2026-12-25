'use client'

import { KeyboardEvent, useState } from 'react'
import { Pencil, Trash2 } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import {
  ConversationPerson,
  MAX_MESSAGE,
  ThreadLine,
  clockTime,
  linkParts,
} from '@/lib/messages/messages'

const Rule = ({ label, isNew }: { label: string; isNew?: boolean }) => (
  <div
    className={`my-3 flex items-center gap-3 px-4 text-[10px] font-semibold ${isNew ? 'text-coral' : 'text-muted'}`}
  >
    <span className={`h-px flex-1 ${isNew ? 'bg-coral/40' : 'bg-line'}`} />
    {label}
    <span className={`h-px flex-1 ${isNew ? 'bg-coral/40' : 'bg-line'}`} />
  </div>
)

export function MessageLine({
  line: { message, day, isFirstNew, startsGroup },
  author,
  isMine,
  onEdit,
  onDelete,
  onRetry,
  onDiscard,
}: {
  line: ThreadLine
  // As they are now; somebody who left is known by the name they had.
  author: ConversationPerson | undefined
  isMine: boolean
  onEdit: (body: string) => Promise<boolean>
  onDelete: () => void
  onRetry: () => void
  onDiscard: () => void
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const name = author?.fullName || author?.email || message.authorName
  const mayChange = isMine && !message.state && !message.deletedAt

  const save = async () => {
    const body = draft?.trim()
    if (!body || busy) return
    if (body === message.body) {
      setDraft(null)
      return
    }
    setBusy(true)
    const saved = await onEdit(body)
    setBusy(false)
    if (saved) setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') setDraft(null)
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      void save()
    }
  }

  return (
    <li>
      {day && <Rule label={day} />}
      {isFirstNew && <Rule label="New" isNew />}
      {message.kind === 'info' ? (
        <p className="px-4 py-1 text-center text-[11px] text-muted">
          <span className="font-semibold">{name}</span> {message.body}
        </p>
      ) : (
        <div
          className={`group relative flex gap-3 px-4 py-0.5 hover:bg-slate-100/60 ${startsGroup ? 'mt-3' : ''}`}
        >
          <span className="w-8 shrink-0">
            {startsGroup && (
              <Avatar
                person={{
                  fullName: name,
                  avatarUrl: author?.avatarUrl,
                }}
                className="h-8 w-8 text-[11px]"
              />
            )}
          </span>
          <div className="min-w-0 flex-1">
            {startsGroup && (
              <p className="flex items-baseline gap-2">
                <span className="truncate text-xs font-bold text-ink">
                  {name}
                </span>
                <time
                  dateTime={message.createdAt}
                  className="shrink-0 text-[10px] text-muted"
                >
                  {clockTime(message.createdAt)}
                </time>
              </p>
            )}
            {draft !== null ? (
              <div className="py-1">
                <textarea
                  autoFocus
                  value={draft}
                  maxLength={MAX_MESSAGE}
                  aria-label="Correct the message"
                  rows={Math.min(8, draft.split('\n').length + 1)}
                  onChange={event => setDraft(event.target.value)}
                  onKeyDown={onKeyDown}
                  className="w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-[13px] leading-5 text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
                />
                <div className="mt-1 flex justify-end gap-2">
                  <Button variant="ghost" onClick={() => setDraft(null)}>
                    Cancel
                  </Button>
                  <Button
                    disabled={busy || !draft.trim()}
                    onClick={() => void save()}
                  >
                    Save
                  </Button>
                </div>
              </div>
            ) : message.deletedAt ? (
              <p className="text-[13px] italic leading-5 text-muted">
                Message deleted
              </p>
            ) : (
              <p
                className={`whitespace-pre-wrap text-[13px] leading-5 text-ink [overflow-wrap:anywhere] ${message.state ? 'opacity-60' : ''}`}
              >
                {linkParts(message.body).map((part, index) =>
                  part.href ? (
                    <a
                      key={index}
                      href={part.href}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[var(--ws-accent,#375b4b)] underline underline-offset-2"
                    >
                      {part.text}
                    </a>
                  ) : (
                    part.text
                  ),
                )}
                {message.editedAt && (
                  <span className="ml-1.5 text-[10px] text-muted">
                    (edited)
                  </span>
                )}
              </p>
            )}
            {message.state === 'failed' && (
              <p role="alert" className="text-[11px] text-coral">
                Not sent.{' '}
                <button
                  type="button"
                  onClick={onRetry}
                  className="font-semibold underline"
                >
                  Try again
                </button>{' '}
                or{' '}
                <button
                  type="button"
                  onClick={onDiscard}
                  className="font-semibold underline"
                >
                  discard it
                </button>
              </p>
            )}
          </div>
          {mayChange && draft === null && (
            <span className="absolute -top-3 right-4 flex rounded-lg border border-line bg-panel opacity-0 shadow-sm transition focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:static [@media(hover:none)]:self-start [@media(hover:none)]:opacity-100">
              <button
                type="button"
                aria-label="Edit message"
                onClick={() => setDraft(message.body)}
                className="rounded-l-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <Pencil size={12} />
              </button>
              <button
                type="button"
                aria-label="Delete message"
                onClick={onDelete}
                className="rounded-r-lg p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral"
              >
                <Trash2 size={12} />
              </button>
            </span>
          )}
        </div>
      )}
    </li>
  )
}
