'use client'

import { MessagesSquare } from 'lucide-react'
import { useChatContext } from '@/components/messages/ChatContext'
import { unreadConversations } from '@/lib/messages/messages'

// The Inbox entry of the navigation, with a dot while something waits.
export function MessagesIcon({
  size,
  className = '',
}: {
  size?: number
  className?: string
}) {
  const waiting = unreadConversations(useChatContext()?.conversations ?? [])
  return (
    <span className={`relative inline-flex ${className}`}>
      <MessagesSquare size={size} />
      {waiting > 0 && (
        <>
          <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-coral ring-2 ring-surface" />
          <span className="sr-only">Unread</span>
        </>
      )}
    </span>
  )
}
