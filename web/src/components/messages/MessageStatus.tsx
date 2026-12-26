import { Check, CheckCheck, Clock } from 'lucide-react'
import { Avatar } from '@/components/ui/Avatar'
import type { Delivery } from '@/lib/messages/messages'

const FACES = 5

// Under one's own last message: on its way, sent, or read, and by whom.
export function MessageStatus({
  delivery: { state, label, seenBy },
  isGroup,
}: {
  delivery: Delivery
  isGroup: boolean
}) {
  const Sign =
    state === 'sending' ? Clock : state === 'sent' ? Check : CheckCheck
  return (
    <p className="flex items-center justify-end gap-1.5 px-4 pt-1 text-[10px] text-muted">
      {isGroup && seenBy.length > 0 && (
        <span aria-hidden className="flex -space-x-1">
          {seenBy.slice(0, FACES).map(person => (
            <Avatar
              key={person.userId}
              person={person}
              className="h-4 w-4 text-[7px] ring-2 ring-panel motion-safe:animate-[popIn_180ms_ease-out]"
            />
          ))}
        </span>
      )}
      {label}
      <Sign
        // Anew for each step, so that it moves once.
        key={state}
        size={12}
        aria-hidden
        className={`shrink-0 motion-safe:animate-[popIn_180ms_ease-out] ${state === 'seen' ? 'text-[var(--ws-accent,#375b4b)]' : ''}`}
      />
    </p>
  )
}
