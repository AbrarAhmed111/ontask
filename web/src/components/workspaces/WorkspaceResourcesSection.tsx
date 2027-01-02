import { ArrowRight, CirclePlus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { KIND_STYLES } from '@/components/resources/resourceKinds'
import { getPreviewKind } from '@/lib/resources'
import { tourAnchor } from '@/lib/tourAnchors'
import { WorkspaceResource } from '@/types/workspace'

const PREVIEW_COUNT = 3

function TypeChip({ resource }: { resource: WorkspaceResource }) {
  // Same icon per file type as the cards in the Resources modal.
  const Icon =
    KIND_STYLES[getPreviewKind(resource.fileName, resource.fileType)].icon
  return (
    <span
      title={resource.fileName}
      className="grid h-8 w-8 shrink-0 place-items-center rounded-full border-2 border-paper bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]"
    >
      <Icon size={14} />
    </span>
  )
}

export function WorkspaceResourcesSection({
  ready,
  error,
  isPersonal,
  resources,
  onOpen,
  onAddResource,
}: {
  ready: boolean
  error?: string | null
  // Only changes the empty-state wording: files "you need" vs "the team needs".
  isPersonal: boolean
  resources: WorkspaceResource[]
  onOpen: () => void
  onAddResource: () => void
}) {
  const preview = resources.slice(0, PREVIEW_COUNT)
  const isEmpty = ready && resources.length === 0

  return (
    <div
      // The anchor a Slack resource notification links to (#workspace-resources)
      // — resources have no page of their own, so the list is the destination.
      id="workspace-resources"
      {...tourAnchor('resources')}
    >
      {ready && error && <ErrorBanner className="mb-3">{error}</ErrorBanner>}
      <div className="flex min-h-9 flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-base font-bold tracking-tight text-ink">
          Resources
        </h2>
        {!ready ? (
          <Skeleton className="h-8 w-40 rounded-lg" />
        ) : isEmpty ? (
          <>
            <p className="min-w-0 flex-1 text-xs text-muted">
              {isPersonal
                ? 'Keep documents, images and other files you need here.'
                : 'Keep documents, images and other files the team needs here.'}
            </p>
            <Button variant="secondary" onClick={onAddResource}>
              <CirclePlus size={14} /> Add a file
            </Button>
          </>
        ) : (
          <button
            type="button"
            onClick={onOpen}
            className="flex min-h-9 items-center gap-3 rounded-lg px-2 text-xs font-semibold text-ink transition hover:bg-slate-100 max-sm:min-h-11"
          >
            <span className="flex -space-x-2">
              {preview.map(resource => (
                <TypeChip key={resource.id} resource={resource} />
              ))}
            </span>
            {resources.length} {resources.length === 1 ? 'file' : 'files'}
            <ArrowRight size={13} className="text-muted" aria-hidden />
          </button>
        )}
      </div>
    </div>
  )
}
