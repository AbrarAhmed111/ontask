'use client'

import { useState } from 'react'
import { PersonFace } from '@/components/messages/ConversationFace'
import { SearchField } from '@/components/messages/SearchField'
import type { ChatPerson } from '@/hooks/useChat'
import { nameOf } from '@/lib/messages/messages'

// Below this many everybody is in sight.
const SEARCH_FROM = 8

export const matchesPerson = (person: ChatPerson, query: string) => {
  const text =
    `${person.fullName ?? ''} ${person.email ?? ''} ${person.projects.join(' ')}`.toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every(word => text.includes(word))
}

// Tick people of the workspace, and the clients one is connected with.
export function PeoplePicker({
  people,
  chosen,
  onChange,
}: {
  people: ChatPerson[]
  chosen: string[]
  onChange: (userIds: string[]) => void
}) {
  const [query, setQuery] = useState('')
  const shown = people.filter(person => matchesPerson(person, query))
  const groups = [
    { label: 'Team', people: shown.filter(p => p.kind === 'member') },
    { label: 'Clients', people: shown.filter(p => p.kind === 'client') },
  ].filter(group => group.people.length > 0)
  return (
    <div>
      {people.length >= SEARCH_FROM && (
        <SearchField
          value={query}
          onChange={setQuery}
          label="Find a person"
          className="mb-2"
        />
      )}
      <div className="max-h-64 overflow-y-auto rounded-xl border border-line p-1.5">
        {groups.map(group => (
          <section key={group.label} aria-label={group.label}>
            {(groups.length > 1 || group.label === 'Clients') && (
              <h3 className="px-2 pb-1 pt-1.5 text-[10px] font-semibold text-muted">
                {group.label}
              </h3>
            )}
            <ul className="space-y-0.5">
              {group.people.map(person => {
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
                      <PersonFace
                        person={person}
                        className="h-7 w-7 text-[10px]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-xs font-semibold text-ink">
                          {nameOf(person)}
                        </span>
                        {person.projects.length > 0 && (
                          <span className="block truncate text-[10px] text-muted">
                            {person.projects.join(', ')}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                )
              })}
            </ul>
          </section>
        ))}
        {shown.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-muted">
            Nobody by that name here.
          </p>
        )}
      </div>
    </div>
  )
}
