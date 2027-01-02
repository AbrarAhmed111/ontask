import { Bell } from 'lucide-react'

// On a card of the workspaces page: how much is unread behind it.
export function UnreadBadge({ count }: { count: number }) {
  if (count === 0) return null
  return (
    <span
      // Anew for every one, so that it moves once.
      key={count}
      className="inline-flex shrink-0 items-center gap-1 rounded-full bg-coral px-2 py-0.5 text-detail font-bold tabular-nums text-on-accent motion-safe:animate-[badgePop_260ms_ease-out]"
    >
      <Bell size={11} aria-hidden /> {count > 99 ? '99+' : count} unread
    </span>
  )
}
