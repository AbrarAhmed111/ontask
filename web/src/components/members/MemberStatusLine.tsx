'use client'

import { ReactNode } from 'react'
import { useNow } from '@/hooks/useNow'
import {
  formatElapsedSeconds,
  resolveMemberPresenceStatus,
  workSessionActiveSeconds,
} from '@/lib/memberPresence'
import type { WorkSession, WorkspaceTask } from '@/types/workspace'

// What the member is doing right now, in words: the task they're on, a break
// and for how long, clocked in, or simply online/offline. Re-renders with the
// work-session and active-task data the layout already keeps live.
export function MemberStatusLine({
  online,
  session,
  activeTask,
  email = null,
  className = 'mt-0.5 text-[10px]',
}: {
  online: boolean
  session?: WorkSession
  activeTask?: WorkspaceTask
  // Said instead of "Offline".
  email?: string | null
  className?: string
}) {
  const status = resolveMemberPresenceStatus({ online, session, activeTask })
  // Ticks only while there is a duration to show.
  const now = useNow(30_000, Boolean(session))
  let tone = 'text-muted'
  let text: ReactNode = email || 'Offline'
  if (status.kind === 'working' && activeTask) {
    tone = 'text-emerald-700'
    text = (
      <>
        Working on <span className="font-bold">{activeTask.name}</span>
      </>
    )
  } else if (status.kind === 'working' && session) {
    tone = 'text-emerald-700'
    text = `Clocked in · ${formatElapsedSeconds(workSessionActiveSeconds(session, now))} at work`
  } else if (status.kind === 'blocked' && activeTask) {
    tone = 'text-orange-700'
    text = (
      <>
        Blocked on <span className="font-bold">{activeTask.name}</span>
      </>
    )
  } else if (status.kind === 'break' && session) {
    tone = 'text-amber-700'
    const breakStarted = session.currentBreakStartedAt
      ? new Date(session.currentBreakStartedAt).getTime()
      : now
    text = `On a break · ${formatElapsedSeconds((now - breakStarted) / 1000)}`
  } else if (status.kind === 'online') {
    tone = 'text-emerald-600'
    text = 'Online now'
  }
  return <p className={`truncate font-semibold ${className} ${tone}`}>{text}</p>
}
