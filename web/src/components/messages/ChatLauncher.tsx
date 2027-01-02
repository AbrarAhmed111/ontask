'use client'

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react'
import { usePathname } from 'next/navigation'
import { ChevronDown, Maximize2, MessageCircle, X } from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { ASK_WIDTH, useAskPanel } from '@/components/ai/AskPanelContext'
import { useChatHere } from '@/components/messages/ChatContext'
import { ChatWindow } from '@/components/messages/ChatWindow'
import { ConversationSidebar } from '@/components/messages/ConversationSidebar'
import type { JumpTarget } from '@/components/messages/ConversationView'
import { Message, unreadMessages } from '@/lib/messages/messages'
import {
  ChatWindowState,
  closeWindow,
  loadWindows,
  minimizeWindow,
  openWindow,
  saveWindows,
  windowsThatFit,
} from '@/lib/messages/windows'

const subscribeToWidth = (listener: () => void) => {
  window.addEventListener('resize', listener)
  return () => window.removeEventListener('resize', listener)
}

// Where one window next to a page would leave no room for the page.
const PHONE = 640

// The round button in the corner of every page, its list of conversations, and
// the windows opened from it. It lives above the pages, so the windows stay
// where they are while somebody goes from one page to another. Not on the Inbox,
// which has all of it already.
export function ChatLauncher() {
  const { conversations, ready, me, workspaceId, inboxPath } = useChatHere()
  const openPage = useOpenPage()
  const pathname = usePathname()
  const width = useSyncExternalStore(
    subscribeToWidth,
    () => window.innerWidth,
    () => 0,
  )
  const [isOpen, setIsOpen] = useState(false)
  const [windows, setWindows] = useState<ChatWindowState[] | null>(null)
  const [targets, setTargets] = useState<Record<string, JumpTarget>>({})
  const button = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!workspaceId) return setWindows(null)
    const kept = loadWindows(workspaceId, me.id)
    // On a phone one fills the screen, and would hide the page just opened.
    setWindows(
      window.innerWidth < PHONE
        ? kept.map(w => ({ ...w, minimized: true }))
        : kept,
    )
  }, [workspaceId, me.id])
  useEffect(() => {
    if (windows && workspaceId) saveWindows(workspaceId, me.id, windows)
  }, [windows, workspaceId, me.id])

  const change = useCallback(
    (apply: (current: ChatWindowState[]) => ChatWindowState[]) =>
      setWindows(current => apply(current ?? [])),
    [],
  )
  const isPhone = width < PHONE
  const askRoom = useAskPanel()?.isOpen ? ASK_WIDTH : 0
  const open = useCallback(
    (id: string) => {
      change(current => openWindow(current, id))
      if (window.innerWidth < 1024) setIsOpen(false)
    },
    [change],
  )
  const openMessage = useCallback(
    (message: Message) => {
      open(message.conversationId)
      setTargets(current => ({
        ...current,
        [message.conversationId]: {
          id: message.id,
          createdAt: message.createdAt,
          threadRootId: message.threadRootId,
        },
      }))
    },
    [open],
  )
  const reached = useCallback(
    (id: string) =>
      setTargets(current => {
        if (!current[id]) return current
        const { [id]: _, ...rest } = current
        return rest
      }),
    [],
  )
  const closeList = () => {
    setIsOpen(false)
    button.current?.focus()
  }

  if (!workspaceId || !ready || width === 0 || pathname === inboxPath)
    return null

  // One that ended (left, or taken out of it) has no window any more.
  const there = (windows ?? []).filter(w =>
    conversations.some(c => c.id === w.id),
  )
  const full = isPhone ? there.filter(w => !w.minimized).at(-1) : undefined
  const shown = isPhone
    ? full
      ? [full]
      : []
    : windowsThatFit(there, width - askRoom, isOpen)
  const unread = unreadMessages(conversations)
  const inbox = (id?: string) => {
    setIsOpen(false)
    openPage(id ? `${inboxPath}?c=${id}` : inboxPath)
  }

  return (
    <div
      data-chat-launcher
      // Next to Ask OnTask, not under it.
      style={isPhone ? undefined : { right: askRoom }}
      className="pointer-events-none fixed inset-x-0 bottom-0 z-40 flex items-end justify-end gap-2 pl-4 pr-4 print:hidden"
    >
      {shown.map(({ id, minimized }) => (
        <ChatWindow
          key={id}
          conversation={conversations.find(c => c.id === id)!}
          minimized={minimized}
          isFull={isPhone}
          target={targets[id] ?? null}
          onTargetReached={() => reached(id)}
          onMinimize={next => change(list => minimizeWindow(list, id, next))}
          onExpand={() => {
            change(list => closeWindow(list, id))
            inbox(id)
          }}
          onClose={() => {
            change(list => closeWindow(list, id))
            if (isPhone) setIsOpen(true)
          }}
        />
      ))}

      {isOpen && (
        <section
          role="dialog"
          aria-label="Messages"
          onKeyDown={event => {
            if (event.key === 'Escape') closeList()
          }}
          className={`pointer-events-auto flex flex-col overflow-hidden bg-panel ${
            isPhone
              ? 'fixed inset-0 z-50 pt-[var(--status-bar)] pb-[env(safe-area-inset-bottom)] motion-safe:animate-[messageIn_180ms_ease-out]'
              : 'mb-4 origin-bottom-right h-[min(32rem,calc(100dvh-6rem))] w-[22rem] rounded-2xl border border-line shadow-2xl motion-safe:animate-[modalIn_180ms_ease-out]'
          }`}
        >
          <ConversationSidebar
            title="Messages"
            openId={null}
            onOpen={open}
            onOpenMessage={openMessage}
          >
            <button
              type="button"
              aria-label="Open the Inbox"
              title="Open the Inbox"
              onClick={() => inbox()}
              className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
            >
              <Maximize2 size={13} />
            </button>
            {isPhone && (
              <button
                type="button"
                aria-label="Close"
                onClick={closeList}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <X size={15} />
              </button>
            )}
          </ConversationSidebar>
        </section>
      )}

      <button
        ref={button}
        type="button"
        aria-label={
          isOpen
            ? 'Close messages'
            : unread > 0
              ? `Messages, ${unread} unread`
              : 'Messages'
        }
        aria-expanded={isOpen}
        onClick={() => setIsOpen(current => !current)}
        className="pointer-events-auto relative mb-4 grid h-12 w-12 shrink-0 place-items-center rounded-full bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-lg transition hover:opacity-95 motion-safe:hover:-translate-y-0.5 motion-safe:active:scale-95"
      >
        <span
          key={isOpen ? 'close' : 'open'}
          className="motion-safe:animate-[popIn_160ms_ease-out]"
        >
          {isOpen ? <ChevronDown size={20} /> : <MessageCircle size={20} />}
        </span>
        {unread > 0 && !isOpen && (
          <span
            // Anew for every message, so that it moves once.
            key={unread}
            aria-hidden
            className="absolute -right-0.5 -top-0.5 grid h-5 min-w-5 place-items-center rounded-full bg-coral px-1 text-tiny font-bold ring-2 ring-surface motion-safe:animate-[badgePop_260ms_ease-out]"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
    </div>
  )
}
