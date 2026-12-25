'use client'

import { useState } from 'react'
import { GitBranch, Loader2, Plus, X } from 'lucide-react'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { createClient } from '@/lib/supabase/client'
import type { Goal, GithubRepository } from '@/types/workspace'

const LINK_CLASS =
  'inline-flex items-center gap-1.5 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] hover:underline disabled:opacity-50'

// A goal's repository, in the goal's detail: connect one (every Development
// Task created in the goal is tracked in it), change it, or disconnect it.
// Shown only while Development is on. The server checks membership and that
// the repository is one the workspace tracks.
export function GoalRepositoryControl({
  goal,
  repositories,
  connectUrl,
  canEdit = true,
}: {
  goal: Goal
  // The workspace's tracked, connected repositories.
  repositories: GithubRepository[]
  // Where to connect GitHub when nothing is tracked yet. Null for somebody who
  // may not do that.
  connectUrl: string | null
  // Changing a Goal's repository is changing the Goal.
  canEdit?: boolean
}) {
  const [selectedId, setSelectedId] = useState('')
  const [editing, setEditing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Not loaded yet.
  if (goal.repository === undefined) return null
  const current = goal.repository
  if (!canEdit && !current) return null

  const run = async (
    call: 'set_goal_repository' | 'clear_goal_repository',
    args: Record<string, unknown>,
  ) => {
    setBusy(true)
    setError(null)
    const { error: rpcError } = await createClient().rpc(call, args)
    setBusy(false)
    if (rpcError) {
      const message =
        rpcError.message?.trim() || "Couldn't update the goal's repository."
      setError(message.charAt(0).toUpperCase() + message.slice(1))
      return false
    }
    return true
  }

  const save = async () => {
    if (!selectedId) return
    if (
      await run('set_goal_repository', {
        p_goal_id: goal.id,
        p_repository_id: Number(selectedId),
      })
    ) {
      setEditing(false)
      setSelectedId('')
    }
  }

  const disconnect = async () => {
    if (await run('clear_goal_repository', { p_goal_id: goal.id })) {
      setEditing(false)
    }
  }

  const pickable = repositories.filter(
    repo => repo.id !== current?.repositoryId,
  )
  const picker = (
    <div className="flex flex-wrap items-center gap-2">
      {repositories.length === 0 && !connectUrl ? (
        <p className="text-[11px] text-muted">
          The Owner or an Admin can connect GitHub in Settings.
        </p>
      ) : repositories.length === 0 ? (
        <a href={connectUrl ?? undefined} className={LINK_CLASS}>
          <Plus size={12} /> Connect GitHub to choose a repository
        </a>
      ) : (
        <>
          <SelectMenu
            label="Repository"
            value={selectedId}
            onChange={setSelectedId}
            options={[
              { value: '', label: 'Choose a repository' },
              ...pickable.map(repo => ({
                value: String(repo.id),
                label: repo.fullName,
                icon: (
                  <GitBranch
                    size={13}
                    className="text-[var(--ws-accent,#375b4b)]"
                  />
                ),
              })),
            ]}
            className="min-w-0 flex-1"
          />
          <button
            type="button"
            onClick={() => void save()}
            disabled={busy || !selectedId}
            className={LINK_CLASS}
          >
            {busy && <Loader2 size={12} className="animate-spin" />}
            {current ? 'Use this repository' : 'Connect'}
          </button>
        </>
      )}
      {current && (
        <button
          type="button"
          onClick={() => setEditing(false)}
          className="text-[11px] font-semibold text-muted hover:text-ink"
        >
          Cancel
        </button>
      )}
    </div>
  )

  return (
    <section className="space-y-2">
      <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted">
        Repository
      </p>
      {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}
      {current && !editing ? (
        <div className="flex flex-wrap items-center gap-3 text-xs">
          <span className="flex min-w-0 items-center gap-1.5 font-bold text-ink">
            <GitBranch size={13} className="shrink-0" />
            {current.url ? (
              <a
                href={current.url}
                target="_blank"
                rel="noreferrer"
                className="hover:underline"
              >
                {current.fullName}
              </a>
            ) : (
              current.fullName
            )}
          </span>
          <span className="text-muted">
            Development Tasks in this goal are tracked here.
          </span>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setEditing(true)}
                className={LINK_CLASS}
                disabled={busy}
              >
                Change
              </button>
              <button
                type="button"
                onClick={() => void disconnect()}
                disabled={busy}
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted hover:text-red-600 disabled:opacity-50"
              >
                <X size={12} /> Disconnect
              </button>
            </>
          )}
        </div>
      ) : current ? (
        picker
      ) : (
        <>
          <p className="text-xs leading-5 text-muted">
            Connect the repository this goal’s work lives in. Every Development
            Task created here is tracked in it automatically, so nobody has to
            connect a repository per task.
          </p>
          {picker}
        </>
      )}
    </section>
  )
}
