'use client'

import { useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { MessageSquare, Pencil } from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { JobTitle } from '@/components/members/JobTitle'
import { MemberStatusLine } from '@/components/members/MemberStatusLine'
import { STATE_LABELS } from '@/components/planning/PeopleOnTask'
import {
  EmailRow,
  ProfileSection,
  RoleBadge,
} from '@/components/profile/ProfileParts'
import { Button } from '@/components/ui/Button'
import { EditableLine } from '@/components/ui/EditableLine'
import { Modal } from '@/components/ui/Modal'
import { Skeleton } from '@/components/ui/Skeleton'
import { MemberAvailabilityModal } from '@/components/workspaces/MemberAvailabilityModal'
import { MyPhoto } from '@/components/profile/MyPhoto'
import { MemberPresenceAvatar } from '@/components/workspaces/MemberPresenceAvatar'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useMemberTasks } from '@/hooks/useMemberTasks'
import { useNow } from '@/hooks/useNow'
import { canManageMember } from '@/lib/access'
import { MY_NAME_MAX } from '@/lib/auth/myName'
import {
  formatDays,
  formatMinimum,
  formatRange,
  localTime,
} from '@/lib/availability'
import { describeDue } from '@/lib/tasks/planning'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { workspacePath } from '@/lib/workspaces'
import type {
  MemberAvailabilityPatch,
  WorkspaceMember,
} from '@/types/workspace'

const TASKS_SHOWN = 8

// Somebody in this workspace: who they are, how to reach them, when they work
// and what they are on. The same for oneself, where it can be changed.
export function MemberProfile({
  member,
  onClose,
}: {
  member: WorkspaceMember
  onClose: () => void
}) {
  const {
    workspace,
    user,
    role,
    onlineUserIds,
    workSessionsByUserId,
    activeTasksByUserId,
    updateJobTitle,
    updateMyName,
    updateMyPhoto,
    updateMemberAvailability,
  } = useWorkspaceDetail()
  const openPage = useOpenPage()
  const now = useNow(30_000)
  const [editingHours, setEditingHours] = useState(false)

  const isMe = member.userId === user.id
  const name = member.fullName || member.email || 'Member'
  const mayChange = isMe || canManageMember({ userId: user.id, role }, member)
  // Null until the database has job titles.
  const hasTeamAccess = Boolean(workspace?.memberPermissions)
  const online = onlineUserIds.has(member.userId)
  const session = workSessionsByUserId.get(member.userId)
  const activeTask = activeTasksByUserId.get(member.userId)
  const base = workspace ? workspacePath(workspace) : ''

  const said = async (
    saving: Promise<{ success: boolean; error?: string }>,
    done: string,
  ) => {
    const result = await saving
    if (result.success) showSuccessToast(done)
    else showErrorToast(result.error || "Couldn't save that. Try again.")
    return result
  }

  const time = localTime(member.workingTimezone, now)
  const facts: [string, string, string?][] = [
    ...(time
      ? [
          ['Local time', time, member.workingTimezone ?? ''] as [
            string,
            string,
            string,
          ],
        ]
      : []),
    [
      'Working hours',
      formatRange(
        member.workingHoursStart ?? null,
        member.workingHoursEnd ?? null,
      ),
      member.workingDays?.length ? formatDays(member.workingDays) : undefined,
    ],
    [
      'Standup',
      formatRange(
        member.standupAvailabilityStart ?? null,
        member.standupAvailabilityEnd ?? null,
      ),
      member.standupAvailabilityDays?.length
        ? formatDays(member.standupAvailabilityDays)
        : undefined,
    ],
    ['Minimum', formatMinimum(member.minimumWorkingMinutes ?? null)],
    [
      'Joined',
      new Date(member.joinedAt).toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
      }),
    ],
  ]

  return (
    <>
      <Modal side title={isMe ? 'My profile' : 'Profile'} onClose={onClose}>
        <div className="flex items-start gap-4">
          {isMe ? (
            <MyPhoto
              hasPhoto={Boolean(member.avatarUrl)}
              onSave={updateMyPhoto}
            >
              <MemberPresenceAvatar
                member={member}
                online={online}
                session={session}
                activeTask={activeTask}
                className="h-[72px] w-[72px] text-2xl"
              />
            </MyPhoto>
          ) : (
            <MemberPresenceAvatar
              member={member}
              online={online}
              session={session}
              activeTask={activeTask}
              className="h-[72px] w-[72px] text-2xl"
            />
          )}
          <div className="min-w-0 flex-1">
            <EditableLine
              value={member.fullName ?? ''}
              emptyText={isMe ? 'Add your name' : name}
              fieldLabel="Your name"
              buttonLabel="Change your name"
              maxLength={MY_NAME_MAX}
              isRequired
              className="text-lg font-bold tracking-tight text-ink"
              onSave={
                isMe
                  ? value => said(updateMyName(value), 'Name saved.')
                  : undefined
              }
            />
            <JobTitle
              member={member}
              isMe={isMe}
              className="mt-0.5 text-sm text-muted"
              onSave={
                hasTeamAccess && mayChange
                  ? title =>
                      said(updateJobTitle(member.id, title), 'Job title saved.')
                  : undefined
              }
            />
            <div className="mt-2 flex min-w-0 items-center gap-2">
              <RoleBadge role={member.role} />
              <MemberStatusLine
                online={online}
                session={session}
                activeTask={activeTask}
                className="min-w-0 text-detail"
              />
            </div>
          </div>
        </div>

        <ProfileSection title="Contact">
          {member.email ? (
            <EmailRow email={member.email} />
          ) : (
            <p className="text-xs text-muted">No email address.</p>
          )}
          {!isMe && (
            <Button
              variant="primary"
              className="mt-2.5 w-full justify-center"
              onClick={() => {
                onClose()
                openPage(`${base}/messages?with=${member.userId}`)
              }}
            >
              <MessageSquare size={14} /> Message
            </Button>
          )}
        </ProfileSection>

        <ProfileSection
          title="Work"
          action={
            mayChange && (
              <button
                type="button"
                aria-label={
                  isMe ? 'Change your hours' : `Change the hours of ${name}`
                }
                onClick={() => setEditingHours(true)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-detail font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-11"
              >
                <Pencil size={11} aria-hidden /> Change
              </button>
            )
          }
        >
          <dl className="divide-y divide-line/70 rounded-xl border border-line bg-surface px-3">
            {facts.map(([label, value, detail]) => (
              <div
                key={label}
                className="flex items-baseline justify-between gap-4 py-2.5 text-xs"
              >
                <dt className="shrink-0 text-muted">{label}</dt>
                <dd className="min-w-0 text-right font-semibold text-ink">
                  {value}
                  {detail && (
                    <span className="block text-detail font-normal text-muted">
                      {detail}
                    </span>
                  )}
                </dd>
              </div>
            ))}
          </dl>
        </ProfileSection>

        {workspace && (
          <OpenTasks
            workspaceId={workspace.id}
            userId={member.userId}
            href={`${base}/tasks`}
            timeZone={workspace.timezone}
            now={now}
            onFollow={onClose}
          />
        )}
      </Modal>
      {editingHours && (
        <MemberAvailabilityModal
          member={member}
          onSave={(id: string, patch: MemberAvailabilityPatch) =>
            said(updateMemberAvailability(id, patch), 'Hours saved.')
          }
          onClose={() => setEditingHours(false)}
        />
      )}
    </>
  )
}

function OpenTasks({
  workspaceId,
  userId,
  href,
  timeZone,
  now,
  onFollow,
}: {
  workspaceId: string
  userId: string
  href: string
  timeZone: string
  now: number
  onFollow: () => void
}) {
  const { tasks, failed } = useMemberTasks(workspaceId, userId)
  const [all, setAll] = useState(false)
  const shown = all ? tasks : tasks?.slice(0, TASKS_SHOWN)
  return (
    <ProfileSection
      title="Open tasks"
      action={
        tasks && (
          <span className="font-mono text-xs text-muted">{tasks.length}</span>
        )
      }
    >
      {!shown ? (
        failed ? (
          <p className="text-xs text-muted">
            Couldn&apos;t load the tasks. Close this and try again.
          </p>
        ) : (
          <div className="space-y-2">
            <Skeleton className="h-11 rounded-xl" />
            <Skeleton className="h-11 rounded-xl" />
          </div>
        )
      ) : shown.length === 0 ? (
        <p className="text-xs text-muted">Nothing open in this workspace.</p>
      ) : (
        <>
          <ul className="divide-y divide-line/70 overflow-hidden rounded-xl border border-line bg-surface">
            {shown.map(({ task, part, goalName }) => {
              const due = describeDue(task, timeZone, now)
              return (
                <li key={task.id}>
                  <Link
                    href={`${href}?task=${task.id}`}
                    onClick={onFollow}
                    className="flex items-center gap-3 px-3 py-2.5 transition hover:bg-slate-100"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold text-ink">
                        {task.name}
                      </span>
                      {goalName && (
                        <span className="block truncate text-detail text-muted">
                          {goalName}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-right text-detail text-muted">
                      {STATE_LABELS[part]}
                      {due && (
                        <span
                          className={`block ${due.tone === 'overdue' ? 'font-semibold text-coral' : ''}`}
                        >
                          {due.label}
                        </span>
                      )}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {tasks && tasks.length > shown.length && (
            <button
              type="button"
              onClick={() => setAll(true)}
              className="mt-2 text-detail font-semibold text-[var(--ws-accent,#375b4b)] hover:underline max-sm:min-h-11"
            >
              Show all {tasks.length}
            </button>
          )}
        </>
      )}
    </ProfileSection>
  )
}
