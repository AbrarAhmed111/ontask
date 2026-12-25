import { Users } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import { Conversation, otherPerson } from '@/lib/messages/messages'

// The other person's picture with a dot while they are online, or a sign for a
// group.
export function ConversationFace({
  conversation,
  meId,
  onlineUserIds,
}: {
  conversation: Conversation
  meId: string
  onlineUserIds: Set<string>
}) {
  const other = otherPerson(conversation, meId)
  return (
    <span className="relative h-9 w-9 shrink-0">
      {conversation.kind === 'group' ? (
        <span className="grid h-full w-full place-items-center rounded-full bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]">
          <Users size={15} />
        </span>
      ) : (
        <Avatar person={other ?? {}} className="h-full w-full text-xs" />
      )}
      {other && onlineUserIds.has(other.userId) && (
        <span className="absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-surface">
          <span className="sr-only">Online</span>
        </span>
      )}
    </span>
  )
}
