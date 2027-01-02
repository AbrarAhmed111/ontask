'use client'

import { useState } from 'react'
import { X } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { FoundMessages } from '@/components/messages/FoundMessages'
import { SearchField } from '@/components/messages/SearchField'
import { useConversationPeople } from '@/hooks/useConversationPeople'
import { FoundKind, useFoundMessages } from '@/hooks/useFoundMessages'
import {
  Conversation,
  Message,
  MessageRow,
  nameOf,
  rowToMessage,
} from '@/lib/messages/messages'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast } from '@/lib/toast'

const KINDS: { id: FoundKind; label: string }[] = [
  { id: 'files', label: 'With files' },
  { id: 'media', label: 'Pictures and videos' },
  { id: 'links', label: 'With links' },
  { id: 'mentions', label: 'That mention me' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'saved', label: 'Saved by me' },
]
const select =
  'min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 py-1.5 text-detail text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]'

// Looks through one conversation: by words, by who wrote it, by what is in it,
// or by going to a day.
export function ConversationSearch({
  conversation,
  onOpenMessage,
  onClose,
}: {
  conversation: Conversation
  onOpenMessage: (message: Message) => void
  onClose: () => void
}) {
  const { workspaceId } = useChatHere()
  const people = useConversationPeople(conversation)
  const [text, setText] = useState('')
  const [kind, setKind] = useState<FoundKind | ''>('')
  const [authorId, setAuthorId] = useState('')
  const hasQuery = Boolean(text.trim() || kind || authorId)
  const result = useFoundMessages(
    hasQuery
      ? {
          workspaceId,
          conversationId: conversation.id,
          text,
          kind: kind || undefined,
          authorId: authorId || null,
        }
      : null,
  )

  const goToDay = async (day: string) => {
    if (!day) return
    const { data, error } = await createClient()
      .from('messages')
      .select('*')
      .eq('conversation_id', conversation.id)
      .is('thread_root_id', null)
      .gte('created_at', new Date(`${day}T00:00`).toISOString())
      .order('created_at', { ascending: true })
      .limit(1)
    if (error) return showErrorToast('Couldn’t go to that day.')
    const first = (data as unknown as MessageRow[])[0]
    if (!first) return showErrorToast('Nothing was written since that day.')
    onOpenMessage(rowToMessage(first))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-3 pt-2.5">
        <SearchField
          autoFocus
          value={text}
          onChange={setText}
          label="Search this conversation"
          className="flex-1"
        />
        <button
          type="button"
          aria-label="Close the search"
          onClick={onClose}
          className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
      <div className="flex gap-1.5 px-3 pt-2">
        <select
          value={authorId}
          aria-label="Written by"
          onChange={event => setAuthorId(event.target.value)}
          className={select}
        >
          <option value="">By anyone</option>
          {people.list.map(person => (
            <option key={person.userId} value={person.userId}>
              {nameOf(person)}
            </option>
          ))}
        </select>
        <select
          value={kind}
          aria-label="What is in it"
          onChange={event => setKind(event.target.value as FoundKind | '')}
          className={select}
        >
          <option value="">Any message</option>
          {KINDS.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <label className="flex items-center justify-between gap-2 border-b border-line px-3 py-2 text-detail text-muted">
        Go to a day
        <input
          type="date"
          onChange={event => void goToDay(event.target.value)}
          className="rounded-lg border border-line bg-surface px-2 py-1 text-detail text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
        />
      </label>
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {hasQuery ? (
          <FoundMessages
            result={result}
            query={text}
            empty="Nothing like that in this conversation."
            onOpen={onOpenMessage}
          />
        ) : (
          <p className="px-3 py-6 text-center text-xs leading-5 text-muted">
            Search for words, or choose who wrote it or what is in it.
          </p>
        )}
      </div>
    </div>
  )
}
