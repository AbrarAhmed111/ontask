import { Link } from '@/components/navigation/Link'
import { FolderKanban } from 'lucide-react'
import { MessagesIcon } from '@/components/messages/MessagesIcon'
import { HealthBadge, StatusBadge } from '@/components/projects/ProjectBadges'
import { ProgressLine } from '@/components/projects/ProjectProgress'
import { PlaceTouchCard } from '@/components/workspaces/PlaceTouchCard'
import { UnreadBadge } from '@/components/workspaces/UnreadBadge'
import type { ClientProjectSummary } from '@/lib/projects/clientProject'
import { isOver, percentOf } from '@/lib/projects/projects'
import { getWorkspaceTheme, workspaceThemeVars } from '@/lib/workspaceThemes'

// A project somebody follows as a client, on the hub.
export function ClientProjectCard({
  project,
  unread,
  onMarkRead,
}: {
  project: ClientProjectSummary
  unread: number
  onMarkRead: () => void
}) {
  const percent = percentOf(project.done, project.total)
  return (
    <PlaceTouchCard
      name={project.name}
      unread={unread}
      onMarkRead={onMarkRead}
      pages={[
        {
          label: 'Open project',
          icon: <FolderKanban size={20} />,
          href: `/projects/${project.id}`,
        },
        {
          label: 'Messages',
          icon: <MessagesIcon size={20} />,
          href: `/projects/${project.id}/messages`,
        },
      ]}
    >
      <Link
        href={`/projects/${project.id}`}
        prefetch
        style={workspaceThemeVars(getWorkspaceTheme(project.accent))}
        className="flex flex-col rounded-2xl border border-line bg-panel p-5 shadow-sm transition hover:border-sage hover:shadow-md focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-sage/30 sm:p-6"
      >
        <span className="flex flex-wrap items-center gap-1.5">
          <StatusBadge status={project.status} />
          {!isOver(project) && <HealthBadge health={project.health} />}
          {unread > 0 && (
            <span className="ml-auto">
              <UnreadBadge count={unread} />
            </span>
          )}
        </span>
        <span className="mt-3 break-words text-sm font-bold text-ink">
          {project.name}
        </span>
        <span className="mt-0.5 truncate text-xs text-muted">
          by {project.workspaceName}
        </span>
        <span className="mt-5 flex items-center gap-3">
          <span className="flex-1">
            <ProgressLine
              label={`Progress of ${project.name}`}
              percent={percent}
              className="h-2"
            />
          </span>
          <span className="text-xs font-bold tabular-nums text-ink">
            {percent}%
          </span>
        </span>
      </Link>
    </PlaceTouchCard>
  )
}
