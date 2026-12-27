'use client'

import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Download,
  File as FileIcon,
  FileArchive,
  FileSpreadsheet,
  FileText,
  Loader2,
  Presentation,
  X,
} from 'lucide-react'
import { VoicePlayer } from '@/components/messages/VoicePlayer'
import { Modal } from '@/components/ui/Modal'
import { takeOver } from '@/lib/messages/audioPlayer'
import {
  chatFileUrl,
  downloadChatFile,
  renewedFileUrl,
} from '@/lib/messages/fileUrls'
import { ChatFile, LocalFile, fileShape } from '@/lib/messages/files'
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
  const [loaded, setLoaded] = useState(false)
  if (url === null || broken) return <FileCard file={file} />
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`Open ${file.name}`}
      className={`relative block h-40 max-w-full overflow-hidden rounded-xl border border-line bg-slate-50 transition motion-safe:hover:brightness-95 ${loaded ? '' : 'min-w-[13rem]'}`}
    >
      {!loaded && (
        <span className="absolute inset-0 animate-pulse bg-slate-200/70" />
      )}
      {url && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={url}
          alt={file.name}
          onLoad={() => setLoaded(true)}
          onError={() => setBroken(true)}
          className={`h-full w-auto min-w-[6rem] max-w-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      )}
    </button>
  )
}

function Video({ file, url: first }: { file: ChatFile; url?: string }) {
  const [renewed, setRenewed] = useState<string | null>(null)
  const [broken, setBroken] = useState(false)
  const mayRenew = useRef(true)
  // Where to go on with another address.
  const goOn = useRef<{ at: number; isOn: boolean } | null>(null)
  if (broken) return <FileCard file={file} />
  return (
    <video
      src={renewed ?? first}
      controls
      playsInline
      preload="metadata"
      aria-label={file.name}
      onPlay={event => {
        const video = event.currentTarget
        takeOver(video, () => video.pause())
      }}
      onPlaying={() => {
        mayRenew.current = true
      }}
      onLoadedMetadata={event => {
        const video = event.currentTarget
        if (!goOn.current) return
        video.currentTime = goOn.current.at
        if (goOn.current.isOn) void video.play().catch(() => {})
        goOn.current = null
      }}
      onError={event => {
        // Its address is valid for a short time only.
        if (!mayRenew.current) return setBroken(true)
        mayRenew.current = false
        const { currentTime, paused } = event.currentTarget
        goOn.current = { at: currentTime, isOn: !paused }
        void renewedFileUrl(file.path).then(url =>
          url ? setRenewed(url) : setBroken(true),
        )
      }}
      className="max-h-60 min-h-[8rem] w-full max-w-sm rounded-xl border border-line bg-black"
    />
  )
}

function Media({ file }: { file: ChatFile }) {
  const url = useChatFileUrl(file.path)
  if (url === null) return <FileCard file={file} />
  if (fileShape(file) === 'video') return <Video file={file} url={url} />
  const player = (
    <VoicePlayer
      url={url}
      label={file.duration === null ? file.name : 'Voice message'}
      duration={file.duration}
      renew={() => renewedFileUrl(file.path)}
    />
  )
  if (file.duration !== null) return player
  return (
    <div className="flex w-full max-w-sm items-center gap-1">
      {player}
      <DownloadButton file={file} />
    </div>
  )
}

const pageButton =
  'absolute top-1/2 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full border border-line bg-panel text-ink shadow-md transition hover:bg-slate-100 motion-safe:active:scale-90'

// A picture or a PDF, large; the others of the message are a step away.
export function FilePreview({
  files,
  first,
  onClose,
}: {
  files: ChatFile[]
  first: ChatFile
  onClose: () => void
}) {
  const [path, setPath] = useState(first.path)
  const at = Math.max(
    0,
    files.findIndex(other => other.path === path),
  )
  const file = files[at] ?? first
  const url = useChatFileUrl(file.path)
  // The address of the picture that was drawn, or could not be.
  const [drawn, setDrawn] = useState<string | null>(null)
  const [broken, setBroken] = useState<string | null>(null)
  const isMany = files.length > 1
  const go = (step: number) =>
    setPath(files[(at + step + files.length) % files.length].path)
  return (
    <Modal title={file.name} size="lg" fill onClose={onClose}>
      <div
        className="relative mb-6 flex min-h-0 flex-1 flex-col gap-3"
        onKeyDown={event => {
          if (!isMany) return
          if (event.key === 'ArrowLeft') go(-1)
          if (event.key === 'ArrowRight') go(1)
        }}
      >
        <div className="relative flex min-h-0 flex-1 flex-col">
          <div className="grid min-h-[12rem] flex-1 place-items-center overflow-auto rounded-xl bg-slate-50">
            {url === undefined ? (
              <Loader2 size={18} className="animate-spin text-muted" />
            ) : url === null || broken === url ? (
              <p className="text-xs text-muted">Couldn’t open the file.</p>
            ) : fileShape(file) === 'pdf' ? (
              <iframe
                src={url}
                title={file.name}
                className="h-[65dvh] w-full rounded-xl"
              />
            ) : (
              <>
                {drawn !== url && (
                  <Loader2
                    size={18}
                    className="col-start-1 row-start-1 animate-spin text-muted"
                  />
                )}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  key={file.path}
                  src={url}
                  alt={file.name}
                  onLoad={() => setDrawn(url)}
                  onError={() => setBroken(url)}
                  className={`col-start-1 row-start-1 max-h-[65dvh] max-w-full object-contain transition-opacity duration-200 ${drawn === url ? 'opacity-100' : 'opacity-0'}`}
                />
              </>
            )}
          </div>
          {isMany && (
            <>
              <button
                type="button"
                aria-label="Previous file"
                onClick={() => go(-1)}
                className={`left-2 ${pageButton}`}
              >
                <ChevronLeft size={16} />
              </button>
              <button
                type="button"
                aria-label="Next file"
                onClick={() => go(1)}
                className={`right-2 ${pageButton}`}
              >
                <ChevronRight size={16} />
              </button>
            </>
          )}
        </div>
        <div className="flex items-center justify-between text-[11px] text-muted">
          <span aria-live="polite">
            {isMany && `${at + 1} of ${files.length} · `}
            {formatFileSize(file.size)}
          </span>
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
    <div className="mt-1.5 flex flex-wrap items-end gap-2">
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
      {open && (
        <FilePreview
          files={files.filter(file =>
            ['image', 'pdf'].includes(fileShape(file)),
          )}
          first={open}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  )
}

// The address of a file on the device itself.
function useLocalUrl(file: File): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    const made = URL.createObjectURL(file)
    setUrl(made)
    return () => URL.revokeObjectURL(made)
  }, [file])
  return url
}

// A recording can be listened to before it is sent.
const LocalVoice = ({ file, duration }: { file: File; duration: number }) => (
  <VoicePlayer
    url={useLocalUrl(file)}
    label="Voice message"
    duration={duration}
  />
)

// A chosen picture; a click shows it large, to be sure it is the right one.
function Thumbnail({ file }: { file: File }) {
  const url = useLocalUrl(file)
  const [isOpen, setIsOpen] = useState(false)
  if (!url) return <span className="h-9 w-9 shrink-0 rounded bg-slate-100" />
  return (
    <>
      <button
        type="button"
        aria-label={`Look at ${file.name}`}
        onClick={() => setIsOpen(true)}
        className="shrink-0 rounded transition hover:brightness-95"
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={url}
          alt=""
          className="h-9 w-9 rounded object-cover motion-safe:animate-[fadeIn_180ms_ease-out]"
        />
      </button>
      {isOpen && (
        <Modal title={file.name} size="lg" onClose={() => setIsOpen(false)}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={url}
            alt={file.name}
            className="mx-auto max-h-[65dvh] max-w-full rounded-xl object-contain"
          />
        </Modal>
      )}
    </>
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
        const Icon = iconFor(file.name, file.type)
        const percent = Math.round(progress * 100)
        const isVoice = duration !== null
        return (
          <li
            key={id}
            className={`relative flex items-center overflow-hidden motion-safe:animate-[popIn_160ms_ease-out] ${
              isVoice
                ? 'w-full max-w-xs gap-1 rounded-xl'
                : 'max-w-[15rem] gap-2 rounded-lg border border-line bg-surface py-1.5 pl-2 pr-1.5'
            }`}
          >
            {isVoice ? (
              <LocalVoice file={file} duration={duration} />
            ) : (
              <>
                {fileShape(file) === 'image' ? (
                  <Thumbnail file={file} />
                ) : (
                  <Icon size={14} className="shrink-0 text-muted" />
                )}
                <span className="min-w-0">
                  <span className="block truncate text-[11px] font-semibold text-ink">
                    {file.name}
                  </span>
                  <span className="block text-[10px] tabular-nums text-muted">
                    {isSending && !done
                      ? `${percent}%`
                      : formatFileSize(file.size)}
                  </span>
                </span>
              </>
            )}
            {onRemove && (
              <button
                type="button"
                aria-label={`Remove ${isVoice ? 'the voice message' : file.name}`}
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
