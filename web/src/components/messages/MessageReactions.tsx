'use client'

import { useState } from 'react'
import type { Message } from '@/lib/messages/messages'

export function MessageReactions({
  message,
  meId,
  nameOfId,
  onReact,
}: {
  message: Message
  meId: string
  nameOfId: (userId: string) => string
  onReact: (emoji: string) => void
}) {
  const reactions = Object.entries(message.reactions).filter(
    ([, people]) => people.length > 0,
  )
  // Those that were there already do not move.
  const [before] = useState(() => new Set(reactions.map(([emoji]) => emoji)))
  if (reactions.length === 0) return null
  return (
    <div className="mt-1 flex flex-wrap gap-1">
      {reactions.map(([emoji, people]) => {
        const isMine = people.includes(meId)
        const names = people
          .slice(0, 12)
          .map(id => (id === meId ? 'You' : nameOfId(id)))
        const more = people.length - names.length
        const who = `${names.join(', ')}${more > 0 ? ` and ${more} more` : ''}`
        return (
          <button
            key={emoji}
            type="button"
            aria-pressed={isMine}
            aria-label={`${emoji} ${people.length}: ${who}`}
            title={who}
            onClick={() => onReact(emoji)}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold tabular-nums transition motion-safe:active:scale-90 ${before.has(emoji) ? '' : 'motion-safe:animate-[badgePop_260ms_ease-out]'} ${
              isMine
                ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                : 'border-line bg-surface text-muted hover:text-ink'
            }`}
          >
            <span className="text-xs leading-none">{emoji}</span>
            <span
              key={people.length}
              className="motion-safe:animate-[fadeIn_200ms_ease-out]"
            >
              {people.length}
            </span>
          </button>
        )
      })}
    </div>
  )
}
