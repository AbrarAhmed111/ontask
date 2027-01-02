'use client'

import { FormEvent, KeyboardEvent, ReactNode, useRef, useState } from 'react'
import { Pencil, Send, Trash2, X } from 'lucide-react'
import { MentionTextarea } from '@/components/mentions/MentionTextarea'
import {
  MentionRange,
  mentionedUserIds,
  mentionsFromText,
} from '@/lib/mentions'
import type { WorkspaceMember } from '@/types/workspace'
import { timeAgo } from '@/lib/time'

type Note = {
  id: string
  content: string
  mentions?: string[]
  createdAt: string
  updatedAt: string
}

const FIELD_CLASS =
  'resize-none rounded-lg border border-line bg-surface px-2.5 py-2 text-xs text-ink outline-none placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15'

// Ctrl+Enter (or Cmd+Enter) sends, since Enter makes a new line.
const sendOnCtrlEnter = (event: KeyboardEvent<HTMLTextAreaElement>) => {
  if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey)) return
  event.preventDefault()
  event.currentTarget.form?.requestSubmit()
}

// A list of notes with a box to write one: a task's shared notes, or a person's
// private ones.
export function NotesThread<T extends Note>({
  notes,
  empty,
  placeholder,
  maxLength,
  composerFirst = false,
  authorOf,
  canEdit = () => true,
  onAdd,
  onUpdate,
  onDelete,
  onTyping,
  mentionable,
  userId,
}: {
  notes: T[]
  // Said when there are none.
  empty: string
  placeholder: string
  maxLength?: number
  composerFirst?: boolean
  // Left out where every note is the reader's own.
  authorOf?: (note: T) => ReactNode
  canEdit?: (note: T) => boolean
  // False, or a promise of it, when it was not saved: the text comes back.
  onAdd: (content: string, mentions: string[]) => boolean | Promise<boolean>
  onUpdate: (id: string, content: string, mentions: string[]) => unknown
  onDelete: (id: string) => unknown
  onTyping?: () => void
  // Who can be named with an @; left out where nobody can.
  mentionable?: WorkspaceMember[]
  userId?: string
}) {
  const [draft, setDraft] = useState('')
  const [named, setNamed] = useState<MentionRange[]>([])
  const [editNamed, setEditNamed] = useState<MentionRange[]>([])
  const [editingId, setEditingId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState('')

  const composerRef = useRef<HTMLFormElement>(null)
  const editRef = useRef<HTMLFormElement>(null)

  const handleAdd = async (event: FormEvent) => {
    event.preventDefault()
    const content = draft.trim()
    if (!content) return
    setDraft('')
    setNamed([])
    if (!(await onAdd(content, mentionedUserIds(named))))
      setDraft(current => current || content)
  }
  const handleSaveEdit = (event: FormEvent) => {
    event.preventDefault()
    const content = editDraft.trim()
    if (!editingId || !content) return
    onUpdate(editingId, content, mentionedUserIds(editNamed))
    setEditingId(null)
  }

  const composer = (
    <form
      ref={composerRef}
      onSubmit={handleAdd}
      className="flex items-start gap-2"
    >
      {mentionable ? (
        <div className="min-w-0 flex-1">
          <MentionTextarea
            value={{ text: draft, mentions: named }}
            onChange={next => {
              setDraft(next.text)
              setNamed(next.mentions)
              onTyping?.()
            }}
            members={mentionable}
            exclude={userId ? [userId] : undefined}
            ariaLabel="New note"
            placeholder={placeholder}
            maxLength={maxLength}
            rows={2}
            onSubmitShortcut={() => composerRef.current?.requestSubmit()}
          />
        </div>
      ) : (
        <textarea
          value={draft}
          onChange={event => {
            setDraft(event.target.value)
            onTyping?.()
          }}
          onKeyDown={sendOnCtrlEnter}
          aria-label="New note"
          placeholder={placeholder}
          maxLength={maxLength}
          rows={2}
          className={`min-w-0 flex-1 ${FIELD_CLASS}`}
        />
      )}
      <button
        type="submit"
        aria-label="Add note"
        disabled={!draft.trim()}
        className="shrink-0 rounded-lg bg-[var(--ws-accent,#375b4b)] p-2.5 text-on-accent transition hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Send size={14} />
      </button>
    </form>
  )

  return (
    <div className="space-y-3">
      {composerFirst && composer}
      {notes.length === 0 ? (
        <p className="text-detail text-muted">{empty}</p>
      ) : (
        <ul className="space-y-2">
          {notes.map(note => (
            <li
              key={note.id}
              className="animate-[slideInFade_260ms_ease-out] rounded-lg border border-line bg-surface px-3 py-2"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-tiny font-semibold text-ink">
                  {authorOf?.(note)}
                  {authorOf && ' '}
                  <span className="font-normal text-muted">
                    {timeAgo(note.createdAt)}
                    {note.updatedAt !== note.createdAt ? ' · edited' : ''}
                  </span>
                </p>
                {canEdit(note) && editingId !== note.id && (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      aria-label="Edit note"
                      onClick={() => {
                        setEditingId(note.id)
                        setEditDraft(note.content)
                        setEditNamed(
                          mentionsFromText(
                            note.content,
                            (mentionable ?? []).filter(member =>
                              note.mentions?.includes(member.userId),
                            ),
                          ),
                        )
                      }}
                      className="rounded p-1 text-muted transition hover:bg-slate-100 hover:text-ink"
                    >
                      <Pencil size={12} />
                    </button>
                    <button
                      type="button"
                      aria-label="Delete note"
                      onClick={() => onDelete(note.id)}
                      className="rounded p-1 text-muted transition hover:bg-coral/10 hover:text-coral"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>
              {editingId === note.id ? (
                <form
                  ref={editRef}
                  onSubmit={handleSaveEdit}
                  className="mt-2 space-y-2"
                >
                  {mentionable ? (
                    <MentionTextarea
                      autoFocus
                      value={{ text: editDraft, mentions: editNamed }}
                      onChange={next => {
                        setEditDraft(next.text)
                        setEditNamed(next.mentions)
                        onTyping?.()
                      }}
                      members={mentionable}
                      exclude={userId ? [userId] : undefined}
                      ariaLabel="Note"
                      maxLength={maxLength}
                      rows={2}
                      onSubmitShortcut={() => editRef.current?.requestSubmit()}
                    />
                  ) : (
                    <textarea
                      autoFocus
                      aria-label="Note"
                      // To go on writing where the note ends.
                      onFocus={event => {
                        const { length } = event.target.value
                        event.target.setSelectionRange(length, length)
                      }}
                      value={editDraft}
                      maxLength={maxLength}
                      onChange={event => {
                        setEditDraft(event.target.value)
                        onTyping?.()
                      }}
                      onKeyDown={sendOnCtrlEnter}
                      rows={2}
                      className={`w-full ${FIELD_CLASS}`}
                    />
                  )}
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg px-2 py-1 text-tiny font-semibold text-muted transition hover:bg-slate-100"
                    >
                      <X size={11} className="inline" /> Cancel
                    </button>
                    <button
                      type="submit"
                      className="rounded-lg bg-[var(--ws-accent,#375b4b)] px-2.5 py-1 text-tiny font-semibold text-on-accent transition hover:opacity-90"
                    >
                      Save
                    </button>
                  </div>
                </form>
              ) : (
                <p className="mt-1.5 whitespace-pre-wrap text-xs leading-5 text-ink [overflow-wrap:anywhere]">
                  {note.content}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {!composerFirst && composer}
    </div>
  )
}
