'use client'

import { ReactNode } from 'react'
import { useChatHere } from '@/components/messages/ChatContext'
import { Skeleton } from '@/components/ui/Skeleton'
import type { useFoundMessages } from '@/hooks/useFoundMessages'
import { messagePreview } from '@/lib/messages/liveList'
import { Message, conversationTitle, listTime } from '@/lib/messages/messages'

// Around what was looked for, so that it can be seen in a long message.
function Excerpt({ text, query }: { text: string; query?: string }) {
  const word = query?.trim().toLowerCase()
  const at = word ? text.toLowerCase().indexOf(word) : -1
  if (!word || at === -1) return <>{text}</>
  const from = at > 40 ? at - 30 : 0
  return (
    <>
      {from > 0 && '…'}
      {text.slice(from, at)}
      <mark className="rounded bg-amber-100 text-amber-900">
        {text.slice(at, at + word.length)}
      </mark>
      {text.slice(at + word.length)}
    </>
  )
}

export function FoundMessages({
  result: { found, failed, hasMore, showMore },
  query,
  showConversation = false,
  empty,
  onOpen,
}: {
  result: ReturnType<typeof useFoundMessages>
  query?: string
  // Names the conversation each one is in.
  showConversation?: boolean
  empty: ReactNode
  onOpen: (message: Message) => void
}) {
  const { conversations, me } = useChatHere()
  if (failed)
    return (
      <p role="alert" className="px-3 py-6 text-center text-xs text-coral">
        Couldn’t search the messages.
      </p>
    )
  if (!found)
    return (
      <div className="space-y-2 p-2">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
      </div>
    )
  if (found.length === 0)
    return (
      <p className="px-3 py-6 text-center text-xs leading-5 text-muted">
        {empty}
      </p>
    )
  return (
    <ul className="space-y-0.5">
      {found.map(message => {
        const conversation = conversations.find(
          c => c.id === message.conversationId,
        )
        return (
          <li key={message.id}>
            <button
              type="button"
              onClick={() => onOpen(message)}
              className="block w-full rounded-lg px-2.5 py-2 text-left transition hover:bg-slate-100"
            >
              <span className="flex items-baseline gap-2 text-[11px]">
                <span className="min-w-0 flex-1 truncate font-semibold text-ink">
                  {message.authorId === me.id ? 'You' : message.authorName}
                  {showConversation && conversation && (
                    <span className="font-normal text-muted">
                      {conversation.kind === 'group'
                        ? ` in ${conversationTitle(conversation, me.id)}`
                        : message.authorId === me.id
                          ? ` to ${conversationTitle(conversation, me.id)}`
                          : ''}
                    </span>
                  )}
                </span>
                <span className="shrink-0 text-[10px] text-muted">
                  {listTime(message.createdAt)}
                </span>
              </span>
              <span className="mt-0.5 line-clamp-2 text-[11px] leading-4 text-muted [overflow-wrap:anywhere]">
                <Excerpt text={messagePreview(message)} query={query} />
              </span>
            </button>
          </li>
        )
      })}
      {hasMore && (
        <li className="py-1 text-center">
          <button
            type="button"
            onClick={showMore}
            className="rounded-lg px-3 py-1.5 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
          >
            Show more
          </button>
        </li>
      )}
    </ul>
  )
}
