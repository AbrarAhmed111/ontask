'use client'

import { useState } from 'react'
import { Pin } from 'lucide-react'
import { useChatHere, useFeed } from '@/components/messages/ChatContext'
import { useFoundMessages } from '@/hooks/useFoundMessages'
import { messagePreview } from '@/lib/messages/liveList'
import type { Message } from '@/lib/messages/messages'

// What is pinned, above the conversation. Each click goes to one and shows the
// next.
export function PinnedBar({
  conversationId,
  onOpen,
}: {
  conversationId: string
  onOpen: (message: Message) => void
}) {
  const { workspaceId } = useChatHere()
  const feed = useFeed(conversationId)
  const [step, setStep] = useState(0)
  // Read again when something here is pinned or unpinned.
  const known = (feed.messages ?? []).filter(m => m.pinnedAt).length
  const { found } = useFoundMessages(
    { workspaceId, conversationId, kind: 'pinned' },
    known,
  )
  const pinned = (found ?? []).filter(m => {
    const here = feed.messages?.find(other => other.id === m.id)
    return !here || here.pinnedAt
  })
  if (pinned.length === 0) return null
  const at = step % pinned.length
  const message = pinned[at]
  return (
    <button
      type="button"
      onClick={() => {
        onOpen(message)
        setStep(at + 1)
      }}
      className="flex shrink-0 items-center gap-2 border-b border-line bg-panel px-4 py-1.5 text-left text-[11px] transition-colors hover:bg-slate-50 motion-safe:animate-[fadeIn_180ms_ease-out]"
    >
      <Pin
        size={12}
        aria-hidden
        className="shrink-0 text-[var(--ws-accent,#375b4b)]"
      />
      <span className="shrink-0 font-semibold text-ink">
        {pinned.length === 1
          ? 'Pinned'
          : `Pinned ${at + 1} of ${pinned.length}`}
      </span>
      <span
        key={message.id}
        className="min-w-0 truncate text-muted motion-safe:animate-[fadeIn_180ms_ease-out]"
      >
        {messagePreview(message)}
      </span>
    </button>
  )
}
