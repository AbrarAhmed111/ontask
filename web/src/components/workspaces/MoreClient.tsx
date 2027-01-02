'use client'

import { ReactNode, useEffect, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { openWithin } from '@/lib/navigation/withinWorkspace'
import { usePathname, useRouter } from 'next/navigation'
import { ChevronRight, CircleStop, Pause, Play, UserPlus } from 'lucide-react'
import { useMyProfile } from '@/components/profile/useMyProfile'
import { Avatar } from '@/components/ui/Avatar'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { PHONE_QUERY, useIsPhone } from '@/hooks/useIsPhone'
import {
  formatElapsedSeconds,
  workSessionActiveSeconds,
  workSessionBreakSeconds,
} from '@/lib/memberPresence'
import { tourAnchor } from '@/lib/tourAnchors'
import { phoneTabsOf, sectionsOf } from '@/lib/workspaceSections'

const ROW =
  'flex min-h-[52px] w-full items-center gap-3 px-4 py-2 text-left text-base font-semibold text-ink active:bg-slate-100'
const TILE =
  'grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'

const Group = ({ children }: { children: ReactNode }) => (
  <div className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line bg-panel">
    {children}
  </div>
)

export function MoreClient() {
  const { user, workspace, isPersonal, can, openInvite } = useWorkspaceDetail()
  const profile = useMyProfile(user)
  const router = useRouter()
  const isPhone = useIsPhone()
  const base = usePathname().split('/').slice(0, 3).join('/')

  // Wider screens have the sidebar. Asked again here: on the first render
  // `isPhone` is still what the server said.
  useEffect(() => {
    if (!isPhone && !window.matchMedia(PHONE_QUERY).matches)
      if (!openWithin(base, { replace: true })) router.replace(base)
  }, [isPhone, router, base])

  const tabs = phoneTabsOf(isPersonal)
  const eventsOff =
    !isPersonal && workspace?.type === 'shared' && !workspace.eventsEnabled
  const pages = sectionsOf({ isPersonal, eventsOff }).filter(
    page => !tabs.includes(page.id),
  )
  const row = ({ id, label, icon: Icon }: (typeof pages)[number]) => (
    <Link
      key={id}
      href={id === 'overview' ? base : `${base}/${id}`}
      className={ROW}
    >
      <span className={TILE}>
        <Icon size={18} />
      </span>
      <span className="flex-1">{label}</span>
      <ChevronRight size={18} className="text-muted" />
    </Link>
  )
  const last = ['members', 'settings']

  return (
    <div className="space-y-5 sm:hidden">
      <h1 className="phone-title text-ink">More</h1>
      <Group>
        <button
          type="button"
          aria-label="My profile"
          onClick={profile.open}
          className="flex w-full items-center gap-3 px-4 py-3 text-left active:bg-slate-100"
        >
          <Avatar person={user} className="h-12 w-12 shrink-0 text-lg" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[17px] font-bold text-ink">
              {user.fullName || 'Your account'}
            </span>
            <span className="block truncate text-sm text-muted">
              {user.email}
            </span>
          </span>
          <ChevronRight size={18} className="shrink-0 text-muted" />
        </button>
        {!isPersonal && <WorkSessionRow />}
      </Group>
      <Group>{pages.filter(page => !last.includes(page.id)).map(row)}</Group>
      {!isPersonal && (
        <Group>
          {pages.filter(page => page.id === 'members').map(row)}
          {can('invite_members') && (
            <button type="button" onClick={openInvite} className={ROW}>
              <span className={TILE}>
                <UserPlus size={18} />
              </span>
              Invite someone
            </button>
          )}
        </Group>
      )}
      <Group>{pages.filter(page => page.id === 'settings').map(row)}</Group>
      {profile.dialog}
    </div>
  )
}

const ACTION =
  'inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-xl px-3 text-[15px] font-bold disabled:opacity-60'

// Starting, pausing and ending the work of the day: the button in the header of
// wider screens.
function WorkSessionRow() {
  const {
    user,
    workSessionsByUserId,
    startWork,
    takeBreak,
    resumeWork,
    endWork,
  } = useWorkspaceDetail()
  const session = workSessionsByUserId.get(user.id) ?? null
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(id)
  }, [])
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
      setNow(Date.now())
    }
  }
  const onBreak = session?.status === 'break'

  return (
    <div {...tourAnchor('work-session')} className="px-4 py-3">
      <p className="mb-2.5 flex items-center gap-2 text-[15px] font-semibold text-ink">
        <span
          aria-hidden
          className={`h-2.5 w-2.5 rounded-full ${
            !session
              ? 'bg-slate-300'
              : onBreak
                ? 'bg-amber-400'
                : 'bg-emerald-500'
          }`}
        />
        {!session
          ? 'Not working'
          : onBreak
            ? `On a break · ${formatElapsedSeconds(workSessionBreakSeconds(session, now))}`
            : `Working · ${formatElapsedSeconds(workSessionActiveSeconds(session, now))}`}
      </p>
      {!session ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(startWork)}
          className={`${ACTION} w-full bg-[var(--ws-accent,#375b4b)] text-on-accent`}
        >
          <Play size={16} fill="currentColor" /> Start Work Session
        </button>
      ) : (
        <div className="flex gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(onBreak ? resumeWork : takeBreak)}
            className={`${ACTION} bg-slate-100 text-ink`}
          >
            {onBreak ? <Play size={16} /> : <Pause size={16} />}
            {onBreak ? 'Resume' : 'Take a break'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(endWork)}
            className={`${ACTION} bg-coral/10 text-coral`}
          >
            <CircleStop size={16} /> End
          </button>
        </div>
      )}
    </div>
  )
}
