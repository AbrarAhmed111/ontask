'use client'

import {
  ReactNode,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ArrowDown, Loader2 } from 'lucide-react'
import { useChatHere, useFeed } from '@/components/messages/ChatContext'
import { MessageActions, MessageItem } from '@/components/messages/MessageItem'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import {
  Conversation,
  ConversationPerson,
  Message,
  firstUnread,
  threadLines,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

const isLooking = () =>
  document.visibilityState === 'visible' && document.hasFocus()

export type MessageListHandle = {
  toLatest: () => void
  jumpTo: (message: { id: string; createdAt: string }) => void
}

// The messages of a conversation, or of one thread in it.
export function MessageList({
  feedKey,
  conversation,
  people,
  nameOfId,
  actions,
  compact,
  empty,
  foot,
  onSeen,
  handle,
}: {
  feedKey: string
  conversation: Conversation
  people: Map<string, ConversationPerson>
  nameOfId: (userId: string) => string
  actions: Omit<MessageActions, 'jumpTo'> &
    Partial<Pick<MessageActions, 'jumpTo'>>
  compact: boolean
  empty: ReactNode
  // Below the last message.
  foot?: ReactNode
  // Somebody is looking at it, and this is the newest message.
  onSeen: (newest: string) => void
  handle: React.Ref<MessageListHandle>
}) {
  const { me, store, saved } = useChatHere()
  const feed = useFeed(feedKey)
  const { messages, outgoing } = feed
  const [firstNewId, setFirstNewId] = useState<string | null>(null)
  const [scrolledUp, setScrolledUp] = useState(false)
  const [target, setTarget] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => store.open(feedKey), [store, feedKey])

  const newest = messages?.at(-1)?.createdAt ?? null

  // Read is what is on screen while somebody is looking at it. Where the new
  // ones begin is only of interest when they came while nobody was.
  const wasAway = useRef(true)
  const seenUntil = useRef<string | null>(null)
  const { lastReadAt, unread } = conversation
  const look = useCallback(() => {
    if (!newest || !messages || !isLooking()) return
    if (wasAway.current) {
      wasAway.current = false
      setFirstNewId(firstUnread(messages, lastReadAt, me.id))
    }
    const isUnread = unread > 0 || Date.parse(newest) > Date.parse(lastReadAt)
    if (!isUnread || seenUntil.current === newest) return
    seenUntil.current = newest
    onSeen(newest)
  }, [newest, messages, lastReadAt, unread, me.id, onSeen])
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

  // Older ones come by themselves when the first is scrolled to.
  const { hasOlder } = feed
  const oldest = messages?.[0]?.id
  useEffect(() => {
    const element = top.current
    if (!element || !hasOlder || typeof IntersectionObserver === 'undefined')
      return
    const observer = new IntersectionObserver(
      entries => {
        if (entries.some(entry => entry.isIntersecting))
          void store.showOlder(feedKey)
      },
      { root: scroller.current, rootMargin: '300px' },
    )
    observer.observe(element)
    return () => observer.disconnect()
  }, [store, feedKey, hasOlder, oldest])

  const toLatest = useCallback(() => scroller.current?.scrollTo({ top: 0 }), [])
  const jumpTo = useCallback(
    async (message: { id: string; createdAt: string }) => {
      const reached = await store.reach(feedKey, message.createdAt)
      if (
        !reached ||
        !store.feed(feedKey).messages?.some(m => m.id === message.id)
      )
        return showErrorToast('Couldn’t go to that message.')
      setTarget(null)
      requestAnimationFrame(() => setTarget(message.id))
    },
    [store, feedKey],
  )
  useImperativeHandle(
    handle,
    () => ({ toLatest, jumpTo: message => void jumpTo(message) }),
    [toLatest, jumpTo],
  )
  useEffect(() => {
    if (!target) return
    scroller.current
      ?.querySelector(`[data-message="${CSS.escape(target)}"]`)
      ?.scrollIntoView({ block: 'center' })
    const timer = window.setTimeout(() => setTarget(null), 2200)
    return () => window.clearTimeout(timer)
  }, [target])

  const lines = useMemo(
    () => threadLines([...(messages ?? []), ...outgoing], firstNewId),
    [messages, outgoing, firstNewId],
  )
  const itemActions = useMemo<MessageActions>(
    () => ({ jumpTo: message => void jumpTo(message), ...actions }),
    [actions, jumpTo],
  )
  const findQuoted = (message: Message) =>
    message.replyToId ? store.find(feedKey, message.replyToId) : null

  return (
    <>
      {feed.failed && (
        <ErrorBanner variant="flush">Couldn’t load the messages.</ErrorBanner>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Upside down, the browser itself stays at the latest message and does
            not jump when older ones come in above. */}
        <div
          ref={scroller}
          tabIndex={0}
          role="log"
          aria-label="Messages"
          onScroll={event =>
            setScrolledUp(event.currentTarget.scrollTop < -200)
          }
          className="flex h-full flex-col-reverse overflow-y-auto overflow-x-hidden outline-none"
        >
          <div className="pb-3">
            <div ref={top} className="flex h-6 items-center justify-center">
              {feed.loadingOlder && (
                <Loader2 size={14} className="animate-spin text-muted" />
              )}
            </div>
            {!messages && !feed.failed ? (
              <div className="space-y-4 p-4">
                <Skeleton className="h-8 w-2/3" />
                <Skeleton className="h-8 w-1/2" />
                <Skeleton className="h-8 w-3/5" />
              </div>
            ) : (
              <ul>
                {lines.map(line => (
                  <MessageItem
                    key={line.message.id}
                    line={line}
                    people={people}
                    nameOfId={nameOfId}
                    me={me}
                    quoted={findQuoted(line.message)}
                    isSaved={saved.has(line.message.id)}
                    isHighlighted={target === line.message.id}
                    mayRemoveAny={
                      conversation.kind === 'group' && conversation.isAdmin
                    }
                    compact={compact}
                    actions={itemActions}
                  />
                ))}
              </ul>
            )}
            {messages && lines.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-muted">
                {empty}
              </div>
            )}
            {foot}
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
    </>
  )
}
