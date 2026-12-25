'use client'

import { useMemo } from 'react'
import { Lock } from 'lucide-react'
import { NotesThread } from '@/components/tasks/NotesThread'
import { PRIVATE_NOTE_LIMIT, usePrivateNotes } from '@/hooks/usePrivateNotes'

// Notes that belong to no task, on Today, newest first.
export function PrivateNotes({ userId }: { userId: string | undefined }) {
  const { notes, available, error, addNote, updateNote, deleteNote } =
    usePrivateNotes(userId, null)
  const newestFirst = useMemo(() => [...notes].reverse(), [notes])
  if (!available) return null
  return (
    <section aria-labelledby="today-notes">
      <h3
        id="today-notes"
        className="mb-2 flex items-center gap-2 text-sm font-bold text-ink"
      >
        Private notes
        <Lock size={12} aria-hidden className="text-muted" />
      </h3>
      {error && (
        <p role="alert" className="mb-2 text-[11px] text-coral">
          {error}
        </p>
      )}
      <NotesThread
        composerFirst
        notes={newestFirst}
        empty="Only you can read these."
        placeholder="Write something down…"
        maxLength={PRIVATE_NOTE_LIMIT}
        onAdd={addNote}
        onUpdate={updateNote}
        onDelete={deleteNote}
      />
    </section>
  )
}
