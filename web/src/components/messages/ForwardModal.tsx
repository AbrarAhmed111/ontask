'use client'

import { useState } from 'react'
import { Check, Forward, Loader2 } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import {
  ConversationFace,
  PersonFace,
} from '@/components/messages/ConversationFace'
import { SearchField } from '@/components/messages/SearchField'
import { Modal } from '@/components/ui/Modal'
import { messagePreview } from '@/lib/messages/liveList'
import {
  Message,
  conversationTitle,
  hasClients,
  nameOf,
  otherPerson,
  searchConversations,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

// Sends a message on to other conversations, one click each.
export function ForwardModal({
  message,
  onClose,
}: {
  message: Message
  onClose: () => void
}) {
  const { conversations, people, me, store, actions } = useChatHere()
  const [query, setQuery] = useState('')
  const [sent, setSent] = useState<string[]>([])
  const [busy, setBusy] = useState<string | null>(null)
  const shown = searchConversations(
    conversations.filter(c => c.canWrite),
    query,
    me.id,
  )
  const known = new Set(conversations.map(c => otherPerson(c, me.id)?.userId))
  const others = people.filter(
    p =>
      !known.has(p.userId) &&
      nameOf(p).toLowerCase().includes(query.trim().toLowerCase()),
  )

  const forward = async (key: string, find: () => Promise<string | null>) => {
    if (busy) return
    setBusy(key)
    const id = await find()
    const problem = id ? await store.forward(message, id) : null
    setBusy(null)
    if (problem) showErrorToast(problem)
    // Somebody new is a conversation of their own from now on.
    else if (id) setSent(current => [...current, id])
  }
  const button = (key: string, label: string, run: () => void) => (
    <button
      type="button"
      disabled={busy !== null || sent.includes(key)}
      aria-label={
        sent.includes(key) ? `Sent to ${label}` : `Forward to ${label}`
      }
      onClick={run}
      className="grid h-8 w-8 place-items-center rounded-lg text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100 disabled:opacity-60"
    >
      {busy === key ? (
        <Loader2 size={14} className="animate-spin" />
      ) : sent.includes(key) ? (
        <Check size={14} />
      ) : (
        <Forward size={14} />
      )}
    </button>
  )

  return (
    <Modal title="Forward" onClose={onClose}>
      <p className="mb-3 truncate border-l-2 border-[var(--ws-accent,#375b4b)] pl-2.5 text-xs text-muted">
        {messagePreview(message)}
      </p>
      <SearchField
        value={query}
        onChange={setQuery}
        label="Find a person or group"
      />
      <ul className="mt-2 max-h-72 space-y-0.5 overflow-y-auto">
        {shown.map(conversation => {
          const title = conversationTitle(conversation, me.id)
          return (
            <li
              key={conversation.id}
              className="flex items-center gap-2.5 px-1 py-1.5"
            >
              <ConversationFace
                conversation={conversation}
                className="h-7 w-7 text-[10px]"
              />
              <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                {title}
                {hasClients(conversation) && (
                  <span className="ml-1.5 font-normal text-muted">
                    clients can read it
                  </span>
                )}
              </span>
              {button(
                conversation.id,
                title,
                () =>
                  void forward(conversation.id, async () => conversation.id),
              )}
            </li>
          )
        })}
        {others.map(person => (
          <li
            key={person.userId}
            className="flex items-center gap-2.5 px-1 py-1.5"
          >
            <PersonFace person={person} className="h-7 w-7 text-[10px]" />
            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
              {nameOf(person)}
              {person.kind === 'client' && (
                <span className="ml-1.5 font-normal text-muted">client</span>
              )}
            </span>
            {button(
              person.userId,
              nameOf(person),
              () =>
                void forward(person.userId, async () => {
                  const started = await actions.startDirect(person.userId)
                  if (started.success) return started.id
                  showErrorToast(started.error)
                  return null
                }),
            )}
          </li>
        ))}
        {shown.length + others.length === 0 && (
          <li className="py-6 text-center text-xs text-muted">
            Nobody by that name here.
          </li>
        )}
      </ul>
    </Modal>
  )
}
