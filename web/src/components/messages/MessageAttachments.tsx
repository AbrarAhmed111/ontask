'use client'

import { useEffect, useState } from 'react'
import {
  Download,
  File as FileIcon,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Loader2,
  Mic,
  Presentation,
  X,
} from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { chatFileUrl, downloadChatFile } from '@/lib/messages/fileUrls'
import {
  ChatFile,
  LocalFile,
  durationLabel,
  fileShape,
} from '@/lib/messages/files'
import { formatFileSize, getPreviewKind } from '@/lib/resources'
import { showErrorToast } from '@/lib/toast'

export function useChatFileUrl(path: string | null): string | null | undefined {
  const [state, setState] = useState<{
    path: string
    url: string | null
  } | null>(null)
  useEffect(() => {
    if (!path) return
    let cancelled = false
    void chatFileUrl(path).then(url => {
      if (!cancelled) setState({ path, url })
    })
    return () => {
      cancelled = true
    }
  }, [path])
  // Undefined: not known yet. Null: it can't be opened.
  return state && state.path === path ? state.url : undefined
}

function iconFor(name: string, type: string) {
  const kind = getPreviewKind(name, type)
  if (/\.(zip|rar|7z|tar|gz)$/i.test(name)) return FileArchive
  if (kind === 'excel') return FileSpreadsheet
  if (kind === 'powerpoint') return Presentation
  if (kind === 'word' || kind === 'pdf') return FileText
  return FileIcon
}

const save = (file: ChatFile) =>
  void downloadChatFile(file.path, file.name).then(done => {
    if (!done) showErrorToast('Couldn’t download the file.')
  })

const DownloadButton = ({ file }: { file: ChatFile }) => (
  <button
    type="button"
    aria-label={`Download ${file.name}`}
    title="Download"
    onClick={() => save(file)}
    className="shrink-0 rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
  >
    <Download size={14} />
  </button>
)

export function FileCard({
  file,
  onOpen,
}: {
  file: ChatFile
  onOpen?: () => void
}) {
  const Icon = iconFor(file.name, file.type)
  const label = (
    <>
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]">
        <Icon size={16} />
      </span>
      <span className="min-w-0 flex-1 text-left">
        <span className="block truncate text-xs font-semibold text-ink">
          {file.name}
        </span>
        <span className="block text-[10px] text-muted">
          {[
            file.name.includes('.') &&
              file.name.split('.').at(-1)!.toUpperCase(),
            formatFileSize(file.size),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
    </>
  )
  return (
    <div className="flex w-full max-w-xs items-center gap-1 rounded-xl border border-line bg-surface p-1.5">
      {onOpen ? (
        <button
          type="button"
          onClick={onOpen}
          className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg transition hover:opacity-80"
        >
          {label}
        </button>
      ) : (
        <div className="flex min-w-0 flex-1 items-center gap-2.5">{label}</div>
      )}
      <DownloadButton file={file} />
    </div>
  )
}

function Picture({ file, onOpen }: { file: ChatFile; onOpen: () => void }) {
  const url = useChatFileUrl(file.path)
  const [broken, setBroken] = useState(false)
  if (url === null || broken) return <FileCard file={file} />
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${file.name}`}
      className="block h-40 max-w-full overflow-hidden rounded-xl border border-line bg-slate-50"
    >
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={file.name}
          onError={() => setBroken(true)}
          className="h-full w-auto min-w-[6rem] max-w-full object-cover"
        />
      ) : (
        <span className="block h-full w-52 animate-pulse bg-slate-100" />
      )}
    </button>
  )
}

function Media({ file }: { file: ChatFile }) {
  const url = useChatFileUrl(file.path)
  if (url === null) return <FileCard file={file} />
  if (fileShape(file) === 'video')
    return (
      <video
        src={url}
        controls
        preload="metadata"
        aria-label={file.name}
        className="max-h-60 w-full max-w-sm rounded-xl border border-line bg-black"
      />
    )
  return (
    <div className="flex w-full max-w-xs items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2">
      <Mic size={14} className="shrink-0 text-[var(--ws-accent,#375b4b)]" />
      <audio
        src={url}
        controls
        preload="metadata"
        aria-label={file.duration === null ? file.name : 'Voice message'}
        className="h-8 min-w-0 flex-1"
      />
      {file.duration !== null && (
        <span className="shrink-0 text-[10px] tabular-nums text-muted">
          {durationLabel(file.duration)}
        </span>
      )}
    </div>
  )
}

// A picture or a PDF, large.
export function FilePreview({
  file,
  onClose,
}: {
  file: ChatFile
  onClose: () => void
}) {
  const url = useChatFileUrl(file.path)
  return (
    <Modal title={file.name} size="lg" fill onClose={onClose}>
      <div className="mb-6 flex min-h-0 flex-1 flex-col gap-3">
        <div className="grid min-h-[12rem] flex-1 place-items-center overflow-auto rounded-xl bg-slate-50">
          {url === undefined ? (
            <Loader2 size={18} className="animate-spin text-muted" />
          ) : url === null ? (
            <p className="text-xs text-muted">Couldn’t open the file.</p>
          ) : fileShape(file) === 'pdf' ? (
            <iframe
              src={url}
              title={file.name}
              className="h-[65dvh] w-full rounded-xl"
            />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={url}
              alt={file.name}
              className="max-h-[65dvh] max-w-full object-contain"
            />
          )}
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted">
          {formatFileSize(file.size)}
          <button
            type="button"
            onClick={() => save(file)}
            className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
          >
            <Download size={13} /> Download
          </button>
        </div>
      </div>
    </Modal>
  )
}

export function MessageAttachments({ files }: { files: ChatFile[] }) {
  const [open, setOpen] = useState<ChatFile | null>(null)
  if (files.length === 0) return null
  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {files.map(file => {
        const shape = fileShape(file)
        if (shape === 'image')
          return (
            <Picture key={file.path} file={file} onOpen={() => setOpen(file)} />
          )
        if (shape === 'video' || shape === 'audio')
          return <Media key={file.path} file={file} />
        return (
          <FileCard
            key={file.path}
            file={file}
            onOpen={shape === 'pdf' ? () => setOpen(file) : undefined}
          />
        )
      })}
      {open && <FilePreview file={open} onClose={() => setOpen(null)} />}
    </div>
  )
}

// Chosen and not sent, or on its way.
export function LocalFiles({
  files,
  isSending = false,
  onRemove,
}: {
  files: LocalFile[]
  isSending?: boolean
  onRemove?: (id: string) => void
}) {
  if (files.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-2">
      {files.map(({ id, file, progress, done, duration }) => {
        const Icon = duration !== null ? Mic : iconFor(file.name, file.type)
        const percent = Math.round(progress * 100)
        return (
          <li
            key={id}
            className="relative flex max-w-[15rem] items-center gap-2 overflow-hidden rounded-lg border border-line bg-surface py-1.5 pl-2 pr-1.5"
          >
            <Icon size={14} className="shrink-0 text-muted" />
            <span className="min-w-0">
              <span className="block truncate text-[11px] font-semibold text-ink">
                {duration !== null
                  ? `Voice message ${durationLabel(duration)}`
                  : file.name}
              </span>
              <span className="block text-[10px] tabular-nums text-muted">
                {isSending && !done ? `${percent}%` : formatFileSize(file.size)}
              </span>
            </span>
            {onRemove && (
              <button
                type="button"
                aria-label={`Remove ${file.name}`}
                onClick={() => onRemove(id)}
                className="shrink-0 rounded p-1 text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <X size={12} />
              </button>
            )}
            {isSending && !done && (
              <span
                role="progressbar"
                aria-label={`Uploading ${file.name}`}
                aria-valuenow={percent}
                aria-valuemin={0}
                aria-valuemax={100}
                className="absolute inset-x-0 bottom-0 h-0.5 bg-slate-100"
              >
                <span
                  className="block h-full bg-[var(--ws-accent,#375b4b)] transition-[width]"
                  style={{ width: `${percent}%` }}
                />
              </span>
            )}
          </li>
        )
      })}
    </ul>
  )
}
