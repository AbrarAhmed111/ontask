'use client'

import { useEffect, useState } from 'react'
import { Link2, Plus, X } from 'lucide-react'
import { useTaskLinks } from '@/hooks/useTaskLinks'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast } from '@/lib/toast'
import { Modal } from '@/components/ui/Modal'
import type { WorkspaceTask } from '@/types/workspace'

const TYPING_PAUSE_MS = 200
const SHOWN = 8
const isOver = (status: string) =>
  status === 'completed' || status === 'skipped'

type Candidate = {
  id: string
  title: string
  goal_id: string | null
  goals: { name: string } | null
}

// The open tasks of the workspace whose name holds `query`, in any Goal or in
// none; with nothing typed, the ones changed last.
function useCandidates(workspaceId: string, query: string) {
  const [found, setFound] = useState<Candidate[] | null>(null)
  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(
      async () => {
        const wanted = query.trim().replace(/[\\%_]/g, '\\$&')
        let request = createClient()
          .from('workspace_tasks')
          .select('id, title, goal_id, goals(name)')
          .eq('workspace_id', workspaceId)
          .not('status', 'in', '(completed,skipped)')
        if (wanted) request = request.ilike('title', `%${wanted}%`)
        const { data } = await request
          .order('updated_at', { ascending: false })
          .limit(SHOWN * 4)
        if (!cancelled) setFound((data ?? []) as unknown as Candidate[])
      },
      query.trim() ? TYPING_PAUSE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [workspaceId, query])
  return found
}

// What has to be finished before this task can start: any open task of the
// workspace. The database refuses a link that would make tasks wait for each
// other (add_task_dependency).
export function DependencyPicker({
  task,
  userId,
  onClose,
}: {
  task: WorkspaceTask
  userId: string | undefined
  onClose: () => void
}) {
  const [query, setQuery] = useState('')
  const { links, linkedTasks, addLink, removeLink } = useTaskLinks(
    task.workspaceId,
    userId,
    showErrorToast,
  )
  const waitsFor = links.filter(link => link.blockedTaskId === task.id)
  const holdsUp = links
    .filter(link => link.blockingTaskId === task.id)
    .flatMap(link => linkedTasks.get(link.blockedTaskId)?.name ?? [])
  const taken = new Set([task.id, ...waitsFor.map(link => link.blockingTaskId)])
  const found = useCandidates(task.workspaceId, query)
  const candidates = found?.filter(one => !taken.has(one.id)).slice(0, SHOWN)

  return (
    <Modal
      eyebrow="Dependencies"
      title={`What has to finish before "${task.name}"?`}
      onClose={onClose}
    >
      <div className="space-y-4">
        {waitsFor.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-xs text-muted">
            Nothing yet. This task can start at any time.
          </p>
        ) : (
          <ul className="space-y-2">
            {waitsFor.map(link => {
              const other = linkedTasks.get(link.blockingTaskId)
              const done = !!other && isOver(other.status)
              return (
                <li
                  key={link.id}
                  className="flex items-center justify-between gap-3 rounded-lg border border-line bg-surface/60 px-3 py-2"
                >
                  <span className="flex min-w-0 items-center gap-2 text-xs font-semibold text-ink">
                    <Link2
                      size={13}
                      className={`shrink-0 ${done ? 'text-sage' : 'text-coral'}`}
                    />
                    <span className="truncate">{other?.name ?? 'A task'}</span>
                    {done && (
                      <span className="shrink-0 text-[11px] font-normal text-muted">
                        (done)
                      </span>
                    )}
                  </span>
                  <button
                    type="button"
                    aria-label={`Stop waiting for ${other?.name ?? 'this task'}`}
                    onClick={() => void removeLink(link.id)}
                    className="shrink-0 rounded-lg p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral"
                  >
                    <X size={14} />
                  </button>
                </li>
              )
            })}
          </ul>
        )}

        {holdsUp.length > 0 && (
          <p className="text-xs leading-5 text-muted">
            Waiting for this task: {holdsUp.join(', ')}
          </p>
        )}

        <div className="border-t border-line pt-4">
          <input
            type="search"
            aria-label="Find a task that must finish first"
            placeholder="Find a task that must finish first"
            value={query}
            onChange={event => setQuery(event.target.value)}
            className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
          {candidates?.length === 0 && (
            <p className="px-1 pt-3 text-xs text-muted">No open task found.</p>
          )}
          <ul className="mt-2">
            {candidates?.map(one => (
              <li key={one.id}>
                <button
                  type="button"
                  onClick={() => void addLink(one.id, task.id)}
                  className="flex w-full items-center gap-2 rounded-lg px-2 py-2 text-left text-xs font-semibold text-ink transition hover:bg-slate-100"
                >
                  <Plus size={13} className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{one.title}</span>
                  {one.goals && (
                    <span className="max-w-[40%] shrink-0 truncate text-[11px] font-normal text-muted">
                      {one.goals.name}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Modal>
  )
}
