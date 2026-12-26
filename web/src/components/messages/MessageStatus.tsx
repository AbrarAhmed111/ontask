import { Avatar } from '@/components/ui/Avatar'
import type { ConversationPerson } from '@/lib/messages/messages'

const FACES = 5

// Under one's own last message in a group: who has read it.
export function MessageStatus({
  label,
  seenBy,
}: {
  label: string
  seenBy: ConversationPerson[]
}) {
  return (
    <p className="flex items-center justify-end gap-1.5 px-4 pt-1 text-[10px] text-muted">
      <span aria-hidden className="flex -space-x-1">
        {seenBy.slice(0, FACES).map(person => (
          <Avatar
            key={person.userId}
            person={person}
            className="h-4 w-4 text-[7px] ring-2 ring-panel motion-safe:animate-[popIn_180ms_ease-out]"
          />
        ))}
      </span>
      {label}
    </p>
  )
}
