'use client'

import { MessagesSquare } from 'lucide-react'
import { useMessagesContext } from '@/components/messages/MessagesContext'
import { unreadConversations } from '@/lib/messages/messages'

// The Messages entry of the navigation, with a dot while something waits.
export function MessagesIcon({
  size,
  className = '',
}: {
  size?: number
  className?: string
}) {
  const waiting = unreadConversations(useMessagesContext()?.conversations ?? [])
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
