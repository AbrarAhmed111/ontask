'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Pause, Play } from 'lucide-react'
import { durationLabel } from '@/lib/messages/files'
import { showErrorToast } from '@/lib/toast'

const SPEEDS = [1, 1.5, 2]

// One plays at a time.
let playing: HTMLAudioElement | null = null

// A voice message or another sound. A recording made in a browser often does not
// say how long it is, so the length that was sent with it counts.
export function VoicePlayer({
  url,
  label,
  duration,
}: {
  // Undefined: not known yet.
  url: string | undefined
  label: string
  duration: number | null
}) {
  const audio = useRef<HTMLAudioElement>(null)
  const [isPlaying, setIsPlaying] = useState(false)
  const [at, setAt] = useState(0)
  const [measured, setMeasured] = useState<number | null>(null)
  const [speed, setSpeed] = useState(1)
  const length = duration ?? measured ?? 0

  useEffect(() => {
    const element = audio.current
    return () => {
      element?.pause()
      if (playing === element) playing = null
    }
  }, [])

  const toggle = () => {
    const element = audio.current
    if (!element) return
    if (!element.paused) return element.pause()
    if (playing !== element) playing?.pause()
    playing = element
    element.playbackRate = speed
    void element.play().catch((error: Error) => {
      // Stopped again before it began.
      if (error.name !== 'AbortError') showErrorToast('Couldn’t play it.')
    })
  }

  return (
    <div
      role="group"
      aria-label={label}
      className="flex w-full max-w-xs items-center gap-2.5 rounded-xl border border-line bg-surface p-2"
    >
      <audio
        ref={audio}
        src={url}
        preload="metadata"
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setAt(0)}
        onTimeUpdate={event => setAt(event.currentTarget.currentTime)}
        onLoadedMetadata={event => {
          const { duration: found } = event.currentTarget
          if (Number.isFinite(found)) setMeasured(found)
        }}
      />
      <button
        type="button"
        aria-label={isPlaying ? 'Pause' : 'Play'}
        disabled={!url}
        onClick={toggle}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 disabled:opacity-50 motion-safe:active:scale-90"
      >
        {!url ? (
          <Loader2 size={14} className="animate-spin" />
        ) : isPlaying ? (
          <Pause size={14} />
        ) : (
          <Play size={14} className="translate-x-px" />
        )}
      </button>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] font-semibold text-ink">
          {label}
        </span>
        <input
          type="range"
          min={0}
          max={Math.max(length, 0.1)}
          step={0.1}
          value={Math.min(at, length)}
          disabled={!url || length === 0}
          aria-label="Position"
          aria-valuetext={durationLabel(at)}
          onChange={event => {
            const next = Number(event.target.value)
            setAt(next)
            if (audio.current) audio.current.currentTime = next
          }}
          className="block h-3 w-full cursor-pointer accent-[var(--ws-accent,#375b4b)]"
        />
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <span className="text-[10px] tabular-nums text-muted">
          {durationLabel(at > 0 ? at : length)}
        </span>
        <button
          type="button"
          aria-label={`Speed ${speed}×`}
          onClick={() => {
            const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
            setSpeed(next)
            if (audio.current) audio.current.playbackRate = next
          }}
          className="rounded bg-slate-100 px-1 text-[10px] font-semibold tabular-nums text-muted transition hover:text-ink"
        >
          {speed}×
        </button>
      </span>
    </div>
  )
}
