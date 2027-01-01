import { CSSProperties } from 'react'
import Link from 'next/link'
import {
  ArrowRight,
  LayoutDashboard,
  Settings2,
  SquareKanban,
  Users,
} from 'lucide-react'
import { MessagesIcon } from '@/components/messages/MessagesIcon'
import { PlaceTouchCard } from '@/components/workspaces/PlaceTouchCard'
import { UnreadBadge } from '@/components/workspaces/UnreadBadge'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'
import { workspacePath } from '@/lib/workspaces'
import { Workspace } from '@/types/workspace'

export function WorkspaceCard({
  workspace,
  memberCount,
  unread,
  onMarkRead,
}: {
  workspace: Workspace
  memberCount: number
  unread: number
  onMarkRead: () => void
}) {
  const theme = getWorkspaceTheme(workspace.accent)
  const path = workspacePath(workspace)

  return (
    <PlaceTouchCard
      name={workspace.name}
      unread={unread}
      onMarkRead={onMarkRead}
      pages={[
        {
          label: 'Open workspace',
          icon: <LayoutDashboard size={20} />,
          href: path,
        },
        {
          label: 'Tasks',
          icon: <SquareKanban size={20} />,
          href: `${path}/tasks`,
        },
        {
          label: 'Inbox',
          icon: <MessagesIcon size={20} />,
          href: `${path}/messages`,
        },
        {
          label: 'Members',
          icon: <Users size={20} />,
          href: `${path}/members`,
        },
        {
          label: 'Settings',
          icon: <Settings2 size={20} />,
          href: `${path}/settings`,
        },
      ]}
    >
      <Link
        href={path}
        // All of it, so that a tap opens it at once.
        prefetch
        style={{ '--card-accent': theme.strong } as CSSProperties}
        className="group flex flex-col justify-between overflow-hidden rounded-2xl border border-line bg-panel shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md"
      >
        <div
          style={{ backgroundColor: theme.strong }}
          className="h-1.5 w-full shrink-0"
        />
        <div className="flex flex-1 flex-col justify-between p-5 sm:p-6">
          <div>
            <div className="flex items-start justify-between gap-2">
              <h3 className="min-w-0 break-words text-sm font-bold tracking-tight text-ink">
                {workspace.name}
              </h3>
              <UnreadBadge count={unread} />
            </div>
            <p className="mt-1.5 line-clamp-2 text-xs leading-5 text-muted">
              {workspace.description || 'No description yet.'}
            </p>
          </div>
          <div className="mt-6 flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-muted">
              <Users size={13} />
              {memberCount} {memberCount === 1 ? 'member' : 'members'}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[var(--card-accent)] transition group-hover:text-coral">
              Open workspace <ArrowRight size={13} />
            </span>
          </div>
        </div>
      </Link>
    </PlaceTouchCard>
  )
}
