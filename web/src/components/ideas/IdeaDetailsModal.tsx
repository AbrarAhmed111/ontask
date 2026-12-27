'use client'

import { ReactNode } from 'react'
import { Archive, ArchiveRestore, Pencil, Trash2 } from 'lucide-react'
import {
  IDEA_TYPES,
  IdeaStatusBadge,
  ideaDate,
  linkedWork,
} from '@/components/ideas/IdeaBadges'
import { PersonButton } from '@/components/profile/ProfileContext'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import type { Idea, WorkspaceMember } from '@/types/workspace'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[6rem_minmax(0,1fr)] items-center gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-ink">{children}</dd>
    </div>
  )
}

function Person({ member }: { member: WorkspaceMember }) {
  const name = member.fullName || member.email || 'Member'
  return (
    <PersonButton
      userId={member.userId}
      name={name}
      className="inline-flex max-w-full items-center gap-1.5 font-semibold"
    >
      <Avatar person={member} className="h-5 w-5 shrink-0 text-[9px]" />
      <span className="truncate">{name}</span>
    </PersonButton>
  )
}

// One idea in full, opened from its card.
export function IdeaDetailsModal({
  idea,
  members,
  onEdit,
  onArchive,
  onUnarchive,
  onDelete,
  onClose,
}: {
  idea: Idea
  members: WorkspaceMember[]
  onEdit: () => void
  onArchive: () => void
  onUnarchive: () => void
  // Omitted for an idea this person may not delete.
  onDelete?: () => void
  onClose: () => void
}) {
  const creator = members.find(m => m.userId === idea.createdBy)
  const credited = members.filter(m => idea.creditedUserIds.includes(m.userId))
  const work = linkedWork(idea)
  return (
    <Modal
      eyebrow={(IDEA_TYPES[idea.type] ?? IDEA_TYPES.idea).label}
      title={idea.title}
      onClose={onClose}
    >
      {idea.description && (
        <p className="mb-5 whitespace-pre-line break-words text-sm leading-6 text-ink">
          {idea.description}
        </p>
      )}
      <dl className="space-y-3 border-t border-line pt-4 text-xs">
        <Row label="Status">
          <IdeaStatusBadge status={idea.status} />
        </Row>
        {credited.length > 0 && (
          <Row label="Credit">
            <div className="flex flex-wrap gap-x-4 gap-y-2">
              {credited.map(member => (
                <Person key={member.userId} member={member} />
              ))}
            </div>
          </Row>
        )}
        {work && <Row label="Linked work">{work}</Row>}
        {creator && (
          <Row label="Added by">
            <Person member={creator} />
          </Row>
        )}
        <Row label="Added on">{ideaDate(idea.createdAt)}</Row>
      </dl>
      <div className="mt-5 flex items-center gap-2 border-t border-line pt-4">
        {onDelete && (
          <Button variant="danger" onClick={onDelete}>
            <Trash2 size={14} /> Delete
          </Button>
        )}
        <div className="ml-auto flex gap-2">
          {idea.archivedAt ? (
            <Button variant="ghost" onClick={onUnarchive}>
              <ArchiveRestore size={14} /> Unarchive
            </Button>
          ) : (
            <Button variant="ghost" onClick={onArchive}>
              <Archive size={14} /> Archive
            </Button>
          )}
          <Button onClick={onEdit}>
            <Pencil size={14} /> Edit
          </Button>
        </div>
      </div>
    </Modal>
  )
}
