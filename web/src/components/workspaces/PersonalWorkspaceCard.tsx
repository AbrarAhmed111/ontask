'use client'

import { Link } from '@/components/navigation/Link'
import {
  ArrowRight,
  ListChecks,
  Lock,
  Settings2,
  SquareKanban,
  Sun,
  UserRound,
} from 'lucide-react'
import { PlaceTouchCard } from '@/components/workspaces/PlaceTouchCard'
import { UnreadBadge } from '@/components/workspaces/UnreadBadge'
import { useIsPhone } from '@/hooks/useIsPhone'
import {
  PERSONAL_WORKSPACE_NAME,
  PERSONAL_WORKSPACE_PATH,
} from '@/lib/workspaces'

// The hub's fixed entry for the user's own private workspace. Deliberately
// not a WorkspaceCard: a personal workspace has no member count or
// description, exactly one exists per user, and it should read as "yours" —
// visually distinct from the shared workspaces listed beneath it.
export function PersonalWorkspaceCard({
  unread,
  onMarkRead,
}: {
  // Of its own; what the shared workspaces have is on their cards.
  unread: number
  onMarkRead: () => void
}) {
  const isPhone = useIsPhone()
  return (
    <PlaceTouchCard
      name={PERSONAL_WORKSPACE_NAME}
      unread={unread}
      onMarkRead={onMarkRead}
      pages={[
        {
          label: 'Today',
          icon: <Sun size={20} />,
          href: `${PERSONAL_WORKSPACE_PATH}/today`,
        },
        {
          label: 'All my tasks',
          icon: <ListChecks size={20} />,
          href: `${PERSONAL_WORKSPACE_PATH}/my-work`,
        },
        {
          label: 'Tasks',
          icon: <SquareKanban size={20} />,
          href: `${PERSONAL_WORKSPACE_PATH}/tasks`,
        },
        {
          label: 'Settings',
          icon: <Settings2 size={20} />,
          href: `${PERSONAL_WORKSPACE_PATH}/settings`,
        },
      ]}
    >
      <Link
        prefetch
        // The first tab of a phone.
        href={
          isPhone ? `${PERSONAL_WORKSPACE_PATH}/today` : PERSONAL_WORKSPACE_PATH
        }
        className="group flex flex-col gap-5 rounded-2xl border border-brand bg-brand p-5 text-white shadow-sm transition duration-300 hover:-translate-y-0.5 hover:shadow-md sm:flex-row sm:items-center sm:justify-between sm:p-6"
      >
        <div className="flex items-start gap-4">
          <span className="grid h-11 w-11 shrink-0 place-items-center rounded-xl bg-white/15">
            <UserRound size={22} />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-bold tracking-tight">
                {PERSONAL_WORKSPACE_NAME}
              </h2>
              <UnreadBadge count={unread} />
            </div>
            <p className="mt-1 flex items-center gap-1.5 text-xs font-semibold text-white/80">
              <Lock size={12} className="shrink-0" /> Private &bull; Only you
            </p>
            <p className="mt-2 text-detail leading-5 text-white/65">
              Goals &middot; Tasks &middot; Time &middot; Progress &middot; AI
              Reports
            </p>
          </div>
        </div>
        <span className="inline-flex shrink-0 items-center justify-center gap-1.5 self-start rounded-lg bg-white px-3.5 py-2.5 text-xs font-semibold text-[#375b4b] transition group-hover:bg-white/90 sm:self-auto">
          Open Workspace <ArrowRight size={14} />
        </span>
      </Link>
    </PlaceTouchCard>
  )
}
