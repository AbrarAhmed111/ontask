'use client'

import { useState } from 'react'
import { Link } from '@/components/navigation/Link'
import {
  ArrowLeft,
  ChevronDown,
  FolderKanban,
  FolderOpen,
  MessageSquare,
  Target,
  Users,
} from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { WorkspacePageShell } from '@/components/layout/WorkspacePageShell'
import { ClientChat, ClientInboxLink } from '@/components/messages/ClientChat'
import { HealthBadge, StatusBadge } from '@/components/projects/ProjectBadges'
import { ProjectApprovals } from '@/components/projects/ProjectApprovals'
import { FileList } from '@/components/projects/ProjectFiles'
import { ProjectPosts } from '@/components/projects/ProjectPosts'
import { GoalLine, ProgressLine } from '@/components/projects/ProjectProgress'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import type { AuthUser } from '@/hooks/useAuth'
import { useClientProject } from '@/hooks/useClientProjects'
import { useProjectPosts } from '@/hooks/useProjectDetail'
import { formatDay } from '@/lib/dailyUpdates'
import type {
  ClientProject,
  ClientTaskState,
} from '@/lib/projects/clientProject'
import { isOver, percentOf } from '@/lib/projects/projects'
import type { SignedUrlGetter } from '@/lib/resources'
import { createClient } from '@/lib/supabase/client'
import { showErrorToast } from '@/lib/toast'
import { getWorkspaceTheme, workspaceThemeVars } from '@/lib/workspaceThemes'

const SIGNED_URL_SECONDS = 300

// The storage rule asks the same question as the page: is this a file of their
// project, and may they see files.
const getSignedUrl: SignedUrlGetter = async (path, options) => {
  const { data } = await createClient()
    .storage.from('workspace-resources')
    .createSignedUrl(
      path,
      SIGNED_URL_SECONDS,
      options?.download ? { download: options.download } : undefined,
    )
  return data?.signedUrl ?? null
}

export function ClientProjectPage({ projectId }: { projectId: string }) {
  return (
    <WorkspacePageShell>
      {({ user }) => (
        <ClientChat projectId={projectId} user={user}>
          <SharedProject projectId={projectId} user={user} />
        </ClientChat>
      )}
    </WorkspacePageShell>
  )
}

const STATE_STYLE: Record<ClientTaskState, string> = {
  'To do': 'text-muted',
  'In progress': 'text-[var(--ws-accent,#375b4b)]',
  Blocked: 'text-coral',
  Done: 'text-muted',
}

function ClientGoal({
  goal,
  seesTasks,
}: {
  goal: ClientProject['goals'][number]
  seesTasks: boolean
}) {
  const [open, setOpen] = useState(false)
  const canOpen = seesTasks && goal.tasks.length > 0
  return (
    <GoalLine
      name={
        canOpen ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen(current => !current)}
            className="flex max-w-full items-center gap-1.5 text-left hover:underline"
          >
            <ChevronDown
              size={13}
              className={`shrink-0 text-muted transition ${open ? '' : '-rotate-90'}`}
            />
            <span className="truncate">{goal.name}</span>
          </button>
        ) : (
          goal.name
        )
      }
      status={goal.status}
      total={goal.total}
      done={goal.done}
      detail={
        <>
          {goal.targetDate && goal.status === 'active' && (
            <span className="block">Due {formatDay(goal.targetDate)}</span>
          )}
          {open && (
            <span role="list" className="mt-2 block space-y-1.5">
              {goal.tasks.map(task => (
                <span
                  role="listitem"
                  key={task.id}
                  className={`flex items-baseline gap-3 text-xs ${task.under ? 'pl-5' : ''}`}
                >
                  <span
                    className={`min-w-0 flex-1 break-words ${task.state === 'Done' ? 'text-muted line-through' : 'text-ink'}`}
                  >
                    {task.title}
                    {task.assignee && (
                      <span className="ml-2 inline-block text-detail text-muted">
                        {task.assignee}
                      </span>
                    )}
                  </span>
                  {task.dueOn && task.state !== 'Done' && (
                    <span className="shrink-0 text-detail text-muted">
                      {formatDay(task.dueOn)}
                    </span>
                  )}
                  <span
                    className={`w-20 shrink-0 text-right text-detail font-semibold ${STATE_STYLE[task.state]}`}
                  >
                    {task.state}
                  </span>
                </span>
              ))}
            </span>
          )}
        </>
      }
    />
  )
}

function SharedProject({
  projectId,
  user,
}: {
  projectId: string
  user: AuthUser
}) {
  const openPage = useOpenPage()
  const { project, failed, leave } = useClientProject(projectId, user)
  const feed = useProjectPosts(projectId, user)
  const [leaving, setLeaving] = useState(false)

  const back = (
    <Link
      href="/workspaces"
      className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-muted hover:text-ink"
    >
      <ArrowLeft size={13} /> Your workspaces
    </Link>
  )
  if (!project)
    return (
      <div>
        {back}
        {failed ? (
          <ErrorBanner>
            Couldn&rsquo;t load the project. Check your connection and try
            again.
          </ErrorBanner>
        ) : project === null ? (
          <EmptyState
            icon={FolderKanban}
            size="lg"
            title="This project isn’t shared with you"
          >
            The link may be for another account, or your access was taken away.
          </EmptyState>
        ) : (
          <div className="space-y-4">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-64 rounded-2xl" />
          </div>
        )}
      </div>
    )

  const percent = percentOf(project.done, project.total)
  const dates = [
    project.startOn && `Starts ${formatDay(project.startOn)}`,
    project.dueOn && `Due ${formatDay(project.dueOn)}`,
    project.status === 'completed' &&
      project.completedAt &&
      `Completed ${formatDay(project.completedAt.slice(0, 10))}`,
  ].filter(Boolean)
  const aside = project.team !== null || project.files !== null

  return (
    <div style={workspaceThemeVars(getWorkspaceTheme(project.accent))}>
      {back}
      {failed && (
        <ErrorBanner className="mb-4">
          Couldn&rsquo;t refresh the project — you may be seeing an out-of-date
          page.
        </ErrorBanner>
      )}
      <section className="rounded-2xl border border-line bg-panel p-5 shadow-sm sm:p-6">
        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={project.status} />
          {!isOver(project) && <HealthBadge health={project.health} />}
          <span className="text-xs text-muted">by {project.workspaceName}</span>
          <ClientInboxLink />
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
        <div className="mt-6">
          <div className="mb-2 flex items-baseline justify-between gap-3">
            <span className="text-xs text-muted">
              {project.total === 0
                ? 'No tasks yet'
                : `${project.done} of ${project.total} tasks done`}
            </span>
            <span className="text-sm font-extrabold tabular-nums text-ink">
              {percent}%
            </span>
          </div>
          <ProgressLine label="Project progress" percent={percent} />
        </div>
      </section>

      <div
        className={`mt-6 grid items-start gap-6 ${aside ? 'lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]' : ''}`}
      >
        <div className="space-y-6">
          <ProjectApprovals projectId={projectId} userId={user.id} isClient />
          <SettingsCard icon={Target} title="Goals">
            {project.goals.length === 0 ? (
              <p className="px-5 py-8 text-center text-detail text-muted">
                Nothing planned yet.
              </p>
            ) : (
              <ul className="divide-y divide-line/70 px-5">
                {project.goals.map(goal => (
                  <ClientGoal
                    key={goal.id}
                    goal={goal}
                    seesTasks={project.seesTasks}
                  />
                ))}
              </ul>
            )}
          </SettingsCard>
          <SettingsCard icon={MessageSquare} title="Updates">
            <div className="p-5">
              <ProjectPosts
                feed={feed}
                userId={user.id}
                mayComment={project.access.includes('comment')}
              />
            </div>
          </SettingsCard>
        </div>
        {aside && (
          <div className="space-y-6">
            {project.team && (
              <SettingsCard icon={Users} title="Team">
                <ul className="divide-y divide-line/70 px-5">
                  {project.team.map((person, index) => (
                    <li key={index} className="flex items-center gap-3 py-3">
                      <Avatar
                        person={{
                          fullName: person.name,
                          avatarUrl: person.avatarUrl,
                        }}
                        className="h-8 w-8 shrink-0 text-xs"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-ink">
                          {person.name}
                        </p>
                        {(person.role || person.isLead) && (
                          <p className="truncate text-detail text-muted">
                            {[person.role, person.isLead && 'Lead']
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </li>
                  ))}
                  {project.team.length === 0 && (
                    <li className="py-6 text-center text-detail text-muted">
                      Nobody is on it yet.
                    </li>
                  )}
                </ul>
              </SettingsCard>
            )}
            {project.files && (
              <SettingsCard icon={FolderOpen} title="Files">
                {project.files.length === 0 ? (
                  <p className="px-5 py-6 text-center text-detail text-muted">
                    No files yet.
                  </p>
                ) : (
                  <FileList files={project.files} getSignedUrl={getSignedUrl} />
                )}
              </SettingsCard>
            )}
          </div>
        )}
      </div>

      <div className="mt-10 text-center">
        <Button variant="ghost" onClick={() => setLeaving(true)}>
          Stop following this project
        </Button>
      </div>
      {leaving && (
        <ConfirmModal
          title="Stop following this project?"
          message="You lose access to it. The team can invite you again."
          confirmLabel="Stop following"
          onConfirm={() => {
            setLeaving(false)
            void leave().then(result => {
              if (result.success) openPage('/workspaces')
              else showErrorToast(result.error)
            })
          }}
          onClose={() => setLeaving(false)}
        />
      )}
    </div>
  )
}
