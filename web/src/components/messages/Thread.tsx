'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, Bell, BellOff, Users } from 'lucide-react'
import { Composer } from '@/components/messages/Composer'
import { ConversationFace } from '@/components/messages/ConversationFace'
import { GroupModal } from '@/components/messages/GroupModal'
import { MessageLine } from '@/components/messages/MessageLine'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import type { useConversations } from '@/hooks/useConversations'
import { useMessages } from '@/hooks/useMessages'
import {
  Conversation,
  conversationTitle,
  firstUnread,
  mayWriteIn,
  otherPerson,
  seenLabel,
  threadLines,
} from '@/lib/messages/messages'
import { setOpenConversation } from '@/lib/messages/openConversation'
import { showErrorToast } from '@/lib/toast'
import type { WorkspaceMember } from '@/types/workspace'

const isLooking = () =>
  document.visibilityState === 'visible' && document.hasFocus()

const headerButton =
  'rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink'

// One conversation. Mount it anew (`key`) for another one.
export function Thread({
  conversation,
  me,
  members,
  onlineUserIds,
  actions,
  onBack,
}: {
  conversation: Conversation
  me: { id: string; name: string }
  members: WorkspaceMember[]
  onlineUserIds: Set<string>
  actions: ReturnType<typeof useConversations>
  onBack: () => void
}) {
  const feed = useMessages(conversation.id, me)
  const { messages, newest } = feed
  const { markRead } = actions
  const [firstNewId, setFirstNewId] = useState<string | null>(null)
  const [deleting, setDeleting] = useState<string | null>(null)
  const [managing, setManaging] = useState(false)
  const [scrolledUp, setScrolledUp] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const title = conversationTitle(conversation, me.id)
  const other = otherPerson(conversation, me.id)

  useEffect(() => {
    setOpenConversation(conversation.id)
    return () => setOpenConversation(null)
  }, [conversation.id])

  // Read is what is on screen while somebody is looking at it. Where the new
  // ones begin is only of interest when they came while nobody was.
  const wasAway = useRef(true)
  const markedUntil = useRef<string | null>(null)
  const look = useCallback(() => {
    if (!newest || !isLooking()) return
    if (wasAway.current) {
      wasAway.current = false
      setFirstNewId(firstUnread(messages, conversation.lastReadAt, me.id))
    }
    const isUnread =
      conversation.unread > 0 ||
      Date.parse(newest) > Date.parse(conversation.lastReadAt)
    if (!isUnread || markedUntil.current === newest) return
    markedUntil.current = newest
    void markRead(conversation.id, newest)
  }, [newest, messages, conversation, me.id, markRead])
  useEffect(look, [look])
  useEffect(() => {
    const leave = () => {
      if (!isLooking()) wasAway.current = true
    }
    window.addEventListener('focus', look)
    window.addEventListener('blur', leave)
    document.addEventListener('visibilitychange', look)
    document.addEventListener('visibilitychange', leave)
    return () => {
      window.removeEventListener('focus', look)
      window.removeEventListener('blur', leave)
      document.removeEventListener('visibilitychange', look)
      document.removeEventListener('visibilitychange', leave)
    }
  }, [look])

  const lines = useMemo(
    () => threadLines(messages, firstNewId),
    [messages, firstNewId],
  )
  const people = useMemo(
    () => new Map(conversation.people.map(p => [p.userId, p])),
    [conversation.people],
  )
  const seen = seenLabel(conversation, messages, me.id)
  // The list is turned upside down (see below), so its end is at 0.
  const toLatest = () => list.current?.scrollTo({ top: 0 })

  const remove = async (id: string) => {
    setDeleting(null)
    const result = await feed.remove(id)
    if (!result.success) showErrorToast(result.error)
  }

  return (
    <section
      aria-label={title}
      className="flex min-h-0 min-w-0 flex-1 flex-col"
    >
      <header className="flex items-center gap-3 border-b border-line px-4 py-3">
        <button
          type="button"
          aria-label="All conversations"
          onClick={onBack}
          className={`-ml-2 lg:hidden ${headerButton}`}
        >
          <ArrowLeft size={16} />
        </button>
        <ConversationFace
          conversation={conversation}
          meId={me.id}
          onlineUserIds={onlineUserIds}
        />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-bold text-ink">{title}</h2>
          <p className="truncate text-[11px] text-muted">
            {conversation.kind === 'group'
              ? `${conversation.people.length} ${conversation.people.length === 1 ? 'person' : 'people'}`
              : !other?.inWorkspace
                ? 'Not in this workspace any more'
                : onlineUserIds.has(other.userId)
                  ? 'Online'
                  : 'Offline'}
          </p>
        </div>
        <button
          type="button"
          aria-pressed={conversation.muted}
          aria-label="Mute"
          title={
            conversation.muted ? 'Muted: no alerts' : 'Mute: no more alerts'
          }
          onClick={() =>
            void actions
              .setMuted(conversation.id, !conversation.muted)
              .then(result => {
                if (!result.success) showErrorToast(result.error)
              })
          }
          className={headerButton}
        >
          {conversation.muted ? <BellOff size={15} /> : <Bell size={15} />}
        </button>
        {conversation.kind === 'group' && (
          <button
            type="button"
            aria-label="People in this group"
            title="People in this group"
            onClick={() => setManaging(true)}
            className={headerButton}
          >
            <Users size={15} />
          </button>
        )}
      </header>

      {feed.failed && (
        <ErrorBanner variant="flush">Couldn’t load the messages.</ErrorBanner>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Upside down, the browser itself stays at the latest message and does
            not jump when older ones come in above. */}
        <div
          ref={list}
          onScroll={event =>
            setScrolledUp(event.currentTarget.scrollTop < -200)
          }
          className="flex h-full flex-col-reverse overflow-y-auto"
        >
          <div className="pb-3">
            {feed.hasOlder && (
              <div className="flex justify-center pt-3">
                <button
                  type="button"
                  onClick={feed.showOlder}
                  className="rounded-full border border-line px-3 py-1.5 text-[11px] font-semibold text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink"
                >
                  Show older
                </button>
              </div>
            )}
            {!feed.ready ? (
              <div className="space-y-4 p-4">
                <Skeleton className="h-8 w-2/3" />
                <Skeleton className="h-8 w-1/2" />
                <Skeleton className="h-8 w-3/5" />
              </div>
            ) : (
              <ul aria-live="polite" aria-relevant="additions">
                {lines.map(line => (
                  <MessageLine
                    key={line.message.id}
                    line={line}
                    author={people.get(line.message.authorId ?? '')}
                    isMine={line.message.authorId === me.id}
                    onEdit={async body => {
                      const result = await feed.edit(line.message.id, body)
                      if (!result.success) showErrorToast(result.error)
                      return result.success
                    }}
                    onDelete={() => setDeleting(line.message.id)}
                    onRetry={() => feed.retry(line.message)}
                    onDiscard={() => feed.discard(line.message.id)}
                  />
                ))}
              </ul>
            )}
            {feed.ready && !feed.failed && messages.length === 0 && (
              <p className="px-4 py-10 text-center text-xs text-muted">
                Only the two of you can read what is written here.
              </p>
            )}
            {seen && (
              <p className="px-4 pt-1 text-right text-[10px] text-muted">
                {seen}
              </p>
            )}
          </div>
        </div>
        {scrolledUp && (
          <button
            type="button"
            onClick={toLatest}
            className="absolute bottom-3 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 rounded-full border border-line bg-panel px-3 py-1.5 text-[11px] font-semibold text-ink shadow-md"
          >
            <ArrowDown size={12} /> Latest
          </button>
        )}
      </div>

      {mayWriteIn(conversation, me.id) ? (
        <Composer
          draftKey={`${me.id}|${conversation.id}`}
          to={title}
          onSend={text => {
            feed.send(text)
            toLatest()
          }}
        />
      ) : (
        <p className="border-t border-line px-4 py-4 text-center text-xs text-muted">
          {title} is not in this workspace any more, so you can’t write to them
          here.
        </p>
      )}

      {deleting && (
        <ConfirmModal
          title="Delete this message?"
          message="Its text is gone for everybody. That can’t be undone."
          confirmLabel="Delete message"
          onConfirm={() => void remove(deleting)}
          onClose={() => setDeleting(null)}
        />
      )}
      {managing && (
        <GroupModal
          conversation={conversation}
          meId={me.id}
          members={members}
          actions={actions}
          onLeft={onBack}
          onClose={() => setManaging(false)}
        />
      )}
    </section>
  )
}
