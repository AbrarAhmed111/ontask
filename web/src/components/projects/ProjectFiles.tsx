'use client'

import { useRef, useState } from 'react'
import {
  Download,
  ExternalLink,
  FileText,
  FolderOpen,
  Loader2,
  Plus,
  Trash2,
} from 'lucide-react'
import { DriveButton } from '@/components/resources/DriveButton'
import { openFile } from '@/components/resources/openFile'
import { UploadQueue } from '@/components/resources/UploadQueue'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import type { useWorkspaceResources } from '@/hooks/useWorkspaceResources'
import {
  SignedUrlGetter,
  formatFileSize,
  resourceTypeLabel,
} from '@/lib/resources'
import { timeAgo } from '@/lib/time'
import { showErrorToast } from '@/lib/toast'
import type { WorkspaceResource } from '@/types/workspace'

export type ListedFile = Pick<
  WorkspaceResource,
  | 'id'
  | 'fileName'
  | 'fileType'
  | 'fileSize'
  | 'storagePath'
  | 'externalUrl'
  | 'createdAt'
>

// The files of a project as a list, for the team and for a client.
export function FileList({
  files,
  getSignedUrl,
  onDelete,
  mayDelete,
}: {
  files: ListedFile[]
  getSignedUrl: SignedUrlGetter
  onDelete?: (file: ListedFile) => void
  mayDelete?: (file: ListedFile) => boolean
}) {
  const [busy, setBusy] = useState<string | null>(null)
  const open = async (file: ListedFile, download: boolean) => {
    if (busy) return
    setBusy(file.id)
    await openFile(file, getSignedUrl, download ? 'download' : 'preview')
    setBusy(null)
  }
  return (
    <ul className="divide-y divide-line/70 px-5">
      {files.map(file => (
        <li key={file.id} className="flex items-center gap-3 py-3">
          <FileText size={16} aria-hidden className="shrink-0 text-muted" />
          <button
            type="button"
            onClick={() => void open(file, false)}
            className="min-w-0 flex-1 text-left"
          >
            <span className="block truncate text-xs font-semibold text-ink hover:underline">
              {file.fileName}
            </span>
            <span className="block truncate text-detail text-muted">
              {resourceTypeLabel(file.fileName, file.fileType)} ·{' '}
              {file.externalUrl
                ? 'Google Drive'
                : formatFileSize(file.fileSize)}{' '}
              · {timeAgo(file.createdAt)}
            </span>
          </button>
          {file.externalUrl ? (
            <ExternalLink size={13} aria-hidden className="mx-2 text-muted" />
          ) : (
            <button
              type="button"
              aria-label={`Download ${file.fileName}`}
              title="Download"
              onClick={() => void open(file, true)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
            >
              {busy === file.id ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Download size={13} />
              )}
            </button>
          )}
          {onDelete && mayDelete?.(file) && (
            <button
              type="button"
              aria-label={`Delete ${file.fileName}`}
              title="Delete"
              onClick={() => onDelete(file)}
              className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-coral/10 hover:text-coral"
            >
              <Trash2 size={13} />
            </button>
          )}
        </li>
      ))}
    </ul>
  )
}

export function ProjectFiles({
  projectId,
  store,
  userId,
  mayAdd,
  mayDeleteAny,
  seenByClients,
}: {
  projectId: string
  store: ReturnType<typeof useWorkspaceResources>
  userId: string
  mayAdd: boolean
  mayDeleteAny: boolean
  // Somebody outside the team sees these.
  seenByClients: boolean
}) {
  const input = useRef<HTMLInputElement>(null)
  const [deleting, setDeleting] = useState<ListedFile | null>(null)
  const files = store.resources.filter(file => file.projectId === projectId)
  const uploading = store.uploads.some(item => item.status === 'uploading')

  return (
    <SettingsCard
      icon={FolderOpen}
      title="Files"
      action={
        mayAdd ? (
          <div className="flex gap-2">
            <DriveButton
              className="px-3 py-1.5"
              onPicked={files => store.addFromDrive(files, projectId)}
            />
            <Button
              variant="secondary"
              className="px-3 py-1.5"
              disabled={uploading}
              onClick={() => input.current?.click()}
            >
              {uploading ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Plus size={13} />
              )}{' '}
              Add
            </Button>
          </div>
        ) : undefined
      }
    >
      <input
        ref={input}
        type="file"
        multiple
        aria-label="Add files to this project"
        className="hidden"
        onChange={event => {
          // Copied first: clearing the field empties the live list.
          const chosen = Array.from(event.target.files ?? [])
          event.target.value = ''
          if (chosen.length > 0) void store.uploadMany(chosen, null, projectId)
        }}
      />
      {store.uploads.length > 0 && (
        <div className="px-5 pt-4">
          <UploadQueue items={store.uploads} onDismiss={store.dismissUploads} />
        </div>
      )}
      {files.length === 0 ? (
        <p className="px-5 py-6 text-center text-detail leading-5 text-muted">
          No files yet.
        </p>
      ) : (
        <FileList
          files={files}
          getSignedUrl={store.getSignedUrl}
          mayDelete={file =>
            mayDeleteAny ||
            files.find(item => item.id === file.id)?.uploadedBy === userId
          }
          onDelete={setDeleting}
        />
      )}
      {seenByClients && (
        <p className="border-t border-line/70 px-5 py-3 text-detail leading-4 text-muted">
          Clients who may see files see these.
        </p>
      )}
      {deleting && (
        <ConfirmModal
          title="Delete this file?"
          message={
            deleting.externalUrl
              ? `"${deleting.fileName}" is taken off this list. The file stays in Google Drive.`
              : `"${deleting.fileName}" will be permanently deleted. This can't be undone.`
          }
          confirmLabel="Delete"
          onConfirm={() => {
            const { id } = deleting
            setDeleting(null)
            void store.remove(id).then(result => {
              if (!result.ok) showErrorToast(result.message)
            })
          }}
          onClose={() => setDeleting(null)}
        />
      )}
    </SettingsCard>
  )
}
