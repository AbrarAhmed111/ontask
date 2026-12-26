'use client'

import { useState } from 'react'
import {
  EMOJI,
  findEmoji,
  recentEmoji,
  rememberEmoji,
} from '@/lib/messages/emoji'

// The content of a panel (DropdownPanel).
export function EmojiPicker({ onPick }: { onPick: (emoji: string) => void }) {
  const [query, setQuery] = useState('')
  const [recent] = useState(() => {
    const about = new Map(EMOJI.flatMap(({ emoji }) => emoji))
    return recentEmoji().map((sign): [string, string] => [
      sign,
      about.get(sign) ?? sign,
    ])
  })
  const groups = query.trim()
    ? [{ group: 'Found', emoji: findEmoji(query) }]
    : recent.length > 0
      ? [{ group: 'Recent', emoji: recent }, ...EMOJI]
      : EMOJI
  return (
    <div className="flex h-64 w-72 max-w-full flex-col">
      <input
        autoFocus
        type="search"
        value={query}
        onChange={event => setQuery(event.target.value)}
        placeholder="Find an emoji"
        aria-label="Find an emoji"
        className="m-2 rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none placeholder:text-muted focus:border-[var(--ws-accent,#375b4b)]"
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {groups.map(({ group, emoji }) => (
          <section key={group} aria-label={group}>
            <h3 className="px-1 pb-1 pt-1.5 text-[10px] font-semibold text-muted">
              {group}
            </h3>
            <div className="grid grid-cols-8">
              {emoji.map(([sign, about]) => (
                <button
                  key={sign}
                  type="button"
                  title={about}
                  aria-label={about}
                  onClick={() => {
                    rememberEmoji(sign)
                    onPick(sign)
                  }}
                  className="grid h-8 place-items-center rounded-lg text-lg leading-none transition hover:bg-slate-100 motion-safe:hover:scale-110 motion-safe:active:scale-95"
                >
                  {sign}
                </button>
              ))}
            </div>
            {emoji.length === 0 && (
              <p className="py-6 text-center text-xs text-muted">
                No emoji by that name.
              </p>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
