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
import { MessagesSkeleton } from '@/components/messages/ChatSkeletons'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import {
  Conversation,
  ConversationPerson,
  Message,
  ThreadLine,
  countNewer,
  firstUnread,
  receiptOf,
  threadLines,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

const isLooking = () =>
  document.visibilityState === 'visible' && document.hasFocus()

// Closer to the end than this, the latest message is on screen.
const AT_END = 80
// A longer way is not worth watching.
const SMOOTH = 2400

export type MessageListHandle = {
  toLatest: () => void
  // Opens one's own message to correct it.
  edit: (messageId: string) => void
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
  const { me, store, saved, presence } = useChatHere()
  const feed = useFeed(feedKey)
  const { messages, outgoing } = feed
  const [firstNewId, setFirstNewId] = useState<string | null>(null)
  // Where the messages ended when somebody scrolled away from the end. Null
  // while the end is on screen.
  const [leftAt, setLeftAt] = useState<string | null>(null)
  const [isFar, setIsFar] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  // What is written from now on comes in with a movement.
  const [openedAt] = useState(() => Date.now())
  const [target, setTarget] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const top = useRef<HTMLDivElement>(null)

  useEffect(() => store.open(feedKey), [store, feedKey])

  const newest = messages?.at(-1)?.createdAt ?? null

  // Read is what is on screen while somebody is looking at it: not what came in
  // below while they were reading further up. Where the new
  // ones begin is only of interest when they came while nobody was.
  const wasAway = useRef(true)
  const seenUntil = useRef<string | null>(null)
  const { lastReadAt, unread } = conversation
  const look = useCallback(() => {
    if (!newest || !messages || leftAt !== null || !isLooking()) return
    if (wasAway.current) {
      wasAway.current = false
      setFirstNewId(firstUnread(messages, lastReadAt, me.id))
    }
    const isUnread = unread > 0 || Date.parse(newest) > Date.parse(lastReadAt)
    if (!isUnread || seenUntil.current === newest) return
    seenUntil.current = newest
    onSeen(newest)
  }, [newest, messages, leftAt, lastReadAt, unread, me.id, onSeen])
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

  // The line above the new ones comes in just before the end is reached, and
  // the browser stops short of it by as much. The rest is made up for once it
  // has come to a stop.
  const isGoingToEnd = useRef(false)
  const rest = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(rest.current), [])
  const onScroll = (top: number) => {
    clearTimeout(rest.current)
    if (isGoingToEnd.current)
      rest.current = setTimeout(() => {
        isGoingToEnd.current = false
        const element = scroller.current
        if (element && element.scrollTop < 0 && element.scrollTop > -AT_END)
          element.scrollTo({ top: 0, behavior: 'smooth' })
      }, 80)
    setIsFar(top < -200)
    if (top >= -AT_END) setLeftAt(null)
    else if (leftAt === null && newest) {
      wasAway.current = true
      setLeftAt(newest)
    }
  }
  const missed = useMemo(
    () => countNewer(messages ?? [], leftAt, me.id),
    [messages, leftAt, me.id],
  )

  const toLatest = useCallback(() => {
    const element = scroller.current
    isGoingToEnd.current = true
    const isCalm = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    element?.scrollTo({
      top: 0,
      behavior: !isCalm && element.scrollTop > -SMOOTH ? 'smooth' : 'auto',
    })
  }, [])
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
    () => ({
      toLatest,
      jumpTo: message => void jumpTo(message),
      edit: messageId => {
        setEditId(null)
        requestAnimationFrame(() => setEditId(messageId))
      },
    }),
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
  // By day, so that the day stays on top while its messages are scrolled.
  const days = useMemo(() => {
    const sections: { day: string; lines: ThreadLine[] }[] = []
    for (const line of lines) {
      if (line.day) sections.push({ day: line.day, lines: [] })
      sections.at(-1)?.lines.push(line)
    }
    return sections
  }, [lines])
  const itemActions = useMemo<MessageActions>(
    () => ({ jumpTo: message => void jumpTo(message), ...actions }),
    [actions, jumpTo],
  )
  const findQuoted = (message: Message) =>
    message.replyToId ? store.find(feedKey, message.replyToId) : null

  return (
    <>
      {feed.failed && (
        <ErrorBanner variant="flush">
          Couldn’t load the messages.{' '}
          <button
            type="button"
            onClick={() => store.again(feedKey)}
            className="font-semibold underline"
          >
            Try again
          </button>
        </ErrorBanner>
      )}
      <div className="relative min-h-0 flex-1">
        {/* Upside down, the browser itself stays at the latest message and does
            not jump when older ones come in above. */}
        <div
          ref={scroller}
          tabIndex={0}
          role="log"
          aria-label="Messages"
          onScroll={event => onScroll(event.currentTarget.scrollTop)}
          className="flex h-full flex-col-reverse overflow-y-auto overflow-x-hidden outline-none"
        >
          <div className="pb-3">
            <div ref={top} className="flex h-6 items-center justify-center">
              {feed.loadingOlder && (
                <Loader2 size={14} className="animate-spin text-muted" />
              )}
            </div>
            {!messages && !feed.failed ? (
              <MessagesSkeleton compact={compact} />
            ) : (
              days.map(({ day, lines: ofDay }) => (
                <section key={day} aria-label={day}>
                  <p className="pointer-events-none sticky top-2 z-10 my-3 text-center">
                    <span className="inline-block rounded-full border border-line bg-panel px-2.5 py-0.5 text-[10px] font-semibold text-muted shadow-sm">
                      {day}
                    </span>
                  </p>
                  <ul>
                    {ofDay.map(line => (
                      <MessageItem
                        key={line.message.id}
                        line={line}
                        people={people}
                        nameOfId={nameOfId}
                        me={me}
                        quoted={findQuoted(line.message)}
                        receipt={receiptOf(
                          conversation,
                          line.message,
                          me.id,
                          presence,
                        )}
                        isSaved={saved.has(line.message.id)}
                        isHighlighted={target === line.message.id}
                        isFresh={Date.parse(line.message.createdAt) > openedAt}
                        isEditRequested={editId === line.message.id}
                        mayRemoveAny={
                          conversation.kind === 'group' && conversation.isAdmin
                        }
                        compact={compact}
                        actions={itemActions}
                      />
                    ))}
                  </ul>
                </section>
              ))
            )}
            {messages && lines.length === 0 && (
              <div className="px-4 py-10 text-center text-xs text-muted">
                {empty}
              </div>
            )}
            {foot}
          </div>
        </div>
        {(isFar || missed > 0) && (
          <div className="pointer-events-none absolute inset-x-0 bottom-3 flex justify-center">
            <button
              type="button"
              onClick={toLatest}
              className={`pointer-events-auto inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-semibold shadow-md transition-colors motion-safe:animate-[messageIn_180ms_ease-out] ${
                missed > 0
                  ? 'border-transparent bg-[var(--ws-accent,#375b4b)] text-on-accent'
                  : 'border-line bg-panel text-ink hover:bg-slate-50'
              }`}
            >
              <ArrowDown size={12} />
              {missed === 0
                ? 'Latest'
                : missed === 1
                  ? '1 new message'
                  : `${missed} new messages`}
            </button>
          </div>
        )}
      </div>
    </>
  )
}
