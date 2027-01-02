'use client'

import { ReactNode, useId, useState } from 'react'
import {
  ChevronDown,
  Edit3,
  LogOut,
  Mail,
  MessageSquare,
  ShieldCheck,
  Sparkles,
  Trash2,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { MoreMenu } from '@/components/ui/MoreMenu'
import { PageHeader } from '@/components/ui/PageHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { JobTitle } from '@/components/members/JobTitle'
import { MemberStatusLine } from '@/components/members/MemberStatusLine'
import { PersonButton } from '@/components/profile/ProfileContext'
import { MemberPresenceAvatar } from '@/components/workspaces/MemberPresenceAvatar'
import {
  PERMISSIONS,
  ROLE_LABELS,
  canManageMember,
  countExceptions,
  isAdminRole,
} from '@/lib/access'
import { formatDays, formatMinimum, formatRange } from '@/lib/availability'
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

const ICON_BUTTON =
  'grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink max-sm:h-11 max-sm:w-11'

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
    <div className="flex h-14 items-center gap-3 px-4">
      <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
      <Skeleton className="h-3 w-40" />
      <Skeleton className="ml-auto h-3 w-24" />
    </div>
  )
}

// One member on one line: who, what they do now and when they work. The rest
// opens below it.
function MemberRow({
  member,
  isMe,
  canManage,
  showsExceptions,
  online,
  session,
  activeTask,
  comment,
  onMessage,
  onSaveJobTitle,
  onEditAccess,
  onRemove,
  onEditAvailability,
}: {
  member: WorkspaceMember
  isMe: boolean
  canManage: boolean
  showsExceptions: boolean
  online: boolean
  session: WorkSession | undefined
  activeTask: WorkspaceTask | undefined
  comment: string | undefined
  onMessage: () => void
  onSaveJobTitle?: (title: string) => Promise<{ success: boolean }>
  onEditAccess?: () => void
  onRemove: () => void
  onEditAvailability: () => void
}) {
  const [isOpen, setIsOpen] = useState(false)
  const detailsId = useId()
  const name = member.fullName || member.email || 'Member'
  const canCorrect = isMe || canManage
  const exceptions = isMe || showsExceptions ? countExceptions(member) : 0
  const hours = formatRange(
    member.workingHoursStart ?? null,
    member.workingHoursEnd ?? null,
  )
  return (
    <div>
      <div className="grid min-h-14 grid-cols-[2.25rem_minmax(0,1fr)_auto] items-center gap-x-3 px-4 py-2 md:grid-cols-[2.25rem_minmax(0,1.2fr)_minmax(0,1.3fr)_9.5rem_6.75rem]">
        <PersonButton
          userId={member.userId}
          name={name}
          className="relative h-9 w-9 shrink-0 rounded-full max-md:col-start-1 max-md:row-start-1"
        >
          <MemberPresenceAvatar
            member={member}
            online={online}
            session={session}
            activeTask={activeTask}
            className="h-full w-full text-xs"
          />
        </PersonButton>
        <div className="min-w-0 max-md:col-start-2 max-md:row-start-1">
          <p className="flex min-w-0 items-center gap-2 text-sm font-semibold text-ink">
            <PersonButton
              userId={member.userId}
              name={name}
              className="min-h-6 min-w-0 truncate"
            >
              {name}
            </PersonButton>
            {isMe && (
              <span className="shrink-0 font-normal text-muted">(you)</span>
            )}
            {isAdminRole(member.role) && (
              <span className="shrink-0 rounded-full bg-[var(--ws-accent-soft,#e9f0ec)] px-2 py-0.5 text-detail font-semibold text-[var(--ws-accent,#375b4b)]">
                {ROLE_LABELS[member.role]}
              </span>
            )}
          </p>
          {member.jobTitle && (
            <p className="truncate text-xs text-muted">{member.jobTitle}</p>
          )}
        </div>
        <div className="min-w-0 max-md:col-span-2 max-md:col-start-2 max-md:row-start-2">
          <MemberStatusLine
            online={online}
            session={session}
            activeTask={activeTask}
            email={member.email}
            className="text-xs"
          />
        </div>
        <p className="truncate text-xs text-muted max-md:hidden">{hours}</p>
        <div className="flex shrink-0 justify-end max-md:col-start-3 max-md:row-start-1">
          {!isMe && (
            <button
              type="button"
              aria-label={`Write to ${name}`}
              title="Write a message"
              onClick={onMessage}
              className={ICON_BUTTON}
            >
              <MessageSquare size={15} />
            </button>
          )}
          {canManage && (
            <MoreMenu
              label={`Manage ${name}`}
              items={[
                ...(onEditAccess
                  ? [
                      {
                        label: 'Access',
                        icon: ShieldCheck,
                        onClick: onEditAccess,
                      },
                    ]
                  : []),
                {
                  label: 'Remove',
                  icon: UserMinus,
                  isDanger: true,
                  onClick: onRemove,
                },
              ]}
            />
          )}
          <button
            type="button"
            aria-label={`Details of ${name}`}
            aria-expanded={isOpen}
            aria-controls={isOpen ? detailsId : undefined}
            onClick={() => setIsOpen(!isOpen)}
            className={ICON_BUTTON}
          >
            <ChevronDown
              size={16}
              className={`transition-transform ${isOpen ? 'rotate-180' : ''}`}
            />
          </button>
        </div>
      </div>
      {isOpen && (
        <div
          id={detailsId}
          className="space-y-3 pb-4 pl-16 pr-4 text-xs max-sm:pl-4"
        >
          <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-ink">
            <dt className="text-muted">Role</dt>
            <dd>
              {ROLE_LABELS[member.role]}
              {exceptions > 0 && (
                <span
                  title={exceptionsInWords(member)}
                  className="ml-2 text-muted"
                >
                  {exceptions === 1
                    ? '1 exception'
                    : `${exceptions} exceptions`}
                </span>
              )}
            </dd>
            <dt className="text-muted">Job title</dt>
            <dd>
              <JobTitle
                member={member}
                isMe={isMe}
                onSave={canCorrect ? onSaveJobTitle : undefined}
              />
            </dd>
            <dt className="text-muted">Working</dt>
            <dd>
              {hours}
              <Detail>
                {formatDays(member.workingDays ?? [])}
                {member.workingTimezone ? ` · ${member.workingTimezone}` : ''}
              </Detail>
            </dd>
            <dt className="text-muted">Standup</dt>
            <dd>
              {formatRange(
                member.standupAvailabilityStart ?? null,
                member.standupAvailabilityEnd ?? null,
              )}
              <Detail>
                {formatDays(member.standupAvailabilityDays ?? [])}
              </Detail>
            </dd>
            <dt className="text-muted">Minimum</dt>
            <dd>{formatMinimum(member.minimumWorkingMinutes ?? null)}</dd>
          </dl>
          {comment && (
            <p className="inline-flex max-w-full items-start gap-1.5 rounded-lg bg-violet-50 px-2 py-1 text-violet-800">
              <Sparkles size={12} className="mt-0.5 shrink-0" />
              {comment}
            </p>
          )}
          {canCorrect && (
            <Button
              variant="secondary"
              aria-label={`Edit availability for ${name}`}
              onClick={onEditAvailability}
            >
              <Edit3 size={13} /> Edit availability
            </Button>
          )}
        </div>
      )}
    </div>
  )
}

const Detail = ({ children }: { children: ReactNode }) => (
  <span className="ml-2 text-muted">{children}</span>
)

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
      <PageHeader
        icon={Users}
        title="Members"
        description={
          ready
            ? `${members.length} ${members.length === 1 ? 'person' : 'people'} in this workspace`
            : undefined
        }
      >
        {canInvite && (
          <Button onClick={onInvite}>
            <UserPlus size={14} /> Invite
          </Button>
        )}
      </PageHeader>
      <div className="overflow-clip rounded-xl border border-line bg-panel">
        {error && <ErrorBanner variant="flush">{error}</ErrorBanner>}
        <div className="divide-y divide-line/70">
          {!ready ? (
            <>
              <MemberRowSkeleton />
              <MemberRowSkeleton />
              <MemberRowSkeleton />
            </>
          ) : (
            members.map(member => (
              <MemberRow
                key={member.id}
                member={member}
                isMe={member.userId === currentUserId}
                canManage={canManageMember(
                  { userId: currentUserId, role },
                  member,
                )}
                showsExceptions={isAdminRole(role)}
                online={onlineUserIds.has(member.userId)}
                session={workSessionsByUserId.get(member.userId)}
                activeTask={activeTasksByUserId.get(member.userId)}
                comment={latestComments?.get(member.userId)?.text}
                onMessage={() => onMessage(member)}
                onSaveJobTitle={
                  onSaveJobTitle && (title => onSaveJobTitle(member, title))
                }
                onEditAccess={onEditAccess && (() => onEditAccess(member))}
                onRemove={() => onRemoveMember(member)}
                onEditAvailability={() => onEditAvailability(member)}
              />
            ))
          )}
        </div>
      </div>

      {invitationsReady && visibleInvitations.length > 0 && (
        <div className="mt-6 rounded-xl border border-line bg-panel animate-[fadeIn_200ms_ease-out]">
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
                      <p className="mt-1 text-detail italic leading-5 text-coral">
                        &ldquo;{invitation.rejectionReason}&rdquo;
                      </p>
                    )}
                  </div>
                  <div className="flex shrink-0 items-center gap-2">
                    {invitation.role === 'admin' && (
                      <span className="text-tiny font-semibold text-muted">
                        as Admin
                      </span>
                    )}
                    <span
                      className={`rounded-full px-2 py-0.5 text-detail font-semibold capitalize ${INVITATION_STATUS_STYLE[invitation.status]}`}
                    >
                      {invitation.status}
                    </span>
                    {canChange && invitation.status === 'pending' && (
                      <button
                        type="button"
                        aria-label={`Cancel invitation to ${invitation.invitedEmail}`}
                        onClick={() => onCancelInvitation(invitation.id)}
                        className="grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-coral/10 hover:text-coral"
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
                        className="grid h-9 w-9 place-items-center rounded-lg text-muted transition hover:bg-coral/10 hover:text-coral"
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
        <div className="mt-6 flex items-center justify-between rounded-xl border border-line bg-panel px-5 py-4">
          <div>
            <p className="text-xs font-bold text-ink">Leave this workspace</p>
            <p className="mt-0.5 text-detail text-muted">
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
