'use client'

import { ReactNode, useState } from 'react'
import { useNow } from '@/hooks/useNow'
import {
  CalendarDays,
  Clock,
  Edit3,
  LogOut,
  Mail,
  MessageSquare,
  MoreHorizontal,
  ShieldCheck,
  Sparkles,
  Timer,
  Trash2,
  UserMinus,
  UserPlus,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { JobTitle } from '@/components/members/JobTitle'
import { MemberPresenceAvatar } from '@/components/workspaces/MemberPresenceAvatar'
import {
  PERMISSIONS,
  ROLE_LABELS,
  canManageMember,
  countExceptions,
  isAdminRole,
} from '@/lib/access'
import {
  formatElapsedSeconds,
  resolveMemberPresenceStatus,
  workSessionActiveSeconds,
} from '@/lib/memberPresence'
import {
  WorkSession,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
  WorkspaceTask,
} from '@/types/workspace'

const THEMED_INVITATION_STATUS_STYLE =
  'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
const INVITATION_STATUS_STYLE: Record<string, string> = {
  pending: THEMED_INVITATION_STATUS_STYLE,
  accepted: THEMED_INVITATION_STATUS_STYLE,
  rejected: 'bg-coral/10 text-coral',
  expired: 'bg-slate-100 text-muted',
  cancelled: 'bg-slate-100 text-muted',
}

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatTime(value: string | null) {
  if (!value) return null
  const [hour = '0', minute = '0'] = value.split(':')
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(2024, 0, 1, Number(hour), Number(minute)))
}

function formatRange(start: string | null, end: string | null) {
  const formattedStart = formatTime(start)
  const formattedEnd = formatTime(end)
  if (!formattedStart || !formattedEnd) return 'Not set'
  return `${formattedStart} - ${formattedEnd}`
}

function formatDays(days: number[]) {
  if (days.length === 0) return 'Days not set'
  return days
    .map(day => DAY_LABELS[day])
    .filter(Boolean)
    .join(', ')
}

function formatMinimum(minutes: number | null) {
  if (minutes === null) return 'Not set'
  if (minutes === 0) return '0h/day'
  const hours = Math.floor(minutes / 60)
  const remainder = minutes % 60
  return remainder === 0 ? `${hours}h/day` : `${hours}h ${remainder}m/day`
}

// "..." on the row of somebody this person may change.
function MemberMenu({
  name,
  onAccess,
  onRemove,
}: {
  name: string
  onAccess?: () => void
  onRemove: () => void
}) {
  const [open, setOpen] = useState(false)
  const choose = (action: () => void) => () => {
    setOpen(false)
    action()
  }
  const item =
    'flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-xs font-semibold transition'
  return (
    <div className="relative">
      <button
        type="button"
        aria-label={`Manage ${name}`}
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
      >
        <MoreHorizontal size={15} />
      </button>
      {open && (
        <DropdownPanel onClose={() => setOpen(false)} className="w-40 p-1.5">
          {onAccess && (
            <button
              type="button"
              onClick={choose(onAccess)}
              className={`${item} text-ink hover:bg-slate-100`}
            >
              <ShieldCheck size={14} /> Access
            </button>
          )}
          <button
            type="button"
            onClick={choose(onRemove)}
            className={`${item} text-coral hover:bg-coral/10`}
          >
            <UserMinus size={14} /> Remove
          </button>
        </DropdownPanel>
      )}
    </div>
  )
}

function exceptionsInWords(member: WorkspaceMember): string {
  return PERMISSIONS.filter(({ key }) => key in (member.exceptions ?? {}))
    .map(
      ({ key, label }) =>
        `${label}: ${member.exceptions?.[key] ? 'on' : 'off'}`,
    )
    .join('\n')
}

function MemberRowSkeleton() {
  return (
    <div className="flex items-center gap-3 px-5 py-3.5">
      <Skeleton className="h-11 w-11 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-3 w-1/3" />
        <Skeleton className="mt-1.5 h-2.5 w-1/2" />
      </div>
      <Skeleton className="h-4 w-12 shrink-0 rounded-full" />
    </div>
  )
}

export function WorkspaceMembersSection({
  ready,
  error,
  members,
  currentUserId,
  onlineUserIds,
  workSessionsByUserId,
  activeTasksByUserId,
  role,
  canInvite,
  onMessage,
  onSaveJobTitle,
  onEditAccess,
  onRemoveMember,
  onEditAvailability,
  invitationsReady,
  invitations,
  onInvite,
  onCancelInvitation,
  onDeleteInvitation,
  onLeave,
  latestComments,
}: {
  // Each member's latest live AI comment, shown under their status.
  latestComments?: Map<string, { text: string }>
  ready: boolean
  error?: string | null
  members: WorkspaceMember[]
  currentUserId: string
  onlineUserIds: Set<string>
  workSessionsByUserId: Map<string, WorkSession>
  activeTasksByUserId: Map<string, WorkspaceTask>
  // The signed-in person's role; null until the server has confirmed it.
  role: WorkspaceRole | null
  canInvite: boolean
  // Opens the conversation with this member.
  onMessage: (member: WorkspaceMember) => void
  // Both omitted until the database has roles and job titles.
  onSaveJobTitle?: (
    member: WorkspaceMember,
    title: string,
  ) => Promise<{ success: boolean }>
  onEditAccess?: (member: WorkspaceMember) => void
  onRemoveMember: (member: WorkspaceMember) => void
  onEditAvailability: (member: WorkspaceMember) => void
  invitationsReady: boolean
  invitations: WorkspaceInvitation[]
  onInvite: () => void
  onCancelInvitation: (id: string) => void
  onDeleteInvitation: (id: string) => void
  onLeave: () => void
}) {
  // Every member can see who's still waiting to join — that's just "who's
  // been asked". Rejections (and the reason someone gave) are only the
  // business of those who invite people, so those statuses are filtered out
  // entirely for everyone else rather than just visually hidden.
  const visibleInvitations = canInvite
    ? invitations
    : invitations.filter(invitation => invitation.status === 'pending')

  return (
    <div>
      <div className="rounded-2xl border border-line bg-panel shadow-sm">
        <div className="flex items-center justify-between border-b border-line/70 px-5 py-4">
          <h2 className="text-sm font-bold tracking-tight text-ink">
            Members{' '}
            {ready && (
              <span className="font-mono text-xs font-normal text-muted">
                {members.length}
              </span>
            )}
          </h2>
          {canInvite && (
            <Button variant="secondary" onClick={onInvite}>
              <UserPlus size={14} /> Invite
            </Button>
          )}
        </div>
        {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}
        <div className="divide-y divide-line/70">
          {!ready ? (
            <>
              <MemberRowSkeleton />
              <MemberRowSkeleton />
              <MemberRowSkeleton />
            </>
          ) : (
            members.map(member => {
              const online = onlineUserIds.has(member.userId)
              const isMe = member.userId === currentUserId
              const name = member.fullName || member.email || 'Member'
              const canManage = canManageMember(
                { userId: currentUserId, role },
                member,
              )
              const canCorrect = isMe || canManage
              const exceptions =
                isMe || isAdminRole(role) ? countExceptions(member) : 0
              return (
                <div
                  key={member.id}
                  className="flex flex-col gap-3 px-5 py-3.5 sm:flex-row sm:items-start"
                >
                  <div className="flex min-w-0 flex-1 items-start gap-3">
                    <div className="relative h-11 w-11 shrink-0">
                      <MemberPresenceAvatar
                        member={member}
                        online={online}
                        session={workSessionsByUserId.get(member.userId)}
                        activeTask={activeTasksByUserId.get(member.userId)}
                        className="h-full w-full text-xs"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-xs font-bold text-ink">
                          {name}
                          {isMe && (
                            <span className="ml-1.5 font-normal text-muted">
                              (you)
                            </span>
                          )}
                        </p>
                        <span
                          className={`rounded-full px-2.5 py-1 font-mono text-[9px] uppercase ${isAdminRole(member.role) ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]' : 'bg-slate-100 text-muted'}`}
                        >
                          {ROLE_LABELS[member.role]}
                        </span>
                        {exceptions > 0 && (
                          <span
                            title={exceptionsInWords(member)}
                            className="text-[10px] font-semibold text-muted"
                          >
                            {exceptions === 1
                              ? '1 exception'
                              : `${exceptions} exceptions`}
                          </span>
                        )}
                      </div>
                      <JobTitle
                        member={member}
                        isMe={isMe}
                        onSave={
                          onSaveJobTitle && canCorrect
                            ? title => onSaveJobTitle(member, title)
                            : undefined
                        }
                      />
                      <MemberStatusLine
                        online={online}
                        session={workSessionsByUserId.get(member.userId)}
                        activeTask={activeTasksByUserId.get(member.userId)}
                        email={member.email}
                      />
                      {latestComments?.get(member.userId) && (
                        <p className="mt-1.5 inline-flex max-w-full items-start gap-1.5 rounded-lg bg-violet-50 px-2 py-1 text-[11px] font-semibold leading-4 text-violet-800 animate-[fadeIn_300ms_ease-out]">
                          <Sparkles size={11} className="mt-0.5 shrink-0" />
                          <span className="line-clamp-2">
                            {latestComments.get(member.userId)?.text}
                          </span>
                        </p>
                      )}
                      <div className="mt-3 grid gap-2 text-[11px] text-muted sm:grid-cols-3">
                        <AvailabilityItem
                          icon={<Clock size={13} />}
                          label="Working"
                          value={formatRange(
                            member.workingHoursStart ?? null,
                            member.workingHoursEnd ?? null,
                          )}
                          detail={
                            member.workingTimezone
                              ? `${formatDays(member.workingDays ?? [])} · ${member.workingTimezone}`
                              : formatDays(member.workingDays ?? [])
                          }
                        />
                        <AvailabilityItem
                          icon={<CalendarDays size={13} />}
                          label="Standup"
                          value={formatRange(
                            member.standupAvailabilityStart ?? null,
                            member.standupAvailabilityEnd ?? null,
                          )}
                          detail={formatDays(
                            member.standupAvailabilityDays ?? [],
                          )}
                        />
                        <AvailabilityItem
                          icon={<Timer size={13} />}
                          label="Minimum"
                          value={formatMinimum(
                            member.minimumWorkingMinutes ?? null,
                          )}
                        />
                      </div>
                    </div>
                  </div>
                  <div className="flex shrink-0 justify-end gap-1 sm:pt-0.5">
                    {!isMe && (
                      <button
                        type="button"
                        aria-label={`Write to ${name}`}
                        title="Write a message"
                        onClick={() => onMessage(member)}
                        className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
                      >
                        <MessageSquare size={15} />
                      </button>
                    )}
                    {canCorrect && (
                      <button
                        type="button"
                        aria-label={`Edit availability for ${name}`}
                        onClick={() => onEditAvailability(member)}
                        className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
                      >
                        <Edit3 size={15} />
                      </button>
                    )}
                    {canManage && (
                      <MemberMenu
                        name={name}
                        onAccess={onEditAccess && (() => onEditAccess(member))}
                        onRemove={() => onRemoveMember(member)}
                      />
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>

      {invitationsReady && visibleInvitations.length > 0 && (
        <div className="mt-6 rounded-2xl border border-line bg-panel shadow-sm animate-[fadeIn_200ms_ease-out]">
          <div className="border-b border-line/70 px-5 py-4">
            <h2 className="flex items-center gap-2 text-sm font-bold tracking-tight text-ink">
              <Mail size={15} /> Invitations
            </h2>
          </div>
          <div className="divide-y divide-line/70">
            {visibleInvitations.map(invitation => {
              // Inviting Admins, and taking that back, is the Owner's.
              const canChange =
                canInvite && (invitation.role !== 'admin' || role === 'owner')
              return (
                <div
                  key={invitation.id}
                  className="flex flex-col gap-2 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-ink">
                      {invitation.invitedEmail}
                    </p>
                    {canInvite && invitation.rejectionReason && (
                      <p className="mt-1 text-[11px] italic leading-5 text-coral">
                        &ldquo;{invitation.rejectionReason}&rdquo;
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {invitation.role === 'admin' && (
                      <span className="text-[10px] font-semibold text-muted">
                        as Admin
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2.5 py-1 font-mono text-[9px] uppercase ${INVITATION_STATUS_STYLE[invitation.status]}`}
                    >
                      {invitation.status}
                    </span>
                    {canChange && invitation.status === 'pending' && (
                      <button
                        type="button"
                        aria-label={`Cancel invitation to ${invitation.invitedEmail}`}
                        onClick={() => onCancelInvitation(invitation.id)}
                        className="rounded-lg p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral"
                      >
                        <X size={14} />
                      </button>
                    )}
                    {canChange && invitation.status !== 'pending' && (
                      <button
                        type="button"
                        aria-label={`Delete invitation record for ${invitation.invitedEmail}`}
                        title="Delete this record"
                        onClick={() => onDeleteInvitation(invitation.id)}
                        className="rounded-lg p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      )}

      {/* The Owner hands the workspace over first, in Settings. */}
      {ready && role && role !== 'owner' && (
        <div className="mt-6 flex items-center justify-between rounded-2xl border border-line bg-panel px-5 py-4">
          <div>
            <p className="text-xs font-bold text-ink">Leave this workspace</p>
            <p className="mt-0.5 text-[11px] text-muted">
              You&apos;ll lose access to its tasks and activity.
            </p>
          </div>
          <Button variant="danger" onClick={onLeave}>
            <LogOut size={14} /> Leave
          </Button>
        </div>
      )}
    </div>
  )
}

// What the member is doing right now, in words: the task they're on, a break
// and for how long, clocked in, or simply online/offline. Re-renders with the
// work-session and active-task data the layout already keeps live.
function MemberStatusLine({
  online,
  session,
  activeTask,
  email,
}: {
  online: boolean
  session?: WorkSession
  activeTask?: WorkspaceTask
  email: string | null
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
  return (
    <p className={`mt-0.5 truncate text-[10px] font-semibold ${tone}`}>
      {text}
    </p>
  )
}

function AvailabilityItem({
  icon,
  label,
  value,
  detail,
}: {
  icon: ReactNode
  label: string
  value: string
  detail?: string
}) {
  return (
    <div className="min-w-0 rounded-lg bg-paper/70 px-3 py-2">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase text-muted">
        {icon}
        {label}
      </div>
      <p className="mt-1 truncate font-semibold text-ink">{value}</p>
      {detail && <p className="mt-0.5 truncate text-[10px]">{detail}</p>}
    </div>
  )
}
