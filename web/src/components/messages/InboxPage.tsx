'use client'

import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { useSearchParams } from 'next/navigation'
import { MessagesSquare } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { ConversationSkeleton } from '@/components/messages/ChatSkeletons'
import { ConversationDetails } from '@/components/messages/ConversationDetails'
import { ConversationHeader } from '@/components/messages/ConversationHeader'
import { ConversationSearch } from '@/components/messages/ConversationSearch'
import { ConversationSidebar } from '@/components/messages/ConversationSidebar'
import {
  ConversationView,
  JumpTarget,
} from '@/components/messages/ConversationView'
import { useIsPhone } from '@/hooks/useIsPhone'
import { Button } from '@/components/ui/Button'
import {
  Message,
  filterConversations,
  pinnedFirst,
} from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

// Which conversation is open is in the address (`?c=`), so a refresh, a link
// and the Back button on a phone all do what is expected of them. `&m=` goes to
// one message in it. `?with=<person>` opens the one with that person, new or
// not.
const pathWith = (conversationId: string | null) =>
  `${window.location.pathname}${conversationId ? `?c=${conversationId}` : ''}`

// What was open when the Inbox was left, by workspace, for coming back to it.
const lastOpen = new Map<string, string>()

type Panel = 'details' | 'search' | null

export function InboxPage({ className = '' }: { className?: string }) {
  const chat = useChatHere()
  // Focusing the field there opens the keyboard over the messages.
  const isPhone = useIsPhone()
  const { conversations, ready, actions, store, workspaceId, isClient } = chat
  const params = useSearchParams()
  const openId = params.get('c')
  const messageId = params.get('m')
  const withUserId = params.get('with')
  const [panel, setPanel] = useState<Panel>(null)
  const [threadId, setThreadId] = useState<string | null>(null)
  const [target, setTarget] = useState<JumpTarget | null>(null)
  const conversation = conversations.find(c => c.id === openId)

  const open = useCallback(
    (id: string | null) => {
      setTarget(null)
      if (id === openId) return
      setThreadId(null)
      if (!id) lastOpen.delete(workspaceId)
      const step = id && !openId ? 'pushState' : 'replaceState'
      window.history[step](null, '', pathWith(id))
    },
    [openId, workspaceId],
  )
  useEffect(() => {
    if (openId) lastOpen.set(workspaceId, openId)
  }, [openId, workspaceId])
  useEffect(() => setThreadId(null), [openId])

  // Back to what was open; on a phone that would hide the list.
  useEffect(() => {
    const last = lastOpen.get(workspaceId)
    if (!openId && !withUserId && last && window.innerWidth >= 1024)
      window.history.replaceState(null, '', pathWith(last))
    // Only when the page is opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId])

  const { startDirect } = actions
  useEffect(() => {
    if (!withUserId || !ready) return
    let cancelled = false
    void startDirect(withUserId).then(result => {
      if (cancelled) return
      if (!result.success) showErrorToast(result.error)
      window.history.replaceState(
        null,
        '',
        pathWith(result.success ? result.id : null),
      )
    })
    return () => {
      cancelled = true
    }
  }, [withUserId, ready, startDirect])

  const openMessage = useCallback(
    (message: Message) => {
      open(message.conversationId)
      setTarget({
        id: message.id,
        createdAt: message.createdAt,
        threadRootId: message.threadRootId,
      })
      // On a small screen the panel is over the messages.
      if (window.innerWidth < 1280) setPanel(null)
    },
    [open],
  )
  // The one a notification is about.
  const linked = useSyncExternalStore(
    store.subscribe,
    () => (openId && messageId ? store.find(openId, messageId) : undefined),
    () => undefined,
  )
  useEffect(() => {
    if (!openId || !messageId || linked === undefined) return
    if (linked) openMessage(linked)
    window.history.replaceState(null, '', pathWith(openId))
  }, [openId, messageId, linked, openMessage])

  // Alt with the up or down arrow goes through the conversations.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const step =
        event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
      if (!step || !event.altKey || event.ctrlKey || event.metaKey) return
      if (document.querySelector('[aria-modal=true]')) return
      const list = pinnedFirst(filterConversations(conversations, 'all'))
      const at = list.findIndex(c => c.id === openId)
      const next = list[at === -1 ? 0 : at + step]
      if (!next) return
      event.preventDefault()
      open(next.id)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [conversations, openId, open])

  const reached = useCallback(() => setTarget(null), [])
  const toggle = (next: Panel) =>
    setPanel(current => (current === next ? null : next))

  return (
    <div
      // On a phone an open conversation has the whole screen, above the keyboard.
      data-fills-screen={openId ? '' : undefined}
      className={`flex min-h-[24rem] overflow-hidden rounded-2xl border border-line bg-panel shadow-sm max-sm:min-h-0 max-sm:rounded-none max-sm:border-0 max-sm:shadow-none ${className} ${
        openId
          ? 'max-sm:fixed max-sm:inset-x-0 max-sm:top-[var(--visible-top)] max-sm:z-40 max-sm:!h-[var(--visible-height)] max-sm:pb-[var(--home-bar)] max-sm:pt-[env(safe-area-inset-top)]'
          : ''
      }`}
    >
      <aside
        className={`w-full min-w-0 flex-col border-line lg:flex lg:w-80 lg:shrink-0 lg:border-r ${openId ? 'hidden' : 'flex'}`}
      >
        <ConversationSidebar
          title="Inbox"
          openId={openId}
          onOpen={open}
          onOpenMessage={openMessage}
        />
      </aside>

      {conversation ? (
        <div className="relative flex min-w-0 flex-1">
          <section
            aria-label="Conversation"
            className="flex min-h-0 min-w-0 flex-1 flex-col"
          >
            <ConversationHeader
              conversation={conversation}
              isSearching={panel === 'search'}
              hasDetails={panel === 'details'}
              onBack={() => open(null)}
              onSearch={() => toggle('search')}
              onDetails={() => toggle('details')}
            />
            <ConversationView
              key={conversation.id}
              conversation={conversation}
              target={target}
              onTargetReached={reached}
              threadId={threadId}
              onThread={setThreadId}
              autoFocus={!isPhone}
            />
          </section>
          {panel && (
            <aside
              key={`${conversation.id}-${panel}`}
              aria-label={panel === 'search' ? 'Search' : 'Details'}
              className="absolute inset-0 z-30 flex flex-col border-line bg-panel motion-safe:animate-[panelIn_200ms_ease-out] sm:left-auto sm:w-80 sm:border-l sm:shadow-xl xl:static xl:z-auto xl:shrink-0 xl:shadow-none"
            >
              {panel === 'search' ? (
                <ConversationSearch
                  conversation={conversation}
                  onOpenMessage={openMessage}
                  onClose={() => setPanel(null)}
                />
              ) : (
                <ConversationDetails
                  conversation={conversation}
                  onOpenMessage={openMessage}
                  onLeft={() => {
                    setPanel(null)
                    open(null)
                  }}
                  onClose={() => setPanel(null)}
                />
              )}
            </aside>
          )}
        </div>
      ) : openId && !ready ? (
        <ConversationSkeleton />
      ) : (
        <div
          className={`flex-1 flex-col items-center justify-center gap-3 px-6 text-center lg:flex ${openId ? 'flex' : 'hidden'}`}
        >
          {openId ? (
            <>
              <p className="text-xs text-muted">
                This conversation isn’t there any more, or you are not in it.
              </p>
              <Button variant="secondary" onClick={() => open(null)}>
                All conversations
              </Button>
            </>
          ) : (
            <>
              <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)] motion-safe:animate-[popIn_220ms_ease-out]">
                <MessagesSquare size={24} />
              </span>
              <p className="max-w-xs text-xs leading-5 text-muted">
                {isClient
                  ? 'Choose a conversation, or write to somebody of your project. Only those in a conversation can read it.'
                  : 'Choose a conversation, or write to somebody. Only those in a conversation can read it.'}
              </p>
            </>
          )}
        </div>
      )}
    </div>
  )
}
