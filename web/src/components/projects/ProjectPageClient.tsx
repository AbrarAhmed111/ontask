'use client'

import { useEffect, useMemo, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import {
  ArrowLeft,
  FolderKanban,
  MessageSquare,
  MessagesSquare,
  Pencil,
  Trash2,
} from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import {
  HealthBadge,
  PrivateBadge,
  StatusBadge,
} from '@/components/projects/ProjectBadges'
import { ProjectApprovals } from '@/components/projects/ProjectApprovals'
import { ProjectClients } from '@/components/projects/ProjectClients'
import { ProjectFiles } from '@/components/projects/ProjectFiles'
import { ProjectFormModal } from '@/components/projects/ProjectFormModal'
import { ProjectGoals } from '@/components/projects/ProjectGoals'
import { ProjectPeople } from '@/components/projects/ProjectPeople'
import { ProjectPosts } from '@/components/projects/ProjectPosts'
import { ProgressLine, StatTile } from '@/components/projects/ProjectProgress'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { MoreMenu } from '@/components/ui/MoreMenu'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import {
  useProjectClients,
  useProjectPosts,
  useProjectTasks,
} from '@/hooks/useProjectDetail'
import { useProjects } from '@/hooks/useProjects'
import { useWorkspaceGoals } from '@/hooks/useWorkspaceGoals'
import { useWorkspaceResources } from '@/hooks/useWorkspaceResources'
import { accessErrorMessage } from '@/lib/access'
import { createClient } from '@/lib/supabase/client'
import { formatDay, workspaceToday } from '@/lib/dailyUpdates'
import {
  STATUS_LABELS,
  describeDeadline,
  isOver,
  projectRights,
  sumProgress,
  timeGone,
  workloadOf,
} from '@/lib/projects/projects'
import { isPastDue } from '@/lib/tasks/planning'
import { formatHM } from '@/lib/time'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { showDeletedToast } from '@/lib/trash'
import { workspacePath } from '@/lib/workspaces'
import type { ProjectStatus } from '@/types/workspace'

const STATUS_OPTIONS = (Object.keys(STATUS_LABELS) as ProjectStatus[]).map(
  value => ({ value, label: STATUS_LABELS[value] }),
)

// One project in full: how far it is, what is said about it, who is on it, who
// follows it from outside, and its files.
export function ProjectPageClient({ projectId }: { projectId: string }) {
  const openPage = useOpenPage()
  const {
    workspaceId,
    workspace,
    user,
    members,
    role,
    can,
    isPersonal,
    clientInvitations,
    inviteByEmail,
    cancelInvitation,
  } = useWorkspaceDetail()
  const list = useProjects(workspaceId, user)
  const goals = useWorkspaceGoals(workspaceId, user)
  const files = useWorkspaceResources(workspaceId, user)
  const feed = useProjectPosts(projectId, user)
  const clients = useProjectClients(projectId, user)
  const [editing, setEditing] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [openingChat, setOpeningChat] = useState(false)

  const project = list.projects.find(item => item.id === projectId)
  const progress = useMemo(
    () => list.progress.filter(goal => goal.projectId === projectId),
    [list.progress, projectId],
  )
  const on = useMemo(
    () => list.members.filter(member => member.projectId === projectId),
    [list.members, projectId],
  )
  // From the Goals rather than the progress, so a Goal just added counts.
  const goalIds = useMemo(
    () =>
      goals.goals
        .filter(goal => goal.projectId === projectId)
        .map(goal => goal.id),
    [goals.goals, projectId],
  )
  const tasks = useProjectTasks(
    workspaceId,
    goalIds,
    list.progress,
    goals.ready,
  )

  useEffect(() => {
    if (goals.error) showErrorToast(goals.error)
  }, [goals.error])

  // The layout leads away from here; nothing to show meanwhile.
  if (isPersonal || !workspace) return null
  const base = workspacePath(workspace)
  const back = (
    <Link
      href={`${base}/projects`}
      // On a phone the bar above leads back.
      className="mb-4 inline-flex min-h-6 items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink max-sm:hidden"
    >
      <ArrowLeft size={13} /> Projects
    </Link>
  )

  if (!project)
    return (
      <div>
        {back}
        {!list.ready ? (
          <div className="space-y-4">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        ) : list.error ? (
          <ErrorBanner>{list.error}</ErrorBanner>
        ) : (
          <EmptyState
            icon={FolderKanban}
            size="lg"
            title="This project isn’t here"
          >
            It was deleted, or it is private and you are not on it.
          </EmptyState>
        )}
      </div>
    )

  const timeZone = workspace.timezone
  const now = Date.now()
  const today = workspaceToday(timeZone, new Date(now))
  const rights = projectRights({
    project,
    members: on,
    userId: user.id,
    role,
    can,
  })
  const onIt = on.some(member => member.userId === user.id)
  // Made the first time somebody opens it.
  const openConversation = async () => {
    setOpeningChat(true)
    const { data, error } = await createClient().rpc(
      'open_project_conversation',
      { p_project_id: projectId },
    )
    setOpeningChat(false)
    if (error || typeof data !== 'string')
      showErrorToast(
        accessErrorMessage(error, "Couldn't open the conversation."),
      )
    else openPage(`${base}/messages?c=${data}`)
  }
  const sum = sumProgress(progress)
  const deadline = describeDeadline(project, today)
  const gone = timeGone(project, today)
  const workload =
    tasks && workloadOf(tasks, task => isPastDue(task, timeZone, now))
  const dates = [
    project.startOn && `Starts ${formatDay(project.startOn)}`,
    project.dueOn && `Due ${formatDay(project.dueOn)}`,
    project.status === 'completed' &&
      project.completedAt &&
      `Completed ${formatDay(project.completedAt.slice(0, 10))}`,
  ].filter(Boolean)

  return (
    <div>
      {back}
      {list.error && <ErrorBanner className="mb-4">{list.error}</ErrorBanner>}
      <section className="rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1 basis-72">
            <div className="flex flex-wrap items-center gap-1.5">
              {!rights.manage && <StatusBadge status={project.status} />}
              {!isOver(project) && <HealthBadge health={project.health} />}
              {project.isPrivate && <PrivateBadge />}
              {project.clientName && (
                <span className="text-xs text-muted">
                  For {project.clientName}
                </span>
              )}
            </div>
            <h1 className="mt-2 break-words text-xl font-bold tracking-tight text-ink">
              {project.name}
            </h1>
            {dates.length > 0 && (
              <p className="mt-1 text-xs text-muted">{dates.join(' · ')}</p>
            )}
            {project.description && (
              <p className="mt-3 max-w-3xl whitespace-pre-wrap break-words text-sm leading-6 text-ink">
                {project.description}
              </p>
            )}
          </div>
          {(rights.manage || rights.remove || onIt) && (
            <div className="flex flex-wrap items-center gap-2">
              {(rights.manage || onIt) && (
                <Button
                  variant="secondary"
                  disabled={openingChat}
                  onClick={() => void openConversation()}
                >
                  <MessagesSquare size={13} /> Conversation
                </Button>
              )}
              {rights.manage && (
                <SelectMenu
                  label="Status"
                  size="sm"
                  className="w-32 max-sm:w-28"
                  value={project.status}
                  options={STATUS_OPTIONS}
                  onChange={status =>
                    void list.update(projectId, { status }).then(result => {
                      if (!result.success) showErrorToast(result.error)
                    })
                  }
                />
              )}
              <MoreMenu
                label="More about this project"
                className="border border-line"
                items={[
                  ...(rights.manage
                    ? [
                        {
                          label: 'Edit project',
                          icon: Pencil,
                          onClick: () => setEditing(true),
                        },
                      ]
                    : []),
                  ...(rights.remove
                    ? [
                        {
                          label: 'Delete project',
                          icon: Trash2,
                          isDanger: true,
                          onClick: () => setDeleting(true),
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}
        </div>

        <div className="mt-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <span className="text-xs font-semibold text-muted">Progress</span>
            <span className="text-sm font-extrabold tabular-nums text-ink">
              {sum.percent}%
            </span>
          </div>
          <ProgressLine
            label="Project progress"
            percent={sum.percent}
            timeGone={gone}
          />
          {gone !== null && (
            <p className="mt-2 text-detail text-muted">
              {gone}% of the time has gone.
            </p>
          )}
        </div>
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          <StatTile label="Tasks done" value={`${sum.done} of ${sum.total}`} />
          <StatTile
            label="Overdue"
            value={sum.overdue}
            alert={sum.overdue > 0}
          />
          <StatTile
            label="Blocked"
            value={sum.blocked}
            alert={sum.blocked > 0}
          />
          <StatTile label="Time worked" value={formatHM(sum.workedSeconds)} />
          <StatTile
            label="Deadline"
            value={deadline?.text ?? (project.dueOn ? 'Finished' : 'None set')}
            alert={deadline?.late}
          />
        </div>
      </section>

      <div className="mt-6 grid items-start gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="space-y-6">
          <ProjectGoals
            projectId={projectId}
            base={base}
            store={goals}
            progress={progress}
            canManageGoals={can('manage_goals')}
            today={today}
          />
          <ProjectApprovals
            projectId={projectId}
            userId={user.id}
            mayAsk={rights.manage || onIt}
            mayTakeBackAny={rights.manage}
            hasClients={clients.clients.length > 0}
          />
          <SettingsCard icon={MessageSquare} title="Updates">
            <div className="p-5">
              <ProjectPosts
                feed={feed}
                userId={user.id}
                members={members}
                mayComment
                mayUpdate={rights.contribute}
                mayHide
                mayDeleteAny={rights.deletePosts}
                draftFor={workspace?.aiEnabled ? projectId : undefined}
                health={project.health}
              />
            </div>
          </SettingsCard>
        </div>
        <div className="space-y-6">
          <ProjectPeople
            projectId={projectId}
            on={on}
            members={members}
            workload={workload}
            userId={user.id}
            manage={rights.manage}
            setMember={list.setMember}
            removeMember={list.removeMember}
          />
          <ProjectClients
            projectName={project.name}
            people={clients}
            pending={clientInvitations.filter(
              invitation =>
                invitation.projectId === projectId &&
                invitation.status === 'pending',
            )}
            mayInvite={rights.inviteClients}
            onInvite={(email, message, access) =>
              inviteByEmail(email, message, 'member', { projectId, access })
            }
            onCancel={id =>
              void cancelInvitation(id).then(result => {
                if (result.success) showSuccessToast('Invitation cancelled.')
                else
                  showErrorToast(
                    result.error || "Couldn't cancel the invitation.",
                  )
              })
            }
          />
          <ProjectFiles
            projectId={projectId}
            store={files}
            userId={user.id}
            mayAdd={rights.contribute}
            mayDeleteAny={can('delete_others_work')}
            seenByClients={clients.clients.some(client =>
              client.access.includes('files'),
            )}
          />
        </div>
      </div>

      {editing && (
        <ProjectFormModal
          project={project}
          onSave={values => list.update(projectId, values)}
          onClose={() => setEditing(false)}
        />
      )}
      {deleting && (
        <ConfirmModal
          title="Delete this project?"
          message="Its updates and comments are deleted and its clients lose access. Its Goals, tasks and files stay in the workspace. You can bring it back for 30 days, in Settings."
          confirmLabel="Delete project"
          onConfirm={() => {
            setDeleting(false)
            void list.remove(projectId).then(result => {
              if (result.success) {
                showDeletedToast('Project deleted.', projectId)
                openPage(`${base}/projects`)
              } else showErrorToast(result.error)
            })
          }}
          onClose={() => setDeleting(false)}
        />
      )}
    </div>
  )
}
