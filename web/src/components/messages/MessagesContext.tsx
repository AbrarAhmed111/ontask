'use client'

import { ReactNode, createContext, useContext } from 'react'
import { useConversations } from '@/hooks/useConversations'

type Messages = ReturnType<typeof useConversations>

const MessagesContext = createContext<Messages | null>(null)

// Loaded once for the whole workspace: the page shows the conversations, the
// navigation whether something waits in them. An empty `workspaceId` (a Personal
// Workspace, or one not known yet) loads nothing.
export function MessagesProvider({
  workspaceId,
  userId,
  children,
}: {
  workspaceId: string
  userId: string
  children: ReactNode
}) {
  return (
    <MessagesContext.Provider value={useConversations(workspaceId, userId)}>
      {children}
    </MessagesContext.Provider>
  )
}

// Null outside of a workspace.
export const useMessagesContext = () => useContext(MessagesContext)
