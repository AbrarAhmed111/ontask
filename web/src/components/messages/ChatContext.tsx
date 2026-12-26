'use client'

import {
  ReactNode,
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
} from 'react'
import { Chat, useChat } from '@/hooks/useChat'
import { useUnreadTitle } from '@/hooks/useUnreadTitle'
import { unreadMessages } from '@/lib/messages/messages'
import type { Feed } from '@/lib/messages/messageStore'

type ChatContextValue = Chat & {
  // A client of a project, who has no more of the workspace than their chat.
  isClient: boolean
  // Where the Inbox is, to open a conversation there.
  inboxPath: string
}

const ChatContext = createContext<ChatContextValue | null>(null)

// One for the whole workspace, above its pages: the Inbox, the floating windows
// and the navigation show the same conversations, and moving between pages
// loses nothing. An empty `workspaceId` (a Personal Workspace, or one not known
// yet) loads nothing.
export function ChatProvider({
  workspaceId,
  userId,
  userName,
  isClient = false,
  inboxPath,
  children,
}: {
  workspaceId: string
  userId: string
  userName: string
  isClient?: boolean
  inboxPath: string
  children: ReactNode
}) {
  const me = useMemo(() => ({ id: userId, name: userName }), [userId, userName])
  const chat = useChat(workspaceId, me)
  useUnreadTitle(unreadMessages(chat.conversations))
  const value = useMemo(
    () => ({ ...chat, isClient, inboxPath }),
    [chat, isClient, inboxPath],
  )
  return <ChatContext.Provider value={value}>{children}</ChatContext.Provider>
}

// Null outside of a workspace.
export const useChatContext = () => useContext(ChatContext)

export function useChatHere(): ChatContextValue {
  const chat = useContext(ChatContext)
  if (!chat) throw new Error('Chat is used outside of ChatProvider')
  return chat
}

export function useFeed(key: string): Feed {
  const { store } = useChatHere()
  return useSyncExternalStore(
    store.subscribe,
    () => store.feed(key),
    () => store.feed(key),
  )
}
