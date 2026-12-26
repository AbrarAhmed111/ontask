'use client'

import { useEffect, useState } from 'react'
import { Hash, Users } from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { PresenceIndicator } from '@/components/messages/PresenceIndicator'
import { Avatar } from '@/components/ui/Avatar'
import { chatFileUrl } from '@/lib/messages/fileUrls'
import { Conversation, otherPerson } from '@/lib/messages/messages'

export function PersonFace({
  person,
  className = 'h-9 w-9 text-xs',
}: {
  person: {
    userId?: string
    fullName: string | null
    email: string | null
    avatarUrl: string | null
  }
  className?: string
}) {
  return (
    <span className={`relative shrink-0 ${className}`}>
      <Avatar person={person} className="h-full w-full" />
      {person.userId && <PresenceIndicator userId={person.userId} />}
    </span>
  )
}

// The other person's picture and whether they are there, or the picture or sign
// of a group.
export function ConversationFace({
  conversation,
  className = 'h-9 w-9 text-xs',
}: {
  conversation: Conversation
  className?: string
}) {
  const { me } = useChatHere()
  const { avatarPath } = conversation
  const [picture, setPicture] = useState<{ path: string; url: string } | null>(
    null,
  )
  useEffect(() => {
    if (!avatarPath) return
    let cancelled = false
    void chatFileUrl(avatarPath).then(url => {
      if (!cancelled && url) setPicture({ path: avatarPath, url })
    })
    return () => {
      cancelled = true
    }
  }, [avatarPath])

  if (conversation.kind === 'direct') {
    const other = otherPerson(conversation, me.id)
    return (
      <PersonFace
        person={other ?? { fullName: null, email: null, avatarUrl: null }}
        className={className}
      />
    )
  }
  const Sign = conversation.isGeneral ? Hash : Users
  return (
    <span
      className={`grid shrink-0 place-items-center overflow-hidden rounded-xl bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)] ${className}`}
    >
      {avatarPath && picture?.path === avatarPath ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={picture.url} alt="" className="h-full w-full object-cover" />
      ) : (
        <Sign size={15} />
      )}
    </span>
  )
}
