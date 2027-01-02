'use client'

import { useEffect, useState } from 'react'
import { RotateCcw, Trash2 } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { Skeleton } from '@/components/ui/Skeleton'
import { keep, recall } from '@/lib/cache/cacheStore'
import { createClient } from '@/lib/supabase/client'
import { timeAgo } from '@/lib/time'
import { restoreFromTrash } from '@/lib/trash'

const SHOWN = 50
const KINDS = {
  goal: 'Goal',
  project: 'Project',
  task: 'Task',
  idea: 'Idea',
}
type Deleted = {
  id: string
  item_id: string
  kind: keyof typeof KINDS
  title: string
  task_count: number
  batch: number
  deleted_at: string
}

// What was deleted in the last 30 days: one's own, and everybody's for the
// Owner and Admins (the database decides).
export function TrashCard({ workspaceId }: { workspaceId: string }) {
  const name = `trash|${workspaceId}`
  const [items, setItems] = useState<Deleted[] | null>(
    () => recall<Deleted[]>(name) ?? null,
  )
  useEffect(() => {
    if (items) keep(name, items, workspaceId)
  }, [name, items, workspaceId])
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void createClient()
      .from('trash')
      .select('id, item_id, kind, title, task_count, batch, deleted_at')
      .eq('workspace_id', workspaceId)
      .order('deleted_at', { ascending: false })
      .limit(SHOWN)
      .then(({ data, error }) => {
        if (cancelled) return
        if (error) setFailed(true)
        else setItems(data as Deleted[])
      })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  const restore = async (item: Deleted) => {
    setBusy(item.id)
    const done = await restoreFromTrash(item.item_id)
    setBusy(null)
    // What was deleted together comes back together.
    if (done)
      setItems(
        current => current?.filter(other => other.batch !== item.batch) ?? null,
      )
  }

  return (
    <SettingsCard icon={Trash2} title="Recently deleted">
      {failed ? (
        <p className="px-5 py-4 text-xs text-muted">
          Couldn&apos;t load what was deleted.
        </p>
      ) : !items ? (
        <Skeleton className="m-5 h-10 rounded-xl" />
      ) : items.length === 0 ? (
        <p className="px-5 py-4 text-xs text-muted">
          Nothing here. Deleted Goals, projects, tasks and ideas are kept for 30
          days.
        </p>
      ) : (
        <ul className="max-h-96 divide-y divide-line/70 overflow-y-auto">
          {items.map(item => (
            <li
              key={item.id}
              className="flex items-center justify-between gap-3 px-5 py-3"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-semibold text-ink">
                  {item.title}
                </p>
                <p className="text-detail text-muted">
                  {KINDS[item.kind]}
                  {item.task_count > 0 &&
                    ` with ${item.task_count} task${item.task_count === 1 ? '' : 's'}`}
                  , deleted {timeAgo(item.deleted_at)}
                </p>
              </div>
              <Button
                variant="secondary"
                disabled={busy !== null}
                onClick={() => void restore(item)}
              >
                <RotateCcw size={13} /> Restore
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  )
}
