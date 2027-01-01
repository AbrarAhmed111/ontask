'use client'

import { useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { CirclePlus, Lightbulb } from 'lucide-react'
import { IdeaCard } from '@/components/ideas/IdeaCard'
import { IdeaDetailsModal } from '@/components/ideas/IdeaDetailsModal'
import { IdeaFormModal } from '@/components/ideas/IdeaFormModal'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useUrlChoice } from '@/hooks/useUrlChoice'
import { useWorkspaceIdeas } from '@/hooks/useWorkspaceIdeas'
import { showDeletedToast } from '@/lib/trash'
import type { Idea } from '@/types/workspace'

type Shown = 'active' | 'archived'
type Dialog = { kind: 'open' | 'edit' | 'delete'; id: string } | { kind: 'new' }

// `?idea=<id>` (Ctrl+K links here) shows that idea. Reads the URL, so it needs a
// Suspense boundary above it.
export function IdeasClient() {
  const { workspace, members, user, can } = useWorkspaceDetail()
  const {
    ideas,
    ready,
    error,
    createIdea,
    updateIdea,
    archiveIdea,
    unarchiveIdea,
    deleteIdea,
  } = useWorkspaceIdeas(workspace?.id ?? '', user)

  const [shown, setShown] = useUrlChoice<Shown>('show', ['active', 'archived'])
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const close = () => setDialog(null)

  const router = useRouter()
  const pathname = usePathname()
  const askedId = useSearchParams().get('idea')
  const [linkedId, setLinkedId] = useState<string | null>(null)
  useEffect(() => {
    if (!askedId || !ready) return
    setLinkedId(askedId)
    router.replace(pathname, { scroll: false })
  }, [askedId, ready, router, pathname])
  useEffect(() => {
    if (!linkedId) return
    document
      .getElementById(`idea-${linkedId}`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
    const timer = setTimeout(() => setLinkedId(null), 3000)
    return () => clearTimeout(timer)
  }, [linkedId])

  const active = ideas.filter(idea => idea.status !== 'archived')
  const archived = ideas.filter(idea => idea.status === 'archived')
  const visible = shown === 'active' ? active : archived
  const label = (text: string, list: Idea[]) =>
    ready ? `${text} ${list.length}` : text

  // Looked up on every render, so an open idea follows changes by others.
  const chosen =
    dialog && dialog.kind !== 'new'
      ? ideas.find(idea => idea.id === dialog.id)
      : undefined

  const actionsOf = (idea: Idea) => ({
    onEdit: () => setDialog({ kind: 'edit', id: idea.id }),
    onArchive: () => {
      close()
      void archiveIdea(idea.id)
    },
    onUnarchive: () => {
      close()
      void unarchiveIdea(idea.id)
    },
    onDelete:
      can('delete_others_work') || idea.createdBy === user.id
        ? () => setDialog({ kind: 'delete', id: idea.id })
        : undefined,
  })

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="phone-title text-xl font-extrabold tracking-tight text-ink">
            Ideas
          </h1>
          <p className="mt-1 text-xs text-muted">
            Things worth remembering before they become tasks or goals.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            label="Which ideas"
            options={[
              { id: 'active', label: label('Active', active) },
              { id: 'archived', label: label('Archived', archived) },
            ]}
            value={shown}
            onChange={setShown}
          />
          <Button onClick={() => setDialog({ kind: 'new' })}>
            <CirclePlus size={15} /> New idea
          </Button>
        </div>
      </div>

      {error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}

      {!ready ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map(i => (
            <Skeleton key={i} className="h-44 rounded-2xl" />
          ))}
        </div>
      ) : visible.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(idea => (
            <IdeaCard
              key={idea.id}
              idea={idea}
              highlighted={idea.id === linkedId}
              members={members}
              onOpen={() => setDialog({ kind: 'open', id: idea.id })}
              {...actionsOf(idea)}
            />
          ))}
        </div>
      ) : (
        !error && (
          <EmptyState
            icon={Lightbulb}
            size="lg"
            title={shown === 'active' ? 'No ideas yet' : 'No archived ideas'}
            action={
              shown === 'active' ? (
                <Button onClick={() => setDialog({ kind: 'new' })}>
                  <CirclePlus size={14} /> New idea
                </Button>
              ) : undefined
            }
          >
            {shown === 'active'
              ? 'Keep an improvement, a question or an opportunity here until it is time to work on it.'
              : 'An idea you archive is kept here.'}
          </EmptyState>
        )
      )}

      {dialog?.kind === 'open' && chosen && (
        <IdeaDetailsModal
          idea={chosen}
          members={members}
          onClose={close}
          {...actionsOf(chosen)}
        />
      )}

      {dialog?.kind === 'delete' && chosen && (
        <ConfirmModal
          title="Delete this idea?"
          message={`"${chosen.title}" will be deleted for everyone in the workspace. Tasks and Goals that reference it stay, without the link.${chosen.archivedAt ? '' : ' To keep it out of the way instead, archive it.'}`}
          confirmLabel="Delete idea"
          onConfirm={async () => {
            if (await deleteIdea(chosen.id))
              showDeletedToast('Idea deleted.', chosen.id)
            close()
          }}
          onClose={close}
        />
      )}

      {dialog?.kind === 'new' && (
        <IdeaFormModal
          members={members}
          onSubmit={createIdea}
          onClose={close}
        />
      )}
      {dialog?.kind === 'edit' && chosen && (
        <IdeaFormModal
          key={chosen.id}
          initial={chosen}
          members={members}
          onSubmit={input => updateIdea(chosen.id, input)}
          onClose={close}
        />
      )}
    </div>
  )
}
