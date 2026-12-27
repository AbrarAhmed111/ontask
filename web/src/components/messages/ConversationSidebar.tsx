'use client'

import {
  ReactNode,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import {
  Archive,
  AtSign,
  BellOff,
  Bookmark,
  MoreHorizontal,
  Pin,
  SquarePen,
} from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { ConversationRowsSkeleton } from '@/components/messages/ChatSkeletons'
import {
  ConversationFace,
  PersonFace,
} from '@/components/messages/ConversationFace'
import {
  ConversationMenu,
  useConversationActions,
} from '@/components/messages/ConversationMenu'
import { FoundMessages } from '@/components/messages/FoundMessages'
import { NewConversationModal } from '@/components/messages/NewConversationModal'
import { matchesPerson } from '@/components/messages/PeoplePicker'
import { MessageTicks } from '@/components/messages/MessageTicks'
import { SearchField } from '@/components/messages/SearchField'
import { StatusMenu } from '@/components/messages/StatusMenu'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SwipeAction, SwipeRow } from '@/components/ui/SwipeRow'
import type { ChatPerson } from '@/hooks/useChat'
import { useFoundMessages } from '@/hooks/useFoundMessages'
import { useListMotion } from '@/hooks/useListMotion'
import { draftPreview, subscribeToDrafts } from '@/lib/messages/drafts'
import {
  Conversation,
  InboxFilter,
  Message,
  conversationPreview,
  receiptOf,
  conversationTitle,
  filterConversations,
  hasClients,
  listTime,
  nameOf,
  otherPerson,
  pinnedFirst,
  searchConversations,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

type View = InboxFilter | 'mentions' | 'saved'

const FILTERS: { id: InboxFilter; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'No conversations yet.' },
  { id: 'unread', label: 'Unread', empty: 'You have read everything.' },
  { id: 'direct', label: 'Direct', empty: 'No direct messages yet.' },
  { id: 'groups', label: 'Groups', empty: 'You are in no group yet.' },
  {
    id: 'clients',
    label: 'Clients',
    empty: 'No conversation with a client yet.',
  },
  { id: 'pinned', label: 'Pinned', empty: 'Nothing pinned yet.' },
]

function Row({
  conversation,
  isOpen,
  onOpen,
}: {
  conversation: Conversation
  isOpen: boolean
  onOpen: () => void
}) {
  const { me, isClient, presence } = useChatHere()
  const [menuOpen, setMenuOpen] = useState(false)
  const row = useRef<HTMLDivElement>(null)
  // Pulled aside on a phone: to the right it is read, to the left the rest.
  let read: SwipeAction | undefined
  const others: SwipeAction[] = []
  for (const { id, label, Icon, run } of useConversationActions(conversation)) {
    const icon = <Icon size={20} />
    if (id === 'read') read = { label: 'Read', icon, run }
    else
      others.push({
        label: id === 'archive' && conversation.archived ? 'Restore' : label,
        icon,
        run,
        tone: id === 'archive' ? 'accent' : 'plain',
      })
  }
  // What was typed and not sent; while it is open that is on screen anyway.
  const draftKey = `${me.id}|${conversation.id}`
  const draft = useSyncExternalStore(
    subscribeToDrafts,
    () => draftPreview(draftKey),
    () => '',
  )
  // Of one's own last message.
  const { lastMessage, lastMessageAt } = conversation
  const receipt =
    lastMessage && lastMessageAt && !lastMessage.deleted
      ? receiptOf(
          conversation,
          { authorId: lastMessage.authorId, createdAt: lastMessageAt },
          me.id,
          presence,
        )
      : null
  const isUnread = conversation.unread > 0
  const isQuiet =
    conversation.muted ||
    (conversation.notify === 'mentions' && conversation.unreadMentions === 0)
  return (
    <div
      ref={row}
      className="group relative"
      onContextMenu={event => {
        event.preventDefault()
        setMenuOpen(true)
      }}
    >
      <SwipeRow
        start={read}
        actions={others}
        onHold={() => setMenuOpen(true)}
        className="rounded-xl"
      >
        <div className="max-sm:bg-panel">
          <button
            type="button"
            aria-current={isOpen || undefined}
            onClick={onOpen}
            className={`flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition-colors max-sm:min-h-[68px] ${
              isOpen
                ? 'bg-[var(--ws-accent-soft,#e9f0ec)]'
                : 'hover:bg-slate-100'
            }`}
          >
            <ConversationFace conversation={conversation} />
            <span className="min-w-0 flex-1">
              <span className="flex items-baseline gap-1.5">
                <span
                  className={`min-w-0 truncate text-xs text-ink max-sm:text-base ${isUnread ? 'font-bold' : 'font-semibold'}`}
                >
                  {conversationTitle(conversation, me.id)}
                </span>
                {!isClient && hasClients(conversation) && (
                  <span className="shrink-0 rounded bg-sky-100 px-1 text-[9px] font-semibold text-sky-800">
                    {conversation.kind === 'group' ? 'Clients' : 'Client'}
                  </span>
                )}
                <span className="flex-1" />
                {conversation.pinned && (
                  <Pin
                    size={10}
                    aria-label="Pinned"
                    className="shrink-0 self-center text-muted"
                  />
                )}
                {conversation.muted && (
                  <BellOff
                    size={10}
                    aria-label="Muted"
                    className="shrink-0 self-center text-muted"
                  />
                )}
                {conversation.lastMessageAt && (
                  <span className="shrink-0 text-[10px] text-muted transition-opacity [@media(hover:hover)]:group-hover:opacity-0">
                    {listTime(conversation.lastMessageAt)}
                  </span>
                )}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5">
                {receipt && (isOpen || !draft) && (
                  <MessageTicks receipt={receipt} className="-mr-0.5" />
                )}
                <span
                  className={`min-w-0 flex-1 truncate text-[11px] max-sm:text-[15px] ${isUnread ? 'font-semibold text-ink' : 'text-muted'}`}
                >
                  {draft && !isOpen ? (
                    <>
                      <span className="font-semibold text-coral">Draft:</span>{' '}
                      {draft}
                    </>
                  ) : (
                    conversationPreview(conversation, me.id)
                  )}
                </span>
                {conversation.unreadMentions > 0 && (
                  <span className="grid h-4 w-4 shrink-0 place-items-center rounded-full bg-amber-100 text-amber-900">
                    <AtSign size={10} />
                    <span className="sr-only">Mentions you</span>
                  </span>
                )}
                {isUnread && (
                  <span
                    // Anew for every message, so that it moves once.
                    key={conversation.unread}
                    className={`grid h-4 min-w-4 shrink-0 place-items-center rounded-full px-1 text-[10px] font-bold motion-safe:animate-[badgePop_260ms_ease-out] ${
                      isQuiet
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
        </div>
      </SwipeRow>
      <button
        type="button"
        aria-label={`Options for ${conversationTitle(conversation, me.id)}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen(true)}
        className={`absolute right-1.5 top-1 rounded-md bg-panel p-1 text-muted shadow-sm transition-opacity hover:text-ink focus-visible:opacity-100 group-hover:opacity-100 [@media(hover:none)]:hidden ${menuOpen ? 'opacity-100' : 'opacity-0'}`}
      >
        <MoreHorizontal size={13} />
      </button>
      {menuOpen && (
        <ConversationMenu
          conversation={conversation}
          anchor={row}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </div>
  )
}

const Heading = ({ children }: { children: ReactNode }) => (
  <h2 className="px-2.5 pb-1 pt-3 text-[10px] font-semibold text-muted">
    {children}
  </h2>
)

// Every conversation of this person: filtered, searched, or by what mentions
// them and what they saved. The Inbox and the floating messenger share it.
export function ConversationSidebar({
  title,
  openId,
  onOpen,
  onOpenMessage,
  children,
}: {
  title: string
  openId: string | null
  onOpen: (conversationId: string) => void
  onOpenMessage: (message: Message) => void
  // Buttons next to the title.
  children?: ReactNode
}) {
  const chat = useChatHere()
  const { conversations, people, me, isClient, actions, saved } = chat
  const [query, setQuery] = useState('')
  const [view, setView] = useState<View>('all')
  const [composing, setComposing] = useState(false)
  const text = query.trim()
  const isMessageView = view === 'mentions' || view === 'saved'

  const foundConversations = useMemo(
    () => (text ? searchConversations(conversations, text, me.id) : []),
    [conversations, text, me.id],
  )
  // Those there is no conversation with yet; the others are above.
  const newPeople = useMemo(() => {
    if (!text) return []
    const known = new Set(conversations.map(c => otherPerson(c, me.id)?.userId))
    return people
      .filter(p => !known.has(p.userId) && matchesPerson(p, text))
      .slice(0, 8)
  }, [people, conversations, text, me.id])
  const searched = useFoundMessages(
    text.length >= 2 ? { workspaceId: chat.workspaceId, text } : null,
  )
  const viewed = useFoundMessages(
    isMessageView && !text
      ? { workspaceId: chat.workspaceId, kind: view }
      : null,
    view === 'saved' ? saved.size : 0,
  )
  const archived = conversations.filter(c => c.archived).length
  const hasAnyClients = !isClient && people.some(p => p.kind === 'client')
  const filters = FILTERS.filter(
    f => f.id !== 'clients' || hasAnyClients || view === 'clients',
  )
  const shown = pinnedFirst(
    filterConversations(conversations, isMessageView ? 'all' : view),
  )

  const rows = useRef<HTMLUListElement>(null)
  useListMotion(rows, shown.map(c => c.id).join(), view)
  const waiting = conversations.filter(c => c.unread > 0 && c.lastMessageAt)

  const write = async (person: ChatPerson) => {
    const result = await actions.startDirect(person.userId)
    if (!result.success) return showErrorToast(result.error)
    setQuery('')
    onOpen(result.id)
  }
  const chip = (id: View, label: ReactNode, name?: string) => (
    <button
      key={id}
      type="button"
      aria-pressed={view === id}
      aria-label={name}
      title={name}
      onClick={() => setView(view === id ? 'all' : id)}
      className={`inline-flex h-6 shrink-0 max-sm:h-9 items-center gap-1 rounded-full ${name ? 'px-1.5 max-sm:px-3' : 'px-2 max-sm:px-3.5'} text-[11px] font-semibold transition ${
        view === id
          ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
          : 'text-muted hover:bg-slate-100 hover:text-ink'
      }`}
    >
      {label}
    </button>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 px-4 pb-2 pt-3 max-sm:pr-2">
        <h1 className="phone-title mr-1 text-sm font-bold tracking-tight text-ink">
          {title}
        </h1>
        <StatusMenu />
        <span className="flex-1" />
        <button
          type="button"
          aria-label="New message"
          title="New message"
          disabled={people.length === 0}
          onClick={() => setComposing(true)}
          className="grid h-8 w-8 place-items-center rounded-lg text-[var(--ws-accent,#375b4b)] transition max-sm:h-11 max-sm:w-11 max-sm:[&>svg]:h-6 max-sm:[&>svg]:w-6 hover:bg-slate-100 disabled:opacity-40"
        >
          <SquarePen size={15} />
        </button>
        {children}
      </div>
      <SearchField
        value={query}
        onChange={setQuery}
        label="Search people and messages"
        className="mx-3"
      />
      {!text && (
        <div
          role="group"
          aria-label="Which conversations"
          className="flex flex-wrap gap-y-0.5 px-3 py-2 max-sm:flex-nowrap max-sm:gap-1 max-sm:overflow-x-auto max-sm:[scrollbar-width:none]"
        >
          {filters.map(filter => chip(filter.id, filter.label))}
          {chip('mentions', <AtSign size={12} />, 'Messages that mention you')}
          {chip('saved', <Bookmark size={12} />, 'Saved messages')}
          {(archived > 0 || view === 'archived') &&
            chip('archived', <Archive size={12} />, 'Archived conversations')}
        </div>
      )}
      {(chat.failed || chat.outdated) && (
        <ErrorBanner className="mx-3 my-2">
          {chat.failed
            ? 'Couldn’t load your conversations.'
            : 'Couldn’t refresh — you may be missing the latest messages.'}{' '}
          <button
            type="button"
            onClick={() => void actions.reload()}
            className="font-semibold underline"
          >
            Try again
          </button>
        </ErrorBanner>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {!chat.ready ? (
          <ConversationRowsSkeleton />
        ) : text ? (
          <>
            {foundConversations.length > 0 && (
              <>
                <Heading>Conversations</Heading>
                {foundConversations.map(conversation => (
                  <Row
                    key={conversation.id}
                    conversation={conversation}
                    isOpen={conversation.id === openId}
                    onOpen={() => onOpen(conversation.id)}
                  />
                ))}
              </>
            )}
            {newPeople.length > 0 && (
              <>
                <Heading>People</Heading>
                {newPeople.map(person => (
                  <button
                    key={person.userId}
                    type="button"
                    onClick={() => void write(person)}
                    className="flex w-full items-center gap-3 rounded-xl px-2.5 py-2 text-left transition hover:bg-slate-100"
                  >
                    <PersonFace person={person} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-ink">
                        {nameOf(person)}
                      </span>
                      <span className="block truncate text-[11px] text-muted">
                        {person.kind === 'client' && !isClient
                          ? `Client · ${person.projects.join(', ')}`
                          : person.projects.join(', ') ||
                            person.email ||
                            'Write a message'}
                      </span>
                    </span>
                  </button>
                ))}
              </>
            )}
            {text.length >= 2 && (
              <>
                <Heading>Messages</Heading>
                <FoundMessages
                  result={searched}
                  query={text}
                  showConversation
                  empty="No message has that in it."
                  onOpen={onOpenMessage}
                />
              </>
            )}
          </>
        ) : isMessageView ? (
          <FoundMessages
            result={viewed}
            showConversation
            empty={
              view === 'saved'
                ? 'Save a message from its menu to find it here again. Only you see what you save.'
                : 'Messages that mention you are listed here.'
            }
            onOpen={onOpenMessage}
          />
        ) : shown.length === 0 ? (
          <p className="px-3 py-6 text-center text-xs text-muted">
            {view === 'archived'
              ? 'Nothing archived.'
              : FILTERS.find(f => f.id === view)?.empty}
          </p>
        ) : (
          <ul
            ref={rows}
            key={view}
            className="relative space-y-0.5 motion-safe:animate-[fadeIn_160ms_ease-out]"
          >
            {view === 'unread' && waiting.length > 1 && (
              <li className="px-2.5 pb-1 text-right">
                <button
                  type="button"
                  onClick={() =>
                    waiting.forEach(
                      c => void actions.markRead(c.id, c.lastMessageAt!),
                    )
                  }
                  className="rounded-lg px-1.5 py-1 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
                >
                  Mark all as read
                </button>
              </li>
            )}
            {shown.map(conversation => (
              <li key={conversation.id} data-row={conversation.id}>
                <Row
                  conversation={conversation}
                  isOpen={conversation.id === openId}
                  onOpen={() => onOpen(conversation.id)}
                />
              </li>
            ))}
          </ul>
        )}
      </div>
      {composing && (
        <NewConversationModal
          onStarted={id => {
            setComposing(false)
            onOpen(id)
          }}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  )
}
