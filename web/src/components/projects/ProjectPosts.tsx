'use client'

import { FormEvent, useState } from 'react'
import { Loader2, Lock, MessageSquare, Sparkles, Trash2 } from 'lucide-react'
import { personName } from '@/components/planning/PeopleOnTask'
import { PersonButton } from '@/components/profile/ProfileContext'
import { HealthBadge } from '@/components/projects/ProjectBadges'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { Skeleton } from '@/components/ui/Skeleton'
import type { useProjectPosts } from '@/hooks/useProjectDetail'
import { HEALTH_LABELS } from '@/lib/projects/projects'
import { timeAgo } from '@/lib/time'
import { showErrorToast } from '@/lib/toast'
import type {
  ProjectHealth,
  ProjectPost,
  WorkspaceMember,
} from '@/types/workspace'

const KINDS = [
  { id: 'comment', label: 'Comment' },
  { id: 'update', label: 'Update' },
] as const

const HEALTH_OPTIONS = [
  { value: 'none' as const, label: 'No health' },
  ...(Object.keys(HEALTH_LABELS) as ProjectHealth[]).map(value => ({
    value,
    label: HEALTH_LABELS[value],
  })),
]

// The updates and comments of a project with the box to add one. The team and
// its clients see the same stream; what is only for the team never reaches a
// client.
export function ProjectPosts({
  feed,
  userId,
  members = [],
  mayComment,
  mayUpdate = false,
  mayHide = false,
  mayDeleteAny = false,
  draftFor,
  health = null,
}: {
  feed: ReturnType<typeof useProjectPosts>
  userId: string
  // For their pictures and, on the team, a name nobody set. A client has none of these.
  members?: WorkspaceMember[]
  mayComment: boolean
  mayUpdate?: boolean
  // Post something only the team sees.
  mayHide?: boolean
  mayDeleteAny?: boolean
  // The project the AI may draft an update of. Omit where there is no AI.
  draftFor?: string
  // What the project is now, for the next update to start from.
  health?: ProjectHealth | null
}) {
  const [kind, setKind] = useState<ProjectPost['kind']>('comment')
  const [body, setBody] = useState('')
  const [newHealth, setNewHealth] = useState<ProjectHealth | 'none' | null>(
    null,
  )
  const [internal, setInternal] = useState(false)
  const [sending, setSending] = useState(false)
  const [drafting, setDrafting] = useState(false)
  const [deleting, setDeleting] = useState<ProjectPost | null>(null)
  const isUpdate = mayUpdate && kind === 'update'
  const chosenHealth = newHealth ?? health ?? 'on_track'

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (sending || !body.trim()) return
    setSending(true)
    const result = await feed.post({
      kind: isUpdate ? 'update' : 'comment',
      body,
      health: chosenHealth === 'none' ? null : chosenHealth,
      internal: mayHide && internal,
    })
    setSending(false)
    if (!result.success) {
      showErrorToast(result.error)
      return
    }
    setBody('')
    setNewHealth(null)
    setInternal(false)
  }

  // Into the box, for the author to correct and post.
  const draft = async () => {
    setDrafting(true)
    try {
      const response = await fetch('/api/project-update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectId: draftFor }),
      })
      const answer = await response.json()
      if (response.ok)
        // What was typed in the meantime stays.
        setBody(typed =>
          typed.trim() ? `${typed.trimEnd()}\n\n${answer.text}` : answer.text,
        )
      else showErrorToast(answer.error)
    } catch {
      showErrorToast('Couldn’t draft the update. Try again.')
    }
    setDrafting(false)
  }

  return (
    <div>
      {mayComment && (
        <form
          onSubmit={event => void send(event)}
          className="mb-5 rounded-xl border border-line bg-surface/60 p-3"
        >
          {mayUpdate && (
            <div className="mb-3 flex flex-wrap items-center gap-2">
              <SegmentedControl
                label="What to post"
                options={KINDS}
                value={kind}
                onChange={setKind}
              />
              {isUpdate && (
                <SelectMenu
                  label="Health"
                  size="sm"
                  className="w-32"
                  value={chosenHealth}
                  options={HEALTH_OPTIONS}
                  onChange={setNewHealth}
                />
              )}
              {isUpdate && draftFor && (
                <Button
                  variant="ghost"
                  disabled={drafting}
                  onClick={() => void draft()}
                  className="ml-auto"
                >
                  {drafting ? (
                    <Loader2 size={14} className="animate-spin" />
                  ) : (
                    <Sparkles size={14} className="text-violet-600" />
                  )}
                  Draft it for me
                </Button>
              )}
            </div>
          )}
          <textarea
            aria-label={isUpdate ? 'Update' : 'Comment'}
            value={body}
            maxLength={4000}
            rows={!isUpdate ? 2 : body.length > 240 ? 8 : 4}
            onChange={event => setBody(event.target.value)}
            onKeyDown={event => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey))
                event.currentTarget.form?.requestSubmit()
            }}
            placeholder={
              isUpdate
                ? 'What got done, what is next, what is in the way?'
                : 'Write a comment…'
            }
            className="w-full resize-none rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            {mayHide ? (
              <label className="flex cursor-pointer items-center gap-2 text-[11px] font-semibold text-muted">
                <input
                  type="checkbox"
                  checked={internal}
                  onChange={event => setInternal(event.target.checked)}
                  className="h-3.5 w-3.5 accent-[var(--ws-accent,#375b4b)]"
                />
                Only the team
              </label>
            ) : (
              <span />
            )}
            <Button type="submit" disabled={sending || !body.trim()}>
              {sending && <Loader2 size={14} className="animate-spin" />}
              {isUpdate ? 'Post update' : 'Comment'}
            </Button>
          </div>
        </form>
      )}

      {feed.error && <ErrorBanner className="mb-4">{feed.error}</ErrorBanner>}
      {!feed.ready ? (
        <div className="space-y-3">
          <Skeleton className="h-16 rounded-xl" />
          <Skeleton className="h-16 rounded-xl" />
        </div>
      ) : feed.posts.length === 0 && !feed.error ? (
        <EmptyState icon={MessageSquare} title="No updates yet" size="sm">
          {mayUpdate
            ? 'Post an update to say how it is going. Everybody on the project is told.'
            : 'Updates from the team show up here.'}
        </EmptyState>
      ) : (
        <ul className="space-y-3">
          {feed.posts.map(item => {
            const author = members.find(m => m.userId === item.authorId)
            return (
              <li
                key={item.id}
                className={`rounded-xl border p-4 ${
                  item.kind === 'update'
                    ? 'border-line bg-surface'
                    : 'border-line/60 bg-surface/40'
                }`}
              >
                <div className="flex items-start gap-3">
                  <PersonButton
                    userId={author?.userId}
                    name={personName(author)}
                    className="shrink-0 rounded-full"
                  >
                    <Avatar
                      person={author ?? { fullName: item.authorName }}
                      className="h-7 w-7 text-[10px]"
                    />
                  </PersonButton>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <PersonButton
                        userId={author?.userId}
                        name={personName(author)}
                        className="text-xs font-bold text-ink"
                      >
                        {author ? personName(author) : item.authorName}
                      </PersonButton>
                      {item.byClient && (
                        <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-bold text-muted">
                          Client
                        </span>
                      )}
                      <time
                        dateTime={item.createdAt}
                        className="text-[11px] text-muted"
                      >
                        {timeAgo(item.createdAt)}
                      </time>
                      {item.kind === 'update' && (
                        <HealthBadge health={item.health} />
                      )}
                      {item.internal && (
                        <span className="inline-flex items-center gap-1 text-[10px] font-semibold text-muted">
                          <Lock size={10} aria-hidden /> Only the team
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 whitespace-pre-wrap break-words text-sm leading-6 text-ink">
                      {item.body}
                    </p>
                  </div>
                  {(mayDeleteAny || item.authorId === userId) && (
                    <button
                      type="button"
                      aria-label={`Delete this ${item.kind}`}
                      title="Delete"
                      onClick={() => setDeleting(item)}
                      className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-coral/10 hover:text-coral"
                    >
                      <Trash2 size={13} />
                    </button>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
      {feed.hasOlder && (
        <div className="mt-4 text-center">
          <Button variant="ghost" onClick={feed.showOlder}>
            Show older
          </Button>
        </div>
      )}

      {deleting && (
        <ConfirmModal
          title={`Delete this ${deleting.kind}?`}
          message="It disappears for everybody. This can't be undone."
          confirmLabel="Delete"
          onConfirm={() => {
            const { id } = deleting
            setDeleting(null)
            void feed.removePost(id).then(result => {
              if (!result.success) showErrorToast(result.error)
            })
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </div>
  )
}
