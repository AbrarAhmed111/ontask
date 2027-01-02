'use client'

import { useRef } from 'react'
import { Loader2, Paperclip, X } from 'lucide-react'
import { useTaskFiles } from '@/hooks/useTaskFiles'
import { formatFileSize } from '@/lib/resources'
import { showErrorToast } from '@/lib/toast'

// Files attached to a task, and a button to add some.
export function TaskFiles({
  taskId,
  workspaceId,
  userId,
}: {
  taskId: string
  workspaceId: string
  userId: string | undefined
}) {
  const { files, uploading, problem, add, detach, linkTo } = useTaskFiles(
    taskId,
    workspaceId,
    userId,
  )
  const input = useRef<HTMLInputElement>(null)

  const open = async (file: Parameters<typeof linkTo>[0]) => {
    // Opened at once: after waiting for the address a browser blocks it.
    const tab = window.open('', '_blank')
    const url = await linkTo(file)
    if (!url) {
      tab?.close()
      showErrorToast("Couldn't open the file.")
    } else if (tab) {
      tab.opener = null
      tab.location.href = url
    } else window.location.assign(url)
  }

  return (
    <div className="flex flex-wrap items-center gap-1.5">
      {files?.map(file => (
        <span
          key={file.id}
          className="inline-flex max-w-full items-center rounded-lg border border-line bg-surface text-detail"
        >
          <button
            type="button"
            onClick={() => void open(file)}
            title={`${file.file_name}, ${formatFileSize(file.file_size)}`}
            className="min-h-8 min-w-0 max-w-48 truncate px-2.5 font-semibold text-ink hover:underline max-sm:min-h-11"
          >
            {file.file_name}
          </button>
          {file.uploaded_by === userId && (
            <button
              type="button"
              aria-label={`Take ${file.file_name} off this task`}
              onClick={() => void detach(file.id)}
              className="grid min-h-8 w-7 place-items-center text-muted hover:text-coral max-sm:min-h-11 max-sm:w-9"
            >
              <X size={12} />
            </button>
          )}
        </span>
      ))}
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={uploading > 0}
        className="inline-flex min-h-8 items-center gap-1.5 rounded-lg px-2 text-detail font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-11"
      >
        {uploading > 0 ? (
          <Loader2 size={13} className="animate-spin" />
        ) : (
          <Paperclip size={13} />
        )}
        {uploading > 0 ? 'Uploading…' : 'Attach a file'}
      </button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        aria-label="Attach a file"
        onChange={event => {
          const chosen = [...(event.target.files ?? [])]
          event.target.value = ''
          if (chosen.length) void add(chosen)
        }}
      />
      {problem && (
        <p role="alert" className="w-full text-detail text-coral">
          {problem}
        </p>
      )}
    </div>
  )
}
