'use client'

import { ReactNode, useEffect, useState } from 'react'
import Link from 'next/link'
import {
  ArrowLeft,
  ChevronDown,
  CircleStop,
  Clock,
  LayoutGrid,
  Lock,
  Pause,
  Play,
  UserPlus,
} from 'lucide-react'
import { PersonButton } from '@/components/profile/ProfileContext'
import { PullToRefresh } from '@/components/ui/PullToRefresh'
import { PageSkeleton, Skeleton } from '@/components/ui/Skeleton'
import { Avatar } from '@/components/ui/Avatar'
import { AccountMenu } from '@/components/layout/AccountMenu'
import { MemberPresenceAvatar } from '@/components/workspaces/MemberPresenceAvatar'
import { WorkspaceSidebar } from '@/components/workspaces/WorkspaceSidebar'
import { PushPrompt } from '@/components/alerts/PushPrompt'
import { NotificationBell } from '@/components/notifications/NotificationBell'
import { PhoneBarStart, PhoneTabBar } from '@/components/workspaces/PhoneBars'
import { CommandPalette } from '@/components/planning/CommandPalette'
import { RealtimeHealthNotice } from '@/components/realtime/RealtimeHealthNotice'
import {
  formatElapsedSeconds,
  workSessionActiveSeconds,
  workSessionBreakSeconds,
} from '@/lib/memberPresence'
import { tourAnchor, tourInset } from '@/lib/tourAnchors'
import type { CachedWorkspaceIdentity } from '@/lib/redux/workspaceCacheSlice'
import type { AuthUser } from '@/hooks/useAuth'
import {
  WorkspaceSection,
  listedSection,
  sectionLabel,
  sectionsOf,
} from '@/lib/workspaceSections'
import {
  WorkSession,
  Workspace,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceTask,
} from '@/types/workspace'

// The buttons of the bar on a phone: large enough for a finger, without a frame.
const PHONE_ICON =
  'max-sm:h-11 max-sm:w-11 max-sm:border-transparent max-sm:bg-transparent max-sm:text-ink max-sm:[&>svg]:h-[22px] max-sm:[&>svg]:w-[22px]'
// Below a page, the tabs of a phone.
const PHONE_ROOM_BELOW = 'max-sm:pb-[calc(5.5rem+env(safe-area-inset-bottom))]'

const HEADER_PREVIEW_COUNT = 5
const COMPACT_PREVIEW_COUNT = 3

// The "WORKSPACES" link back to the hub. A grid icon + an uppercase label (not
// a bare "Back") so it reads as "take me to my workspace hub".
const BACK_LINK_CLASS =
  'inline-flex h-9 items-center gap-1.5 rounded-lg border border-line bg-surface/60 px-2.5 text-tiny font-bold uppercase tracking-[0.12em] text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-[var(--ws-accent,#375b4b)] sm:px-3'

function WorkSessionControl({
  session,
  onStart,
  onBreak,
  onResume,
  onEnd,
}: {
  session: WorkSession | null
  onStart: () => Promise<unknown>
  onBreak: () => Promise<unknown>
  onResume: () => Promise<unknown>
  onEnd: () => Promise<unknown>
}) {
  const [busy, setBusy] = useState(false)
  const [now, setNow] = useState(Date.now())

  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 30000)
    return () => window.clearInterval(id)
  }, [])

  const run = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try {
      await action()
    } finally {
      setBusy(false)
    }
  }

  if (!session) {
    return (
      <button
        type="button"
        title="Start Work Session"
        aria-label="Start Work Session"
        {...tourAnchor('work-session')}
        disabled={busy}
        onClick={() => void run(onStart)}
        className="grid h-8 w-8 place-items-center rounded-full border border-line bg-surface/60 text-[var(--ws-accent,#375b4b)] transition hover:border-[var(--ws-accent,#375b4b)] disabled:opacity-60"
      >
        <Play size={14} fill="currentColor" />
      </button>
    )
  }

  const onBreakState = session.status === 'break'
  const label = onBreakState
    ? `Break · ${formatElapsedSeconds(workSessionBreakSeconds(session, now))}`
    : formatElapsedSeconds(workSessionActiveSeconds(session, now))

  return (
    <div className="group relative">
      <button
        type="button"
        {...tourAnchor('work-session')}
        aria-label={onBreakState ? `On break, ${label}` : `Working, ${label}`}
        className="flex h-8 items-center gap-1.5 rounded-full border border-[var(--ws-accent,#375b4b)] bg-surface/70 px-2.5 text-[11px] font-bold text-ink shadow-sm"
      >
        <span
          className={`h-2 w-2 rounded-full ${onBreakState ? 'bg-amber-400' : 'bg-emerald-500'}`}
        />
        <span className="hidden tabular-nums sm:inline">{label}</span>
      </button>
      <div className="invisible absolute right-0 top-full z-40 mt-2 w-52 rounded-lg border border-line bg-surface p-2 opacity-0 shadow-lg transition group-hover:visible group-hover:opacity-100 group-focus-within:visible group-focus-within:opacity-100">
        <p className="px-2 py-1 text-[11px] font-bold text-ink">
          {onBreakState ? 'On Break' : 'Working'} · {label}
        </p>
        <p className="px-2 pb-2 text-tiny text-muted">
          Started{' '}
          {new Date(session.startedAt).toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
          })}
        </p>
        <div className="flex gap-1">
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(onBreakState ? onResume : onBreak)}
            className="flex flex-1 items-center justify-center gap-1 rounded-md bg-slate-100 px-2 py-1.5 text-tiny font-bold text-ink transition hover:bg-slate-200 disabled:opacity-60"
          >
            {onBreakState ? <Play size={12} /> : <Pause size={12} />}
            {onBreakState ? 'Resume' : 'Break'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(onEnd)}
            className="flex flex-1 items-center justify-center gap-1 rounded-md bg-coral/10 px-2 py-1.5 text-tiny font-bold text-coral transition hover:bg-coral/15 disabled:opacity-60"
          >
            <CircleStop size={12} />
            End
          </button>
        </div>
      </div>
    </div>
  )
}

function MemberAvatar({
  member,
  online,
  session,
  activeTask,
  className = 'h-8 w-8 text-tiny',
}: {
  member: WorkspaceMember
  online: boolean
  session?: WorkSession | null
  activeTask?: WorkspaceTask | null
  className?: string
}) {
  return (
    <MemberPresenceAvatar
      member={member}
      online={online}
      session={session}
      activeTask={activeTask}
      className={className}
    />
  )
}

// Avatar + first-name pill used in the header's centered member row — wide
// screens only, where there's room to actually name people instead of just
// showing faces.
function MemberChip({
  member,
  online,
  session,
  activeTask,
}: {
  member: WorkspaceMember
  online: boolean
  session?: WorkSession | null
  activeTask?: WorkspaceTask | null
}) {
  const firstName = (member.fullName || member.email || 'Member').split(' ')[0]
  return (
    <PersonButton
      userId={member.userId}
      name={member.fullName || member.email || 'Member'}
      className="flex shrink-0 items-center gap-1.5 rounded-full py-1 pl-1 pr-2.5 hover:bg-slate-100"
    >
      <MemberAvatar
        member={member}
        online={online}
        session={session}
        activeTask={activeTask}
        className="h-7 w-7 text-tiny"
      />
      <span
        title={member.fullName || member.email || 'Member'}
        className="max-w-[88px] truncate text-[11px] font-semibold text-ink"
      >
        {firstName}
      </span>
    </PersonButton>
  )
}

// Full-bleed app-style shell for a single workspace: a workspace-context top
// bar (WORKSPACES link back to the hub, greeting, workspace detail line,
// member preview, quick invite, account menu) plus a collapsible sidebar
// for Overview/Daily Updates/Members/Settings — this is meant to feel like a dedicated
// workspace, not another page of the app. It's used for both shared
// workspaces and the user's Personal Workspace; `isPersonal` swaps the
// collaboration-only parts (members, invite, avatars) for a "Private • Only
// you" header. The shell itself is never centered in a max-width wrapper, so
// it stays aligned at any viewport width or browser zoom. The workspace accent
// isn't chosen here: it is set above the shell by WorkspaceThemeScope, so the
// dialogs the layout opens beside the shell inherit it too.
export function WorkspaceShell({
  workspaceId,
  workspace,
  paintIdentity,
  members,
  role,
  ready,
  user,
  onlineUserIds,
  workSessionsByUserId,
  activeTasksByUserId,
  section,
  pendingSection = null,
  onSectionChange,
  isPersonal = false,
  onInvite,
  onLogout,
  startWork,
  takeBreak,
  resumeWork,
  endWork,
  children,
}: {
  workspaceId: string
  workspace: Workspace | null
  // The workspace's identity as known before its row has loaded (read by the
  // server for this request, else remembered from an earlier visit) — lets the
  // header paint the real name/timezone immediately instead of a skeleton,
  // while `ready` (and everything gated on it, like members) still waits for
  // the actual network fetch. Chosen by the layout, which also takes its accent
  // from the same entry, so the two never disagree.
  paintIdentity?: CachedWorkspaceIdentity
  members: WorkspaceMember[]
  role: WorkspaceRole | null
  ready: boolean
  user: AuthUser
  onlineUserIds: Set<string>
  workSessionsByUserId: Map<string, WorkSession>
  activeTasksByUserId: Map<string, WorkspaceTask>
  section: WorkspaceSection
  // A section the user clicked whose route is still loading: highlighted at
  // once (with a progress bar) so the click registers before the page swaps.
  pendingSection?: WorkspaceSection | null
  onSectionChange: (section: WorkspaceSection) => void
  isPersonal?: boolean
  onInvite?: () => void
  onLogout: () => void
  startWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  takeBreak: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  resumeWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  endWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  children: ReactNode
}) {
  const [now, setNow] = useState<Date | null>(null)

  useEffect(() => {
    setNow(new Date())
    const id = window.setInterval(() => setNow(new Date()), 30000)
    return () => window.clearInterval(id)
  }, [])

  const navigating = pendingSection !== null && pendingSection !== section
  const highlighted = listedSection(navigating ? pendingSection : section)
  const displayName = workspace?.name ?? paintIdentity?.name
  const displayTimezone = workspace?.timezone ?? paintIdentity?.timezone
  const showHeaderSkeleton = !isPersonal && !ready && !paintIdentity
  const eventsOff =
    !isPersonal && workspace?.type === 'shared' && !workspace.eventsEnabled
  const items = sectionsOf({ isPersonal, eventsOff })
  const showMembers = !isPersonal && ready && members.length > 0
  const headerPreview = members.slice(0, HEADER_PREVIEW_COUNT)
  const headerOverflow = members.length - headerPreview.length
  const compactPreview = members.slice(0, COMPACT_PREVIEW_COUNT)
  const compactOverflow = members.length - compactPreview.length
  const allMembersWorking =
    showMembers &&
    members.every(member => workSessionsByUserId.has(member.userId))
  const currentSession = workSessionsByUserId.get(user.id) ?? null
  const workspaceTime =
    displayTimezone && now
      ? new Intl.DateTimeFormat('en-US', {
          hour: 'numeric',
          minute: '2-digit',
          timeZoneName: 'short',
          timeZone: displayTimezone,
        }).format(now)
      : null

  return (
    <div className="min-h-screen bg-page text-ink">
      <RealtimeHealthNotice />
      <PullToRefresh />
      <header
        {...tourInset('top')}
        data-phone-bar
        className="sticky top-0 z-30 border-b border-line bg-paper/85 pt-[var(--status-bar)] backdrop-blur max-sm:border-line/60 max-sm:backdrop-blur-xl"
      >
        {navigating && (
          <div
            role="progressbar"
            aria-label="Opening page"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5 animate-pulse bg-[var(--ws-accent,#375b4b)]"
          />
        )}
        <div className="relative flex h-12 items-stretch sm:h-20">
          <div className="hidden shrink-0 items-center pl-4 pr-3 sm:flex">
            <Link href="/workspaces" className={BACK_LINK_CLASS}>
              <ArrowLeft size={13} />
              <LayoutGrid size={14} />
              Workspaces
            </Link>
          </div>
          <div className="flex min-w-0 flex-1 items-center gap-1 pl-2 pr-2 sm:gap-3 sm:pl-0 sm:pr-6">
            <PhoneBarStart
              user={user}
              workspaceId={workspaceId}
              name={isPersonal ? 'Personal Workspace' : displayName}
              isPersonal={isPersonal}
              section={highlighted}
              onSectionChange={onSectionChange}
            />
            <div className="min-w-0 max-w-[62%] shrink-0 max-sm:hidden sm:max-w-[44%]">
              {showHeaderSkeleton ? (
                <>
                  <Skeleton className="h-2.5 w-32" />
                  <Skeleton className="mt-2 h-7 w-48" />
                </>
              ) : (
                <>
                  <p className="flex items-center gap-1.5 text-tiny font-semibold uppercase tracking-[0.16em] text-coral">
                    {isPersonal ? (
                      <>
                        <Lock size={11} className="shrink-0" /> Private &bull;
                        Only you
                      </>
                    ) : (
                      <>Let&apos;s start working in</>
                    )}
                  </p>
                  <h1 className="truncate text-xl font-extrabold capitalize tracking-tight text-ink sm:text-3xl">
                    {isPersonal ? 'Personal Workspace' : displayName}
                  </h1>
                </>
              )}
            </div>

            {showMembers && (
              <div
                {...tourAnchor('workspace-members')}
                className={`absolute left-1/2 top-1/2 hidden -translate-x-1/2 -translate-y-1/2 items-center justify-center gap-1 rounded-full border bg-surface/60 px-2 py-1.5 shadow-sm transition lg:flex ${
                  allMembersWorking
                    ? 'border-[var(--ws-accent,#375b4b)]'
                    : 'border-line'
                }`}
              >
                {headerPreview.map(member => (
                  <MemberChip
                    key={member.id}
                    member={member}
                    online={onlineUserIds.has(member.userId)}
                    session={workSessionsByUserId.get(member.userId)}
                    activeTask={activeTasksByUserId.get(member.userId)}
                  />
                ))}
                {headerOverflow > 0 && (
                  <button
                    type="button"
                    onClick={() => onSectionChange('members')}
                    aria-label="View all members"
                    className="ml-1 shrink-0 rounded-full bg-[var(--ws-accent,#375b4b)] px-2.5 py-1.5 text-[11px] font-bold text-on-accent transition hover:opacity-90"
                  >
                    +{headerOverflow} more
                  </button>
                )}
              </div>
            )}

            <div className="ml-auto flex shrink-0 items-center sm:gap-2.5">
              {showMembers && (
                <div
                  {...tourAnchor('workspace-members')}
                  className="hidden items-center rounded-full sm:flex lg:hidden"
                >
                  <div className="flex -space-x-2">
                    {compactPreview.map(member => (
                      <PersonButton
                        key={member.id}
                        userId={member.userId}
                        name={member.fullName || member.email || 'Member'}
                        className="flex rounded-full"
                      >
                        <MemberAvatar
                          member={member}
                          online={onlineUserIds.has(member.userId)}
                          session={workSessionsByUserId.get(member.userId)}
                          activeTask={activeTasksByUserId.get(member.userId)}
                        />
                      </PersonButton>
                    ))}
                  </div>
                  {compactOverflow > 0 && (
                    <button
                      type="button"
                      onClick={() => onSectionChange('members')}
                      aria-label="View all members"
                      title={`${compactOverflow} more ${compactOverflow === 1 ? 'member' : 'members'}`}
                      className="-ml-2 grid h-8 w-8 place-items-center rounded-full border-2 border-paper bg-slate-200 font-mono text-tiny font-bold text-muted"
                    >
                      &hellip;
                    </button>
                  )}
                </div>
              )}
              {workspaceTime && (
                <div
                  title={displayTimezone}
                  className="hidden items-center gap-1.5 rounded-full border border-line bg-surface/60 px-3 py-1.5 text-[11px] font-semibold text-muted md:flex"
                >
                  <Clock
                    size={13}
                    className="shrink-0 text-[var(--ws-accent,#375b4b)]"
                  />
                  <span className="tabular-nums">{workspaceTime}</span>
                </div>
              )}
              {/* On a phone it is on the More page. */}
              {!isPersonal && (
                <div className="hidden sm:contents">
                  <WorkSessionControl
                    session={currentSession}
                    onStart={startWork}
                    onBreak={takeBreak}
                    onResume={resumeWork}
                    onEnd={endWork}
                  />
                </div>
              )}
              {onInvite && (
                <button
                  type="button"
                  onClick={onInvite}
                  className="hidden items-center gap-1.5 rounded-full border border-line bg-surface/60 px-3 py-1.5 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:border-[var(--ws-accent,#375b4b)] sm:flex"
                >
                  <UserPlus size={13} /> Invite
                </button>
              )}
              <CommandPalette
                userId={user.id}
                workspaceId={workspaceId}
                className={`rounded-lg border-line bg-surface/60 text-[var(--ws-accent,#375b4b)] hover:border-[var(--ws-accent,#375b4b)] ${PHONE_ICON}`}
              />
              <NotificationBell
                user={user}
                workspaceId={workspaceId}
                isPersonal={isPersonal}
                className={`border-line bg-surface/60 text-[var(--ws-accent,#375b4b)] hover:border-[var(--ws-accent,#375b4b)] ${PHONE_ICON}`}
              />
              <AccountMenu
                user={user}
                onLogout={onLogout}
                renderTrigger={({ open, toggle }) => (
                  <button
                    type="button"
                    aria-label="Account menu"
                    onClick={toggle}
                    className="flex items-center gap-1.5 rounded-full border border-line bg-surface/70 py-1 pl-1 pr-2 transition hover:border-[var(--ws-accent,#375b4b)] max-sm:h-11 max-sm:w-11 max-sm:justify-center max-sm:border-transparent max-sm:bg-transparent max-sm:p-0"
                  >
                    <Avatar person={user} className="h-7 w-7 text-tiny" />
                    <span className="hidden max-w-[100px] truncate text-xs font-semibold text-ink md:inline">
                      {(user.fullName || user.email || 'Account').split(' ')[0]}
                    </span>
                    <ChevronDown
                      size={14}
                      className={`text-muted transition-transform max-sm:hidden ${open ? 'rotate-180' : ''}`}
                    />
                  </button>
                )}
                extraItems={close => (
                  <Link
                    href="/workspaces"
                    onClick={close}
                    className="mt-1 flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold text-ink transition hover:bg-slate-100"
                  >
                    <LayoutGrid size={14} /> All workspaces
                  </Link>
                )}
              />
            </div>
          </div>
        </div>
      </header>

      <div className="flex">
        <WorkspaceSidebar
          items={items}
          highlighted={highlighted}
          onSectionChange={onSectionChange}
        />

        <div
          // Room below and, where there is enough, beside the round button of the
          // messages, so that it never covers a button of the page.
          className={`min-w-0 flex-1 px-4 sm:px-8 sm:pt-8 lg:px-10 ${
            section === 'messages'
              ? 'max-sm:p-0 sm:pb-8'
              : `max-sm:pt-3 ${PHONE_ROOM_BELOW} ${isPersonal ? 'sm:pb-8' : 'sm:pb-24 lg:pr-20'}`
          }`}
        >
          <div className="mx-auto w-full max-w-[1600px]">
            <div
              key={section}
              aria-busy={navigating || undefined}
              // The page being left goes at once; the next one's outline is
              // below.
              hidden={navigating}
              className="animate-[fadeIn_200ms_ease-out]"
            >
              {(section === 'members' || section === 'settings') && (
                <h1 className="phone-title mb-4 text-ink sm:hidden">
                  {sectionLabel(section)}
                </h1>
              )}
              {section !== 'messages' && <PushPrompt userId={user.id} />}
              {children}
            </div>
            {navigating && <PageSkeleton label="Opening page" />}
          </div>
        </div>
      </div>

      <PhoneTabBar
        isPersonal={isPersonal}
        section={highlighted}
        onSectionChange={onSectionChange}
      />
    </div>
  )
}
