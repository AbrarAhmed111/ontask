'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { CirclePlus, FolderKanban } from 'lucide-react'
import { useOpenPage } from '@/hooks/useOpenPage'
import {
  HealthBadge,
  PrivateBadge,
  StatusBadge,
} from '@/components/projects/ProjectBadges'
import { ProgressLine } from '@/components/projects/ProjectProgress'
import { ProjectFormModal } from '@/components/projects/ProjectFormModal'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useProjects } from '@/hooks/useProjects'
import { useUrlChoice } from '@/hooks/useUrlChoice'
import { formatDay, workspaceToday } from '@/lib/dailyUpdates'
import {
  describeDeadline,
  isOver,
  sortProjects,
  sumProgress,
  timeGone,
} from '@/lib/projects/projects'
import { showSuccessToast } from '@/lib/toast'
import { workspacePath } from '@/lib/workspaces'
import type {
  GoalProgress,
  Project,
  ProjectMember,
  WorkspaceMember,
} from '@/types/workspace'

const SHOWN = [
  { id: 'open', label: 'Open' },
  { id: 'mine', label: 'Mine' },
  { id: 'done', label: 'Finished' },
] as const
type Shown = (typeof SHOWN)[number]['id']

const FACES = 5

function ProjectCard({
  project,
  href,
  progress,
  on,
  members,
  today,
}: {
  project: Project
  href: string
  progress: GoalProgress[]
  on: ProjectMember[]
  members: WorkspaceMember[]
  today: string
}) {
  const sum = sumProgress(progress)
  const deadline = describeDeadline(project, today)
  const people = on.flatMap(
    ({ userId }) => members.find(member => member.userId === userId) ?? [],
  )
  return (
    <Link
      href={href}
      className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm transition hover:border-sage hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sage/30"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <StatusBadge status={project.status} />
        {!isOver(project) && <HealthBadge health={project.health} />}
        {project.isPrivate && <PrivateBadge />}
      </div>
      <h2 className="mt-3 break-words text-sm font-bold text-ink">
        {project.name}
      </h2>
      {project.clientName && (
        <p className="mt-0.5 truncate text-xs text-muted">
          For {project.clientName}
        </p>
      )}
      <div className="mt-auto pt-5">
        <div className="mb-2 flex items-baseline justify-between gap-2 text-[11px] text-muted">
          <span>
            {sum.total === 0
              ? 'No tasks yet'
              : `${sum.done} of ${sum.total} tasks`}
            {sum.overdue > 0 && (
              <span className="font-semibold text-coral">
                {' '}
                · {sum.overdue} overdue
              </span>
            )}
          </span>
          <span className="text-xs font-bold tabular-nums text-ink">
            {sum.percent}%
          </span>
        </div>
        <ProgressLine
          label={`Progress of ${project.name}`}
          percent={sum.percent}
          timeGone={timeGone(project, today)}
          className="h-2"
        />
        <div className="mt-4 flex min-h-6 items-center justify-between gap-3">
          <div className="flex -space-x-1.5">
            {people.slice(0, FACES).map(person => (
              <Avatar
                key={person.userId}
                person={person}
                title={person.fullName || person.email || undefined}
                className="h-6 w-6 border-2 border-panel text-[9px]"
              />
            ))}
            {people.length > FACES && (
              <span className="grid h-6 place-items-center pl-3 text-[10px] font-semibold text-muted">
                +{people.length - FACES}
              </span>
            )}
          </div>
          {project.dueOn && (
            <span
              title={formatDay(project.dueOn)}
              className={`shrink-0 text-[11px] font-semibold ${deadline?.late ? 'text-coral' : 'text-muted'}`}
            >
              {deadline?.text ?? formatDay(project.dueOn)}
            </span>
          )}
        </div>
      </div>
    </Link>
  )
}

export function ProjectsPageClient() {
  const openPage = useOpenPage()
  const { workspaceId, workspace, user, members, can, isPersonal } =
    useWorkspaceDetail()
  const [shown, setShown] = useUrlChoice<Shown>('show', [
    'open',
    'mine',
    'done',
  ])
  const list = useProjects(workspaceId, user)
  const [creating, setCreating] = useState(false)
  const today = workspaceToday(workspace?.timezone ?? 'UTC', new Date())

  const onProject = useMemo(() => {
    const map = new Map<string, ProjectMember[]>()
    for (const member of list.members)
      map.set(member.projectId, [...(map.get(member.projectId) ?? []), member])
    return map
  }, [list.members])
  const progressOf = useMemo(() => {
    const map = new Map<string, GoalProgress[]>()
    for (const goal of list.progress)
      map.set(goal.projectId, [...(map.get(goal.projectId) ?? []), goal])
    return map
  }, [list.progress])

  const visible = sortProjects(list.projects).filter(project =>
    shown === 'done'
      ? isOver(project)
      : !isOver(project) &&
        (shown === 'open' ||
          onProject.get(project.id)?.some(m => m.userId === user.id)),
  )

  // The layout leads away from here; nothing to show meanwhile.
  if (isPersonal || !workspace) return null
  const base = `${workspacePath(workspace)}/projects`
  const mayCreate = can('manage_goals')

  return (
    <div>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="phone-title text-xl font-extrabold tracking-tight text-ink">
            Projects
          </h1>
          <p className="mt-1 text-xs text-muted">
            Goals that belong together, with their people, clients and updates.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <SegmentedControl
            label="Which projects"
            options={SHOWN}
            value={shown}
            onChange={setShown}
          />
          {mayCreate && (
            <Button onClick={() => setCreating(true)}>
              <CirclePlus size={15} /> New project
            </Button>
          )}
        </div>
      </div>

      {list.error && <ErrorBanner className="mb-4">{list.error}</ErrorBanner>}

      {!list.ready ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map(i => (
            <Skeleton key={i} className="h-48 rounded-2xl" />
          ))}
        </div>
      ) : visible.length > 0 ? (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map(project => (
            <ProjectCard
              key={project.id}
              project={project}
              href={`${base}/${project.id}`}
              progress={progressOf.get(project.id) ?? []}
              on={onProject.get(project.id) ?? []}
              members={members}
              today={today}
            />
          ))}
        </div>
      ) : (
        !list.error && (
          <EmptyState
            icon={FolderKanban}
            size="lg"
            title={
              shown === 'done'
                ? 'No finished projects'
                : shown === 'mine'
                  ? 'You are on no open project'
                  : 'No open projects'
            }
            action={
              shown === 'open' && mayCreate ? (
                <Button onClick={() => setCreating(true)}>
                  <CirclePlus size={14} /> New project
                </Button>
              ) : undefined
            }
          >
            {shown === 'open'
              ? 'A project groups Goals, shows how far they are together, and can be shared with a client.'
              : undefined}
          </EmptyState>
        )
      )}

      {creating && (
        <ProjectFormModal
          onSave={async values => {
            const result = await list.create(values)
            if (result.success) {
              showSuccessToast('Project created.')
              openPage(`${base}/${result.id}`)
            }
            return result
          }}
          onClose={() => setCreating(false)}
        />
      )}
    </div>
  )
}
