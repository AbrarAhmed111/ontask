'use client'

import { useState } from 'react'
import { Lock, Users } from 'lucide-react'
import { PersonButton } from '@/components/profile/ProfileContext'
import { NotesThread } from '@/components/tasks/NotesThread'
import { TaskFiles } from '@/components/tasks/TaskFiles'
import { TaskPresenceLine } from '@/components/tasks/TaskPresenceLine'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { useOptionalWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import type { AuthUser } from '@/hooks/useAuth'
import { PRIVATE_NOTE_LIMIT, usePrivateNotes } from '@/hooks/usePrivateNotes'
import { useTaskNotes } from '@/hooks/useTaskNotes'
import { useTaskPresence } from '@/hooks/useTaskPresence'
import { WorkspaceMember } from '@/types/workspace'

function authorName(authorId: string, members: WorkspaceMember[]) {
  const member = members.find(m => m.userId === authorId)
  return member?.fullName || member?.email || 'Someone'
}

// Notes on a single task -- author, content, created/updated -- see
// project_document/ontask-evolution2-plan.md Rules 3, 12, 13. Rendered as an
// expandable panel appended to the existing task card rather than a new
// task-detail surface (there isn't one today, and building one solely to
// host notes would be disproportionate — matches the collapsed/expanded
// pattern WorkspaceParentTaskCard already uses).
//
// In a shared workspace a second tab holds the reader's private notes. The two
// never mix: each keeps its own draft, and only the team's says someone is
// typing.
export function TaskNotesPanel({
  taskId,
  workspaceId,
  user,
  members,
}: {
  taskId: string
  // The task's workspace: what its notes are cached under.
  workspaceId: string
  user: AuthUser | null
  members: WorkspaceMember[]
}) {
  const { notes, ready, error, addNote, updateNote, deleteNote } = useTaskNotes(
    taskId,
    user,
    workspaceId,
  )
  // In the Personal Workspace every note is private already.
  const isPersonal = useOptionalWorkspaceDetail()?.isPersonal ?? false
  const mine = usePrivateNotes(isPersonal ? undefined : user?.id, taskId)
  const [tab, setTab] = useState<'team' | 'mine'>('team')
  // Presence: who else has this task open, and whether they are typing here.
  const { viewers, pulseTyping } = useTaskPresence(
    taskId,
    user,
    user?.fullName || user?.email || 'Someone',
  )

  const shown = mine.available ? tab : 'team'
  return (
    <div className="space-y-3 rounded-xl border border-line/70 bg-surface/50 p-3">
      <TaskFiles taskId={taskId} workspaceId={workspaceId} userId={user?.id} />
      {mine.available && (
        <SegmentedControl
          label="Notes"
          options={[
            { id: 'team', label: 'Team', icon: Users },
            {
              id: 'mine',
              label: mine.notes.length
                ? `Only you (${mine.notes.length})`
                : 'Only you',
              icon: Lock,
            },
          ]}
          value={shown}
          onChange={setTab}
        />
      )}
      <div hidden={shown !== 'team'} className="space-y-3">
        {error && <p className="text-detail text-coral">{error}</p>}
        <TaskPresenceLine viewers={viewers} />
        {!ready ? (
          <p className="text-detail text-muted">Loading notes…</p>
        ) : (
          <NotesThread
            notes={notes}
            empty={
              isPersonal
                ? 'No notes yet.'
                : 'No notes yet — add context the team should know.'
            }
            placeholder={
              isPersonal
                ? 'Add a note…'
                : 'Add a note for the team. @ names somebody.'
            }
            authorOf={note => (
              <PersonButton
                userId={note.authorId}
                name={authorName(note.authorId, members)}
              >
                {authorName(note.authorId, members)}
              </PersonButton>
            )}
            canEdit={note => note.authorId === user?.id}
            onAdd={addNote}
            onUpdate={updateNote}
            onDelete={deleteNote}
            onTyping={pulseTyping}
            mentionable={isPersonal ? undefined : members}
            userId={user?.id}
          />
        )}
      </div>
      {mine.available && (
        <div hidden={shown !== 'mine'} className="space-y-3">
          {mine.error && (
            <p role="alert" className="text-detail text-coral">
              {mine.error}
            </p>
          )}
          <NotesThread
            notes={mine.notes}
            empty="Nobody else can read what you write here, workspace owners included."
            placeholder="Add a note only you can see…"
            maxLength={PRIVATE_NOTE_LIMIT}
            onAdd={mine.addNote}
            onUpdate={mine.updateNote}
            onDelete={mine.deleteNote}
          />
        </div>
      )}
    </div>
  )
}
