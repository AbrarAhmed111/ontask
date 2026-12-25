import { useCallback, useEffect, useRef, useState } from 'react'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import type { TimeBlock } from '@/lib/planning/timeline'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'
import { PERSONAL_WORKSPACE_SLUG } from '@/lib/workspaces'
import type { WorkspaceType } from '@/types/workspace'

type TimeBlockRow = {
  id: string
  task_id: string | null
  title: string | null
  starts_at: string
  ends_at: string
  workspace_tasks: {
    title: string
    workspaces: { slug: string; type: WorkspaceType; accent: string } | null
  } | null
}

function rowToBlock(row: TimeBlockRow): TimeBlock {
  const workspace = row.workspace_tasks?.workspaces
  return {
    id: row.id,
    taskId: row.task_id,
    title: row.title,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    task:
      row.workspace_tasks && workspace
        ? {
            name: row.workspace_tasks.title,
            slug:
              workspace.type === 'personal'
                ? PERSONAL_WORKSPACE_SLUG
                : workspace.slug,
            accent: workspace.accent,
          }
        : null,
  }
}

const NO_BLOCKS: TimeBlock[] = []
const TIME_BLOCKS: SnapshotDescriptor<TimeBlock[]> = {
  entity: 'time-blocks',
  validate: (value): value is TimeBlock[] => value === NO_BLOCKS,
}
// A block moved with the arrow keys changes with every press; only where it
// ends up is saved.
const SAVE_AFTER_MS = 400

export type BlockChange = Partial<
  Pick<TimeBlock, 'title' | 'startsAt' | 'endsAt'>
>

// The signed-in person's own time blocks from `from` (the start of today) on.
// Nobody else can read them. A change shows at once and is put back if it is
// refused.
export function useTimeBlocks(userId: string | undefined, from: string) {
  const {
    data: blocks,
    setData: setBlocks,
    confirm,
  } = useWorkspaceSnapshot<TimeBlock[]>({
    userId,
    scope: from,
    descriptor: TIME_BLOCKS,
    initial: NO_BLOCKS,
    persist: false,
  })
  const [error, setError] = useState<string | null>(null)
  const clearError = useCallback(() => setError(null), [])

  // Changes on their way to the server. What it answers meanwhile may be from
  // before them, so reading waits until they are in.
  const unsaved = useRef(
    new Map<string, { change: BlockChange; timer: number }>(),
  )
  const sending = useRef(0)
  const refetch = useRef<() => void>(() => {})

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const supabase = createClient()
    const fetchBlocks = async () => {
      const waiting = () => sending.current > 0 || unsaved.current.size > 0
      // The last change to be saved asks again.
      if (waiting()) return
      const { data, error: fetchError } = await supabase
        .from('time_blocks')
        .select('*, workspace_tasks(title, workspaces(slug, type, accent))')
        .eq('user_id', userId)
        .gt('ends_at', from)
        .order('starts_at', { ascending: true })
      if (cancelled || waiting() || fetchError) return
      confirm(((data ?? []) as TimeBlockRow[]).map(rowToBlock))
    }
    const soon = coalesce(() => void fetchBlocks(), REALTIME_COALESCE_MS)
    refetch.current = soon.run
    soon.run()
    const stopResync = onResync(soon.run)
    const channel = supabase
      .channel(`time-blocks-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'time_blocks',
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
  }, [userId, from, confirm])

  const send = useCallback(
    async (
      write: PromiseLike<{ error: unknown }>,
      message: string,
      undo: () => void,
    ) => {
      sending.current++
      const { error: writeError } = await write
      sending.current--
      if (writeError) {
        undo()
        setError(message)
      }
      refetch.current()
    },
    [],
  )

  const addBlock = (block: TimeBlock) => {
    setBlocks(current => [...current, block])
    void send(
      createClient().from('time_blocks').insert({
        id: block.id,
        task_id: block.taskId,
        title: block.title,
        starts_at: block.startsAt,
        ends_at: block.endsAt,
      }),
      "Couldn't set that time aside.",
      () => setBlocks(current => current.filter(b => b.id !== block.id)),
    )
  }

  // What was last known to be saved, to go back to.
  const saved = useRef(new Map<string, TimeBlock>())
  const save = useCallback(
    (id: string) => {
      const waiting = unsaved.current.get(id)
      if (!waiting) return
      window.clearTimeout(waiting.timer)
      unsaved.current.delete(id)
      const before = saved.current.get(id)
      saved.current.delete(id)
      const { title, startsAt, endsAt } = waiting.change
      void send(
        createClient()
          .from('time_blocks')
          .update({
            ...(title !== undefined && { title }),
            ...(startsAt !== undefined && { starts_at: startsAt }),
            ...(endsAt !== undefined && { ends_at: endsAt }),
          })
          .eq('id', id),
        "Couldn't change that block.",
        () =>
          before &&
          setBlocks(current => current.map(b => (b.id === id ? before : b))),
      )
    },
    [send, setBlocks],
  )
  // Leaving the page must not lose the last press.
  useEffect(() => {
    const waiting = unsaved.current
    return () => [...waiting.keys()].forEach(save)
  }, [save])

  const changeBlock = (id: string, change: BlockChange) => {
    const block = blocks.find(b => b.id === id)
    if (!block) return
    if (!saved.current.has(id)) saved.current.set(id, block)
    setBlocks(current =>
      current.map(b => (b.id === id ? { ...b, ...change } : b)),
    )
    const waiting = unsaved.current.get(id)
    if (waiting) window.clearTimeout(waiting.timer)
    unsaved.current.set(id, {
      change: { ...waiting?.change, ...change },
      timer: window.setTimeout(() => save(id), SAVE_AFTER_MS),
    })
  }

  const removeBlock = (id: string) => {
    const block = blocks.find(b => b.id === id)
    if (!block) return
    const waiting = unsaved.current.get(id)
    if (waiting) window.clearTimeout(waiting.timer)
    unsaved.current.delete(id)
    saved.current.delete(id)
    setBlocks(current => current.filter(b => b.id !== id))
    void send(
      createClient().from('time_blocks').delete().eq('id', id),
      "Couldn't remove that block.",
      () => setBlocks(current => [...current, block]),
    )
  }

  return {
    blocks,
    error,
    clearError,
    addBlock,
    changeBlock,
    removeBlock,
  }
}
