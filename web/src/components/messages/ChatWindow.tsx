'use client'

import { useCallback, useState } from 'react'
import { ArrowLeft, Maximize2, Minus, X } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { ConversationFace } from '@/components/messages/ConversationFace'
import {
  headerButton,
  useConversationLine,
} from '@/components/messages/ConversationHeader'
import {
  ConversationView,
  JumpTarget,
} from '@/components/messages/ConversationView'
import {
  PersonButton,
  useOpenProfile,
} from '@/components/profile/ProfileContext'
import {
  Conversation,
  conversationTitle,
  otherPerson,
} from '@/lib/messages/messages'

const Count = ({ count }: { count: number }) =>
  count > 0 ? (
    <span
      // Anew for every message, so that it moves once.
      key={count}
      className="grid h-4 min-w-4 shrink-0 place-items-center rounded-full bg-coral px-1 text-[10px] font-bold text-on-accent motion-safe:animate-[badgePop_260ms_ease-out]"
    >
      {count > 99 ? '99+' : count}
      <span className="sr-only"> unread</span>
    </span>
  ) : null

// One conversation, floating over the page. On a phone it is the whole screen.
export function ChatWindow({
  conversation,
  minimized,
  isFull,
  target,
  onTargetReached,
  onMinimize,
  onExpand,
  onClose,
}: {
  conversation: Conversation
  minimized: boolean
  isFull: boolean
  target: JumpTarget | null
  onTargetReached: () => void
  onMinimize: (minimized: boolean) => void
  // To the Inbox.
  onExpand: () => void
  onClose: () => void
}) {
  const { me } = useChatHere()
  const [threadId, setThreadId] = useState<string | null>(null)
  const line = useConversationLine(conversation)
  const title = conversationTitle(conversation, me.id)
  const onThread = useCallback((id: string | null) => setThreadId(id), [])

  const other =
    conversation.kind === 'direct'
      ? otherPerson(conversation, me.id)
      : undefined
  const hasProfile = Boolean(useOpenProfile(other?.userId))
  const face = (
    <ConversationFace
      conversation={conversation}
      className="block h-8 w-8 text-[11px]"
    />
  )

  if (minimized)
    return (
      <div className="pointer-events-auto flex w-[12.5rem] items-center gap-1 rounded-t-xl border border-b-0 border-line bg-panel py-1.5 pl-2 pr-1 shadow-lg motion-safe:animate-[messageIn_180ms_ease-out]">
        <button
          type="button"
          aria-label={`Open the chat with ${title}`}
          onClick={() => onMinimize(false)}
          className="flex min-w-0 flex-1 items-center gap-2 text-left"
        >
          <ConversationFace
            conversation={conversation}
            className="h-6 w-6 text-[9px]"
          />
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
            {title}
          </span>
          <Count count={conversation.unread} />
        </button>
        <button
          type="button"
          aria-label={`Close the chat with ${title}`}
          onClick={onClose}
          className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={13} />
        </button>
      </div>
    )

  return (
    <section
      role="dialog"
      aria-label={`Chat: ${title}`}
      onKeyDown={event => {
        if (event.key === 'Escape' && !threadId) onMinimize(true)
      }}
      className={`pointer-events-auto flex flex-col overflow-hidden bg-panel ${
        isFull
          ? 'fixed inset-0 z-50 pt-[var(--status-bar)] pb-[env(safe-area-inset-bottom)] motion-safe:animate-[panelIn_200ms_ease-out]'
          : 'h-[min(30rem,calc(100dvh-5rem))] w-[20.5rem] rounded-t-2xl border border-b-0 border-line shadow-2xl motion-safe:animate-[modalIn_180ms_ease-out]'
      }`}
    >
      <header className="flex items-center gap-1 border-b border-line py-2 pl-3 pr-1.5">
        {isFull && (
          <button
            type="button"
            aria-label="All conversations"
            onClick={onClose}
            className={`-ml-2 ${headerButton}`}
          >
            <ArrowLeft size={16} />
          </button>
        )}
        {hasProfile && (
          <PersonButton
            userId={other?.userId}
            name={title}
            className="mr-1.5 shrink-0 rounded-full"
          >
            {face}
          </PersonButton>
        )}
        <button
          type="button"
          onClick={() => (isFull ? onExpand() : onMinimize(true))}
          aria-label={
            isFull ? `Open ${title} in the Inbox` : `Minimize ${title}`
          }
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
        >
          {!hasProfile && face}
          <span className="min-w-0 flex-1">
            <span className="block truncate text-xs font-bold text-ink">
              {title}
            </span>
            <span className="block truncate text-[10px] text-muted">
              {line}
            </span>
          </span>
        </button>
        <button
          type="button"
          aria-label="Open in the Inbox"
          title="Open in the Inbox"
          onClick={onExpand}
          className={headerButton}
        >
          <Maximize2 size={13} />
        </button>
        {!isFull && (
          <>
            <button
              type="button"
              aria-label="Minimize"
              title="Minimize"
              onClick={() => onMinimize(true)}
              className={headerButton}
            >
              <Minus size={14} />
            </button>
            <button
              type="button"
              aria-label="Close"
              title="Close"
              onClick={onClose}
              className={headerButton}
            >
              <X size={14} />
            </button>
          </>
        )}
      </header>
      <ConversationView
        conversation={conversation}
        compact
        target={target}
        onTargetReached={onTargetReached}
        threadId={threadId}
        onThread={onThread}
        autoFocus
      />
    </section>
  )
}
