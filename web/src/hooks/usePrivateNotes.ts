import { useCallback, useEffect, useRef, useState } from 'react'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

export type PrivateNote = {
  id: string
  content: string
  createdAt: string
  updatedAt: string
}
type PrivateNoteRow = {
  id: string
  content: string
  created_at: string
  updated_at: string
}

export const PRIVATE_NOTE_LIMIT = 10_000

const NO_NOTES: PrivateNote[] = []
// In memory only: what nobody else may read is not left behind on the device.
const PRIVATE_NOTES: SnapshotDescriptor<PrivateNote[]> = {
  entity: 'private-notes',
  validate: (value): value is PrivateNote[] => value === NO_NOTES,
}

// The signed-in person's own notes on a task, or with no task their loose ones,
// oldest first. They live in a table of their own that only their author can
// read, and must never be passed on: not to activity, Slack, reports or AI.
export function usePrivateNotes(
  userId: string | undefined,
  taskId: string | null,
) {
  const {
    data: notes,
    setData: setNotes,
    confirm,
    origin,
  } = useWorkspaceSnapshot<PrivateNote[]>({
    userId,
    scope: taskId ?? 'loose',
    descriptor: PRIVATE_NOTES,
    initial: NO_NOTES,
    persist: false,
  })
  const [error, setError] = useState<string | null>(null)

  // What the server answers while a change is on its way may be from before it.
  const sending = useRef(0)
  const refetch = useRef<() => void>(() => {})

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const supabase = createClient()
    const fetchNotes = async () => {
      if (sending.current > 0) return
      const query = supabase
        .from('private_notes')
        .select('id, content, created_at, updated_at')
        .eq('user_id', userId)
      const { data, error: fetchError } = await (
        taskId ? query.eq('task_id', taskId) : query.is('task_id', null)
      ).order('created_at', { ascending: true })
      if (cancelled || sending.current > 0 || fetchError) return
      confirm(
        ((data ?? []) as PrivateNoteRow[]).map(row => ({
          id: row.id,
          content: row.content,
          createdAt: row.created_at,
          updatedAt: row.updated_at,
        })),
      )
    }
    const soon = coalesce(() => void fetchNotes(), REALTIME_COALESCE_MS)
    refetch.current = soon.run
    void fetchNotes()
    const stopResync = onResync(soon.run)
    const channel = supabase
      .channel(`private-notes-${taskId ?? 'loose'}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'private_notes',
          filter: `user_id=eq.${userId}`,
        },
        soon.run,
      )
      // Not tracked: until its migration is applied this table can't be
      // listened to, and that must not look like a lost connection.
      .subscribe()
    return () => {
      cancelled = true
      soon.cancel()
      refetch.current = () => {}
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, taskId, confirm])

  // Says whether it was saved; `undo` puts back what was there.
  const send = useCallback(
    async (
      write: PromiseLike<{ error: unknown }>,
      message: string,
      undo: () => void,
    ) => {
      setError(null)
      sending.current++
      const { error: writeError } = await write
      sending.current--
      if (writeError) {
        undo()
        setError(message)
      }
      refetch.current()
      return !writeError
    },
    [],
  )

  const addNote = async (content: string) => {
    const id = crypto.randomUUID()
    const now = new Date().toISOString()
    setNotes(current => [
      ...current,
      { id, content, createdAt: now, updatedAt: now },
    ])
    return send(
      createClient()
        .from('private_notes')
        .insert({ id, task_id: taskId, content }),
      "Couldn't save the note.",
      () => setNotes(current => current.filter(note => note.id !== id)),
    )
  }

  const updateNote = async (id: string, content: string) => {
    const before = notes.find(note => note.id === id)
    if (!before) return false
    const replace = (next: PrivateNote) =>
      setNotes(current => current.map(note => (note.id === id ? next : note)))
    replace({ ...before, content, updatedAt: new Date().toISOString() })
    return send(
      createClient().from('private_notes').update({ content }).eq('id', id),
      "Couldn't save the note.",
      () => replace(before),
    )
  }

  const deleteNote = async (id: string) => {
    const before = notes.find(note => note.id === id)
    if (!before) return false
    setNotes(current => current.filter(note => note.id !== id))
    return send(
      createClient().from('private_notes').delete().eq('id', id),
      "Couldn't remove the note.",
      () =>
        setNotes(current =>
          [...current, before].sort((a, b) =>
            a.createdAt.localeCompare(b.createdAt),
          ),
        ),
    )
  }

  return {
    notes,
    // False until the server has answered, so also while the table is missing.
    available: origin !== 'empty',
    error,
    addNote,
    updateNote,
    deleteNote,
  }
}
