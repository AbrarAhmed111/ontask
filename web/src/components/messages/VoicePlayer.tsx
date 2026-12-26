'use client'

import { useEffect, useRef, useState } from 'react'
import { Loader2, Pause, Play } from 'lucide-react'
import { useAudioPlayer } from '@/hooks/useAudioPlayer'
import { durationLabel } from '@/lib/messages/files'
import { showErrorToast } from '@/lib/toast'

const SPEEDS = [1, 1.5, 2]
const STEP = 5
// Shorter than this and a spinner would only flicker.
const PATIENCE_MS = 150

function useLasting(isOn: boolean): boolean {
  const [lasts, setLasts] = useState(false)
  useEffect(() => {
    if (!isOn) return setLasts(false)
    const timer = window.setTimeout(() => setLasts(true), PATIENCE_MS)
    return () => window.clearTimeout(timer)
  }, [isOn])
  return isOn && lasts
}

// A voice message or another sound.
export function VoicePlayer({
  url,
  label,
  duration,
  renew,
}: {
  // Undefined: not known yet.
  url: string | undefined
  label: string
  // What was sent with it; the file itself knows better.
  duration: number | null
  // Another address, when this one is not valid any more.
  renew?: () => Promise<string | null>
}) {
  const player = useAudioPlayer({
    url,
    said: duration,
    renew,
    onFail: () => showErrorToast('Couldn’t play it.'),
  })
  const { isOn, isLoading, failed, length } = player
  const [speed, setSpeed] = useState(1)
  // Held by a finger or the mouse: it goes there when it is let go.
  const [held, setHeld] = useState<number | null>(null)
  const isHeld = useRef(false)
  const heldAt = useRef<number | null>(null)
  const at = Math.min(held ?? player.at, length)
  const isWaiting = useLasting(isLoading)

  const hold = () => {
    isHeld.current = true
    // Wherever it is let go.
    const done = new AbortController()
    const letGo = () => {
      done.abort()
      isHeld.current = false
      if (heldAt.current !== null) player.seek(heldAt.current)
      heldAt.current = null
      setHeld(null)
    }
    for (const type of ['pointerup', 'pointercancel'])
      window.addEventListener(type, letGo, { signal: done.signal })
  }
  const share = (seconds: number) =>
    length > 0 ? Math.min(1, seconds / length) : 0
  // The middle of a thumb of 1rem, as the field underneath has it.
  const place = `calc(0.5rem + (100% - 1rem) * ${share(at)})`

  return (
    <div
      role="group"
      aria-label={label}
      aria-busy={isWaiting}
      className="flex w-full max-w-xs items-center gap-2.5 rounded-xl border border-line bg-surface p-2"
    >
      <button
        type="button"
        aria-label={isWaiting ? 'Loading, stop' : isOn ? 'Pause' : 'Play'}
        onClick={player.toggle}
        className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[var(--ws-accent,#375b4b)] text-on-accent transition hover:opacity-90 motion-safe:active:scale-90"
      >
        {isWaiting ? (
          <Loader2 size={16} className="animate-spin" />
        ) : isOn ? (
          <Pause size={14} />
        ) : (
          <Play size={14} className="translate-x-px" />
        )}
      </button>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[11px] font-semibold text-ink">
          {label}
        </span>
        <span className="relative block h-4">
          <span
            aria-hidden
            className={`absolute inset-x-2 top-1/2 h-1 -translate-y-1/2 overflow-hidden rounded-full bg-slate-200 ${isWaiting ? 'animate-pulse' : ''}`}
          >
            <span
              className="absolute inset-y-0 left-0 bg-slate-300"
              style={{ width: `${share(player.loadedTo) * 100}%` }}
            />
            <span
              className="absolute inset-y-0 left-0 bg-[var(--ws-accent,#375b4b)]"
              style={{ width: `${share(at) * 100}%` }}
            />
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(length, 0.01)}
            step="any"
            value={at}
            disabled={length === 0}
            aria-label="Position"
            aria-valuetext={`${durationLabel(at)} of ${durationLabel(length)}`}
            onPointerDown={hold}
            onChange={event => {
              const next = Number(event.target.value)
              if (!isHeld.current) return player.seek(next)
              heldAt.current = next
              setHeld(next)
            }}
            onKeyDown={event => {
              const step = { ArrowLeft: -STEP, ArrowRight: STEP }[event.key]
              if (!step) return
              event.preventDefault()
              player.seek(at + step)
            }}
            className="peer absolute inset-0 m-0 h-4 w-full cursor-pointer opacity-0 disabled:cursor-default"
          />
          <span
            aria-hidden
            className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-[var(--ws-accent,#375b4b)] ring-[var(--ws-accent-soft,#e9f0ec)] peer-hover:ring-4 peer-focus-visible:ring-4"
            style={{ left: place }}
          />
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-0.5">
        <span
          className={`text-[10px] tabular-nums ${failed ? 'text-coral' : 'text-muted'}`}
        >
          {failed ? 'Not loaded' : durationLabel(isOn || at > 0 ? at : length)}
        </span>
        <button
          type="button"
          aria-label={`Speed ${speed}×`}
          onClick={() => {
            const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]
            setSpeed(next)
            player.setSpeed(next)
          }}
          className="rounded bg-slate-100 px-1 text-[10px] font-semibold tabular-nums text-muted transition hover:text-ink"
        >
          {speed}×
        </button>
      </span>
    </div>
  )
}
