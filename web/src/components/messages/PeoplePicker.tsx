'use client'

import { useState } from 'react'
import { personName } from '@/components/planning/PeopleOnTask'
import { Avatar } from '@/components/ui/Avatar'
import type { WorkspaceMember } from '@/types/workspace'

const SEARCH_FROM = 8

// Tick people of the workspace.
export function PeoplePicker({
  people,
  chosen,
  onChange,
}: {
  people: WorkspaceMember[]
  chosen: string[]
  onChange: (userIds: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const text = query.trim().toLowerCase()
  const shown = people.filter(person =>
    `${person.fullName ?? ''} ${person.email ?? ''}`
      .toLowerCase()
      .includes(text),
  )
  return (
    <div>
      {people.length >= SEARCH_FROM && (
        <input
          type="search"
          value={query}
          onChange={event => setQuery(event.target.value)}
          placeholder="Find a person"
          aria-label="Find a person"
          className="mb-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink outline-none placeholder:text-muted focus:border-[var(--ws-accent,#375b4b)]"
        />
      )}
      <ul className="max-h-64 space-y-0.5 overflow-y-auto rounded-xl border border-line p-1.5">
        {shown.map(person => {
          const isChosen = chosen.includes(person.userId)
          return (
            <li key={person.userId}>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-2 transition hover:bg-slate-100">
                <input
                  type="checkbox"
                  checked={isChosen}
                  onChange={() =>
                    onChange(
                      isChosen
                        ? chosen.filter(id => id !== person.userId)
                        : [...chosen, person.userId],
                    )
                  }
                  className="h-4 w-4 accent-[var(--ws-accent,#375b4b)]"
                />
                <Avatar person={person} className="h-7 w-7 text-[10px]" />
                <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
                  {personName(person)}
                </span>
              </label>
            </li>
          )
        })}
        {shown.length === 0 && (
          <li className="px-2 py-4 text-center text-xs text-muted">
            Nobody by that name here.
          </li>
        )}
      </ul>
    </div>
  )
}
