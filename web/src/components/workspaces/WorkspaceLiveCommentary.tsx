'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { BellOff, Sparkles, X } from 'lucide-react'
import { PersonButton } from '@/components/profile/ProfileContext'
import { createClient } from '@/lib/supabase/client'
import { Avatar } from '@/components/ui/Avatar'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import {
  TASK_EVENT_MOMENTS,
  taskEventKey,
  workSessionMomentKey,
} from '@/lib/ai/liveMoments'
import type { WorkSession } from '@/types/workspace'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { useSidebarMode } from '@/lib/sidebarMode'

// Little AI speech bubbles about what is happening in the workspace right now
// ("Wow, Abrar just wrapped up "Fix login"!", "Looks like Iqra is going for a
// well-earned rest", "Abrar is finished for the day"), shown to everyone in a
// shared workspace, with the person's photo.
//
// Who asks for a line: the browser of the person who did the thing posts the
// moment straight away (it is certainly online). Everyone else waits a few
// seconds and posts only if no line has turned up -- for moments with nobody
// behind a browser (a merge from GitHub, a session ended by signing out). The
// server checks each moment against the database and writes one line per
// moment however many browsers ask, and every page receives it via realtime.
const SHOW_MS = 8000
const MAX_VISIBLE = 3
const OWN_DELAY_MS = 600
const OTHERS_DELAY_MS = 5000

type Bubble = {
  key: string
  subjectId: string | null
  text: string
  at: number
}

function muteStorageKey(workspaceId: string) {
  return `ontask:live-commentary-muted:${workspaceId}`
}

const MUTE_EVENT = 'ontask:live-commentary-mute'

function writeMuted(workspaceId: string, value: boolean) {
  try {
    if (value) window.localStorage.setItem(muteStorageKey(workspaceId), '1')
    else window.localStorage.removeItem(muteStorageKey(workspaceId))
  } catch {
    // Private mode: remembered for this page only.
  }
  window.dispatchEvent(
    new CustomEvent(MUTE_EVENT, { detail: { workspaceId, value } }),
  )
}

function useMuted(workspaceId: string) {
  const [muted, setMuted] = useState(false)
  useEffect(() => {
    if (!workspaceId) return
    setMuted(readMuted(workspaceId))
    const onChange = (event: Event) => {
      const detail = (
        event as CustomEvent<{ workspaceId: string; value: boolean }>
      ).detail
      if (detail?.workspaceId === workspaceId) setMuted(detail.value)
    }
    window.addEventListener(MUTE_EVENT, onChange)
    return () => window.removeEventListener(MUTE_EVENT, onChange)
  }, [workspaceId])
  return muted
}

function readMuted(workspaceId: string) {
  try {
    return window.localStorage.getItem(muteStorageKey(workspaceId)) === '1'
  } catch {
    return false
  }
}

export function WorkspaceLiveCommentary() {
  const { workspaceId, isPersonal, user, members, workSessionsByUserId } =
    useWorkspaceDetail()
  const active = Boolean(workspaceId) && !isPersonal
  const [bubbles, setBubbles] = useState<Bubble[]>([])
  const muted = useMuted(workspaceId)
  const seen = useRef(new Set<string>())
  const requested = useRef(new Set<string>())
  const timers = useRef(new Map<string, number>())

  const show = useCallback((bubble: Omit<Bubble, 'at'>) => {
    if (seen.current.has(bubble.key)) return
    seen.current.add(bubble.key)
    const pending = timers.current.get(bubble.key)
    if (pending) {
      window.clearTimeout(pending)
      timers.current.delete(bubble.key)
    }
    setBubbles(current =>
      [...current, { ...bubble, at: Date.now() }].slice(-MAX_VISIBLE),
    )
  }, [])

  // Expire bubbles.
  useEffect(() => {
    if (bubbles.length === 0) return
    const oldest = Math.min(...bubbles.map(b => b.at))
    const id = window.setTimeout(
      () =>
        setBubbles(current => current.filter(b => Date.now() - b.at < SHOW_MS)),
      Math.max(200, oldest + SHOW_MS - Date.now()),
    )
    return () => window.clearTimeout(id)
  }, [bubbles])

  const post = useCallback(
    async (keys: string[]) => {
      const fresh = keys.filter(
        key => !requested.current.has(key) && !seen.current.has(key),
      )
      if (fresh.length === 0) return
      fresh.forEach(key => requested.current.add(key))
      try {
        const response = await fetch('/api/workspace-live-comments', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspaceId, keys: fresh }),
        })
        const data = await response.json().catch(() => null)
        for (const comment of (data?.comments ?? []) as {
          sourceKey: string
          subjectId: string | null
          text: string
        }[]) {
          if (comment?.sourceKey && comment.text) {
            show({
              key: comment.sourceKey,
              subjectId: comment.subjectId,
              text: comment.text,
            })
          }
        }
      } catch {
        // Commentary is a nicety; a failed request just means no bubble.
      }
    },
    [workspaceId, show],
  )

  // Ask for a line: at once for your own moments, later for others'.
  const schedule = useCallback(
    (key: string, own: boolean) => {
      if (seen.current.has(key) || timers.current.has(key)) return
      const id = window.setTimeout(
        () => {
          timers.current.delete(key)
          void post([key])
        },
        own ? OWN_DELAY_MS : OTHERS_DELAY_MS,
      )
      timers.current.set(key, id)
    },
    [post],
  )

  useEffect(() => {
    const pending = timers.current
    return () => {
      pending.forEach(id => window.clearTimeout(id))
      pending.clear()
    }
  }, [workspaceId])

  // Task events and finished lines, live.
  useEffect(() => {
    if (!active) return
    const supabase = createClient()
    const channel = supabase
      .channel(`live-commentary-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'task_events',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        payload => {
          const row = payload.new as {
            id?: string
            event_type?: string
            actor_id?: string
          }
          if (!row.id || !row.event_type || !TASK_EVENT_MOMENTS[row.event_type])
            return
          schedule(taskEventKey(row.id), row.actor_id === user.id)
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_live_comments',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        payload => {
          const row = payload.new as {
            source_key?: string
            subject_id?: string | null
            text?: string | null
            status?: string
          }
          if (row?.status === 'ready' && row.source_key && row.text) {
            show({
              key: row.source_key,
              subjectId: row.subject_id ?? null,
              text: row.text,
            })
          } else if (row?.source_key) {
            // Someone else is writing it: no need to ask.
            const pending = timers.current.get(row.source_key)
            if (pending) {
              window.clearTimeout(pending)
              timers.current.delete(row.source_key)
            }
            requested.current.add(row.source_key)
          }
        },
      )
      .subscribe(trackChannelStatus(`live-commentary-${workspaceId}`))
    return () => {
      supabase.removeChannel(channel)
    }
  }, [active, workspaceId, user.id, schedule, show])

  // Work-session moments, from the live session map: clock in, break, back,
  // clock out. The first snapshot is the baseline, not a moment.
  const previous = useRef<Map<string, WorkSession> | null>(null)
  useEffect(() => {
    if (!active) {
      previous.current = null
      return
    }
    const before = previous.current
    previous.current = new Map(workSessionsByUserId)
    if (!before) return
    const userIds = new Set([...before.keys(), ...workSessionsByUserId.keys()])
    for (const userId of userIds) {
      const key = workSessionMomentKey(
        before.get(userId),
        workSessionsByUserId.get(userId),
      )
      if (key) schedule(key, userId === user.id)
    }
  }, [active, workSessionsByUserId, schedule, user.id])

  // Reset per workspace.
  useEffect(() => {
    seen.current.clear()
    requested.current.clear()
    previous.current = null
    setBubbles([])
  }, [workspaceId])

  const sidebarMode = useSidebarMode()

  if (!active || muted || bubbles.length === 0) return null

  const memberFor = (userId: string | null) =>
    userId ? members.find(m => m.userId === userId) : undefined

  return (
    <div
      // Clear of the sidebar, also of one that opens over the page on hover.
      className={`pointer-events-none fixed bottom-[calc(4.25rem+env(safe-area-inset-bottom))] left-4 sm:bottom-4 z-40 flex w-[min(340px,calc(100vw-32px))] flex-col gap-2 ${
        sidebarMode === 'collapsed' ? 'sm:left-[84px]' : 'sm:left-60'
      }`}
      aria-live="polite"
      aria-label="Live workspace commentary"
    >
      {bubbles.map(bubble => {
        const member = memberFor(bubble.subjectId)
        return (
          <div
            key={bubble.key}
            className="pointer-events-auto flex items-start gap-2.5 rounded-2xl border border-line bg-panel/95 px-3 py-2.5 shadow-lg backdrop-blur animate-[slideInFade_0.35s_ease-out]"
          >
            <PersonButton
              userId={bubble.subjectId}
              name={member?.fullName || member?.email || 'Member'}
              className="relative shrink-0 rounded-full"
            >
              <Avatar
                person={member ?? { fullName: 'OnTask' }}
                className="h-8 w-8 text-xs ring-2 ring-surface"
              />
              <span className="absolute -bottom-1 -right-1 grid h-4 w-4 place-items-center rounded-full bg-violet-600 text-on-accent ring-2 ring-surface">
                <Sparkles size={9} />
              </span>
            </PersonButton>
            <p className="min-w-0 flex-1 pt-0.5 text-xs font-semibold leading-5 text-ink">
              {bubble.text}
            </p>
            <span className="flex shrink-0 flex-col gap-1">
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() =>
                  setBubbles(current =>
                    current.filter(b => b.key !== bubble.key),
                  )
                }
                className="rounded-md p-0.5 text-muted transition hover:bg-paper hover:text-ink"
              >
                <X size={12} />
              </button>
              <button
                type="button"
                aria-label="Mute live commentary in this workspace"
                title="Mute live commentary"
                onClick={() => writeMuted(workspaceId, true)}
                className="rounded-md p-0.5 text-muted transition hover:bg-paper hover:text-ink"
              >
                <BellOff size={12} />
              </button>
            </span>
          </div>
        )
      })}
    </div>
  )
}

// Settings toggle for the same per-browser mute.
export function useLiveCommentaryMute(workspaceId: string) {
  const muted = useMuted(workspaceId)
  return { muted, setMuted: (value: boolean) => writeMuted(workspaceId, value) }
}
