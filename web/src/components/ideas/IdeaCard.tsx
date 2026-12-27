'use client'

import { useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Trash2,
} from 'lucide-react'
import {
  IDEA_TYPES,
  IdeaStatusBadge,
  IdeaTypeIcon,
  ideaDate,
  linkedWork,
} from '@/components/ideas/IdeaBadges'
import { PersonButton } from '@/components/profile/ProfileContext'
import { ActionSheet } from '@/components/ui/ActionSheet'
import { Avatar } from '@/components/ui/Avatar'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { SwipeRow } from '@/components/ui/SwipeRow'
import { useIsPhone } from '@/hooks/useIsPhone'
import type { Idea, WorkspaceMember } from '@/types/workspace'

const FACES = 3

// An idea in the grid. The whole card opens it; "…", or holding the card on a
// phone, has what can be done with it.
export function IdeaCard({
  idea,
  highlighted = false,
  members,
  onOpen,
  onEdit,
  onArchive,
  onUnarchive,
  onDelete,
}: {
  idea: Idea
  // Briefly ringed when a link opened the page at it.
  highlighted?: boolean
  members: WorkspaceMember[]
  onOpen: () => void
  onEdit: () => void
  onArchive: () => void
  onUnarchive: () => void
  // Omitted for an idea this person may not delete.
  onDelete?: () => void
}) {
  const isPhone = useIsPhone()
  const [menuOpen, setMenuOpen] = useState(false)
  const credited = members.filter(m => idea.creditedUserIds.includes(m.userId))
  const actions = [
    { label: 'Open', icon: <Maximize2 size={15} />, run: onOpen },
    { label: 'Edit', icon: <Pencil size={15} />, run: onEdit },
    idea.archivedAt
      ? {
          label: 'Unarchive',
          icon: <ArchiveRestore size={15} />,
          run: onUnarchive,
        }
      : { label: 'Archive', icon: <Archive size={15} />, run: onArchive },
    ...(onDelete
      ? [{ label: 'Delete', icon: <Trash2 size={15} />, run: onDelete }]
      : []),
  ]

  return (
    <>
      <SwipeRow className="rounded-2xl" onHold={() => setMenuOpen(true)}>
        <article
          id={`idea-${idea.id}`}
          className={`relative flex min-w-0 flex-col rounded-2xl border bg-panel p-5 shadow-sm transition hover:border-sage hover:shadow-md sm:min-h-44 ${highlighted ? 'border-[var(--ws-accent,#375b4b)] ring-2 ring-inset ring-[var(--ws-accent,#375b4b)]' : 'border-line'}`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="flex items-center gap-1.5 text-[11px] font-semibold text-muted">
              <IdeaTypeIcon type={idea.type} />
              {(IDEA_TYPES[idea.type] ?? IDEA_TYPES.idea).label}
            </span>
            <div className="relative z-10 -my-1.5 -mr-2">
              <button
                type="button"
                aria-label={`More for ${idea.title}`}
                aria-expanded={menuOpen}
                onClick={() => setMenuOpen(open => !open)}
                className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-10 max-sm:w-10"
              >
                <MoreHorizontal size={16} />
              </button>
              {menuOpen && !isPhone && (
                <DropdownPanel
                  onClose={() => setMenuOpen(false)}
                  className="w-40 p-1.5"
                >
                  {actions.map(({ label, icon, run }) => (
                    <button
                      key={label}
                      type="button"
                      onClick={() => {
                        setMenuOpen(false)
                        run()
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition ${label === 'Delete' ? 'text-coral hover:bg-coral/10' : 'text-ink hover:bg-slate-100'}`}
                    >
                      {icon}
                      {label}
                    </button>
                  ))}
                </DropdownPanel>
              )}
            </div>
          </div>
          <h2 className="mt-3 text-sm font-bold text-ink">
            <button
              type="button"
              onClick={onOpen}
              // Stretched over the card, so all of it opens the idea.
              className="max-w-full break-words text-left outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-4 focus-visible:after:ring-sage/30"
            >
              {idea.title}
            </button>
          </h2>
          {idea.description && (
            <p className="mt-1 line-clamp-3 break-words text-xs leading-5 text-muted">
              {idea.description}
            </p>
          )}
          <div className="mt-auto flex items-center justify-between gap-3 pt-5">
            <div className="flex min-h-6 min-w-0 items-center gap-2 text-[11px] text-muted">
              {credited.length > 0 && (
                <div className="relative z-10 flex shrink-0 -space-x-1.5">
                  {credited.slice(0, FACES).map(person => {
                    const name = person.fullName || person.email || 'Member'
                    return (
                      <PersonButton
                        key={person.userId}
                        userId={person.userId}
                        name={name}
                        title={`Credit to ${name}`}
                        className="rounded-full"
                      >
                        <Avatar
                          person={person}
                          className="h-6 w-6 border-2 border-panel text-[9px]"
                        />
                      </PersonButton>
                    )
                  })}
                  {credited.length > FACES && (
                    <span className="grid h-6 place-items-center pl-3 text-[10px] font-semibold">
                      +{credited.length - FACES}
                    </span>
                  )}
                </div>
              )}
              <span className="truncate">
                {linkedWork(idea) || ideaDate(idea.createdAt)}
              </span>
            </div>
            <IdeaStatusBadge status={idea.status} />
          </div>
        </article>
      </SwipeRow>
      {/* Outside the row, which would otherwise take its touches for its own. */}
      {menuOpen && isPhone && (
        <ActionSheet
          title={idea.title}
          actions={actions}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </>
  )
}
