'use client'

import { ReactNode, useState } from 'react'
import { LogOut, Trash2, TriangleAlert } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { DeleteWorkspaceModal } from '@/components/workspaces/DeleteWorkspaceModal'
import { LeaveWorkspaceModal } from '@/components/workspaces/LeaveWorkspaceModal'

function Row({
  title,
  text,
  children,
}: {
  title: string
  text: string
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
      <div className="min-w-0 flex-1 basis-56">
        <p className="text-xs font-bold text-ink">{title}</p>
        <p className="mt-0.5 text-detail leading-4 text-muted">{text}</p>
      </div>
      {children}
    </div>
  )
}

// A shared workspace only. Its Owner can't leave before somebody else is the
// Owner, and is the only one who can delete it.
export function LeaveOrDeleteCard({
  name,
  isOwner,
  onLeave,
  onHandOver,
  onDelete,
}: {
  name: string
  isOwner: boolean
  // Takes the person away from here, or says itself what went wrong.
  onLeave: () => Promise<unknown>
  onHandOver: () => void
  onDelete: () => Promise<{ success: boolean; error?: string }>
}) {
  const [asking, setAsking] = useState<'leave' | 'delete' | null>(null)
  const close = () => setAsking(null)

  return (
    <SettingsCard
      icon={TriangleAlert}
      title={isOwner ? 'Leave or delete' : 'Leave'}
    >
      <div className="divide-y divide-line/70">
        {isOwner ? (
          <Row
            title="Leave this workspace"
            text="You are the Owner. Hand it over to somebody else first, then you can leave."
          >
            <Button variant="secondary" onClick={onHandOver}>
              Hand over
            </Button>
          </Row>
        ) : (
          <Row
            title="Leave this workspace"
            text="You'll lose access to its tasks and activity."
          >
            <Button variant="danger" onClick={() => setAsking('leave')}>
              <LogOut size={14} /> Leave
            </Button>
          </Row>
        )}
        {isOwner && (
          <Row
            title="Delete this workspace"
            text="Everything in it is deleted, for everybody. This can't be undone."
          >
            <Button variant="danger" onClick={() => setAsking('delete')}>
              <Trash2 size={14} /> Delete
            </Button>
          </Row>
        )}
      </div>
      {asking === 'leave' && (
        <LeaveWorkspaceModal
          onConfirm={() => onLeave().finally(close)}
          onClose={close}
        />
      )}
      {asking === 'delete' && (
        <DeleteWorkspaceModal name={name} onDelete={onDelete} onClose={close} />
      )}
    </SettingsCard>
  )
}
