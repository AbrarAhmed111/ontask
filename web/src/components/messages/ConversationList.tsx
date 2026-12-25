'use client'

import { useState } from 'react'
import { BellOff, Search } from 'lucide-react'
import { ConversationFace } from '@/components/messages/ConversationFace'
import {
  Conversation,
  conversationPreview,
  conversationTitle,
  listTime,
  searchConversations,
} from '@/lib/messages/messages'

export function ConversationList({
  conversations,
  openId,
  meId,
  onlineUserIds,
  onOpen,
}: {
  conversations: Conversation[]
  openId: string | null
  meId: string
  onlineUserIds: Set<string>
  onOpen: (id: string) => void
}) {
  const [query, setQuery] = useState('')
  const shown = searchConversations(conversations, query, meId)
  return (
    <>
      <label className="mx-3 mb-2 flex items-center gap-2 rounded-lg border border-line bg-surface px-2.5 focus-within:border-[var(--ws-accent,#375b4b)]">
        <Search size={13} className="shrink-0 text-muted" />
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Find a person or group"
          aria-label="Find a person or group"
          className="min-w-0 flex-1 bg-transparent py-2 text-xs text-ink outline-none placeholder:text-muted"
        />
      </label>
      <ul className="min-h-0 flex-1 space-y-0.5 overflow-y-auto px-2 pb-2">
        {shown.map(conversation => {
          const isOpen = conversation.id === openId
          const isUnread = conversation.unread > 0
          return (
            <li key={conversation.id}>
              <button
                type="button"
                aria-current={isOpen || undefined}
                onClick={() => onOpen(conversation.id)}
                className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2.5 text-left transition ${
                  isOpen
                    ? 'bg-[var(--ws-accent-soft,#e9f0ec)]'
                    : 'hover:bg-slate-100'
                }`}
              >
                <ConversationFace
                  conversation={conversation}
                  meId={meId}
                  onlineUserIds={onlineUserIds}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-baseline gap-2">
                    <span
                      className={`min-w-0 flex-1 truncate text-xs text-ink ${isUnread ? 'font-bold' : 'font-semibold'}`}
                    >
                      {conversationTitle(conversation, meId)}
                    </span>
                    {conversation.muted && (
                      <BellOff
                        size={11}
                        aria-label="Muted"
                        className="shrink-0 self-center text-muted"
                      />
                    )}
                    {conversation.lastMessageAt && (
                      <span className="shrink-0 text-[10px] text-muted">
                        {listTime(conversation.lastMessageAt)}
                      </span>
                    )}
                  </span>
                  <span className="mt-0.5 flex items-center gap-2">
                    <span
                      className={`min-w-0 flex-1 truncate text-[11px] ${isUnread ? 'font-semibold text-ink' : 'text-muted'}`}
                    >
                      {conversationPreview(conversation, meId)}
                    </span>
                    {isUnread && (
                      <span
                        className={`grid h-4 min-w-4 shrink-0 place-items-center rounded-full px-1 text-[10px] font-bold ${
                          conversation.muted
                            ? 'bg-slate-100 text-muted'
                            : 'bg-[var(--ws-accent,#375b4b)] text-on-accent'
                        }`}
                      >
                        {conversation.unread > 99 ? '99+' : conversation.unread}
                        <span className="sr-only"> unread</span>
                      </span>
                    )}
                  </span>
                </span>
              </button>
            </li>
          )
        })}
        {shown.length === 0 && (
          <li className="px-3 py-6 text-center text-xs text-muted">
            {query ? 'Nobody by that name here.' : 'No conversations yet.'}
          </li>
        )}
      </ul>
    </>
  )
}
