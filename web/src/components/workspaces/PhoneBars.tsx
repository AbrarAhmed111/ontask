'use client'

import { useEffect, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { usePathname } from 'next/navigation'
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Home,
  LayoutGrid,
  Lock,
  Menu,
  Plus,
} from 'lucide-react'
import { useChatContext } from '@/components/messages/ChatContext'
import { BottomSheet } from '@/components/ui/DropdownPanel'
import { Skeleton } from '@/components/ui/Skeleton'
import { CreateWorkspaceModal } from '@/components/workspaces/CreateWorkspaceModal'
import type { AuthUser } from '@/hooks/useAuth'
import { useWorkspaces } from '@/hooks/useWorkspaces'
import { unreadMessages } from '@/lib/messages/messages'
import { TourAnchor, tourAnchor } from '@/lib/tourAnchors'
import {
  WorkspaceSection,
  phoneTabsOf,
  sectionIcon,
  sectionLabel,
} from '@/lib/workspaceSections'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'
import { PERSONAL_WORKSPACE_PATH, workspacePath } from '@/lib/workspaces'

// The bars of a workspace on a phone (below `sm`). Wider screens have the
// header and the sidebar of WorkspaceShell.

const TAB_TOURS: Partial<Record<WorkspaceSection, TourAnchor>> = {
  overview: 'page-overview',
  more: 'settings',
}
const TAB_ICONS: Partial<Record<WorkspaceSection, typeof Home>> = {
  overview: Home,
  more: Menu,
}
const tabLabel = (id: WorkspaceSection) =>
  id === 'overview' ? 'Home' : sectionLabel(id)

export function PhoneTabBar({
  isPersonal,
  section,
  onSectionChange,
}: {
  isPersonal: boolean
  section: WorkspaceSection
  onSectionChange: (section: WorkspaceSection) => void
}) {
  const base = (usePathname() ?? '').split('/').slice(0, 3).join('/')
  const chat = useChatContext()
  const unread = chat ? unreadMessages(chat.conversations) : 0
  const tabs = phoneTabsOf(isPersonal)
  // A page without a tab is under More.
  const active = tabs.includes(section) ? section : 'more'

  const tab = (id: WorkspaceSection) => {
    const Icon = TAB_ICONS[id] ?? sectionIcon(id)
    const isActive = id === active
    const waiting = id === 'messages' ? unread : 0
    const tour = TAB_TOURS[id]
    return (
      <button
        key={id}
        type="button"
        {...(tour && tourAnchor(tour))}
        aria-current={isActive ? 'page' : undefined}
        aria-label={
          waiting > 0 ? `${tabLabel(id)}, ${waiting} unread` : undefined
        }
        onClick={() => {
          // The tab of the page that is open goes back to its top.
          if (id === section) window.scrollTo({ top: 0, behavior: 'smooth' })
          else onSectionChange(id)
        }}
        className={`relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 pt-1 text-detail ${
          isActive
            ? 'font-bold text-[var(--ws-accent,#375b4b)]'
            : 'font-semibold text-muted'
        }`}
      >
        <span className="relative flex">
          <Icon size={24} />
          {waiting > 0 && (
            <span
              key={waiting}
              className="absolute -right-2.5 -top-1 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-coral px-1 text-detail font-bold text-on-accent motion-safe:animate-[badgePop_260ms_ease-out]"
            >
              {waiting > 99 ? '99+' : waiting}
            </span>
          )}
        </span>
        {tabLabel(id)}
      </button>
    )
  }

  return (
    <nav
      aria-label="Pages"
      data-phone-bar
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line/70 bg-panel/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-xl print:hidden sm:hidden"
    >
      <div className="flex h-[54px] items-stretch px-1">
        {tabs.slice(0, 2).map(tab)}
        <div className="grid flex-1 place-items-center">
          <Link
            href={`${base}/tasks?new`}
            prefetch
            aria-label="New task"
            className="grid h-11 w-12 place-items-center rounded-2xl bg-[var(--ws-accent,#375b4b)] text-on-accent shadow-sm transition active:scale-95"
          >
            <Plus size={26} />
          </Link>
        </div>
        {tabs.slice(2).map(tab)}
      </div>
    </nav>
  )
}

// Whether the title of the page has gone up under the bar.
function useTitleGone(): boolean {
  const [gone, setGone] = useState(false)
  useEffect(() => {
    const onScroll = () => setGone(window.scrollY > 48)
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])
  return gone
}

// The start of the top bar: which workspace this is and the way to another, or
// Back on a page that is under More. Once the title of the page has scrolled
// away its name is here.
export function PhoneBarStart({
  user,
  workspaceId,
  name,
  isPersonal,
  section,
  onSectionChange,
}: {
  user: AuthUser
  workspaceId: string
  // Undefined while it is not known yet.
  name: string | undefined
  isPersonal: boolean
  section: WorkspaceSection
  onSectionChange: (section: WorkspaceSection) => void
}) {
  const [open, setOpen] = useState(false)
  const titleGone = useTitleGone()
  const isUnderMore = !phoneTabsOf(isPersonal).includes(section)
  // One project or the like: back to the list it is in, not past it.
  const list = usePathname()?.match(/^(\/workspaces\/[^/]+\/projects)\/./)?.[1]

  if (isUnderMore)
    return (
      <div className="flex min-w-0 flex-1 items-center sm:hidden">
        {list ? (
          <Link
            href={list}
            className="flex h-11 shrink-0 items-center pr-2 text-[17px] text-[var(--ws-accent,#375b4b)]"
          >
            <ChevronLeft size={26} /> {sectionLabel(section)}
          </Link>
        ) : (
          <button
            type="button"
            onClick={() => onSectionChange('more')}
            className="flex h-11 shrink-0 items-center pr-2 text-[17px] text-[var(--ws-accent,#375b4b)]"
          >
            <ChevronLeft size={26} /> More
          </button>
        )}
        {titleGone && !list && (
          <span
            aria-hidden
            className="min-w-0 truncate text-[17px] font-bold text-ink animate-[fadeIn_160ms_ease-out]"
          >
            {tabLabel(section)}
          </span>
        )}
      </div>
    )

  return (
    <div className="min-w-0 flex-1 sm:hidden">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`${name ?? 'Workspace'}, switch workspace`}
        onClick={() => setOpen(true)}
        className="flex h-11 max-w-full items-center gap-2 pl-1 pr-2 text-left"
      >
        <WorkspaceMark name={name} isPersonal={isPersonal} />
        {name ? (
          <span
            key={String(titleGone)}
            className="min-w-0 truncate text-[17px] font-bold capitalize text-ink animate-[fadeIn_160ms_ease-out]"
          >
            {titleGone ? tabLabel(section) : isPersonal ? 'Personal' : name}
          </span>
        ) : (
          <Skeleton className="h-4 w-28" />
        )}
        <ChevronDown size={16} className="shrink-0 text-muted" />
      </button>
      {open && (
        <WorkspaceSwitcher
          user={user}
          currentId={workspaceId}
          isPersonal={isPersonal}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  )
}

// A workspace's first letter on its colour, or a lock for the personal one.
function WorkspaceMark({
  name,
  isPersonal,
  color = 'var(--ws-accent,#375b4b)',
  className = 'h-7 w-7 rounded-lg text-sm',
}: {
  name: string | undefined
  isPersonal: boolean
  color?: string
  className?: string
}) {
  return (
    <span
      aria-hidden
      style={{ backgroundColor: color }}
      className={`grid shrink-0 place-items-center font-bold uppercase text-on-accent ${className}`}
    >
      {isPersonal ? <Lock size={14} /> : name?.trim().charAt(0)}
    </span>
  )
}

const ROW =
  'flex min-h-[60px] w-full items-center gap-3 px-4 py-2 text-left active:bg-slate-100'

// Reads the list of workspaces only while it is open.
function WorkspaceSwitcher({
  user,
  currentId,
  isPersonal,
  onClose,
}: {
  user: AuthUser
  currentId: string
  isPersonal: boolean
  onClose: () => void
}) {
  const { workspaces, memberCounts, ready, createWorkspace } =
    useWorkspaces(user)
  const [creating, setCreating] = useState(false)

  if (creating)
    return <CreateWorkspaceModal onCreate={createWorkspace} onClose={onClose} />
  return (
    <BottomSheet label="Workspaces" onClose={onClose}>
      <h2 className="px-1 pb-3 text-[22px] font-extrabold tracking-tight text-ink">
        Workspaces
      </h2>
      <div className="divide-y divide-line/70 overflow-hidden rounded-2xl border border-line">
        <Link
          href={`${PERSONAL_WORKSPACE_PATH}/today`}
          onClick={onClose}
          aria-current={isPersonal || undefined}
          className={ROW}
        >
          <WorkspaceMark
            name={undefined}
            isPersonal
            color={getWorkspaceTheme(null).strong}
            className="h-9 w-9 rounded-[10px]"
          />
          <span className="min-w-0 flex-1">
            <span className="block text-base font-semibold text-ink">
              Personal
            </span>
            <span className="block text-sm text-muted">Only you</span>
          </span>
          {isPersonal && (
            <Check size={20} className="text-[var(--ws-accent,#375b4b)]" />
          )}
        </Link>
        {!ready && (
          <div className={ROW}>
            <Skeleton className="h-9 w-9 rounded-[10px]" />
            <Skeleton className="h-4 w-40" />
          </div>
        )}
        {ready &&
          workspaces.map(workspace => {
            const count = memberCounts[workspace.id] ?? 1
            const isCurrent = workspace.id === currentId
            return (
              <Link
                key={workspace.id}
                href={workspacePath(workspace)}
                onClick={onClose}
                aria-current={isCurrent || undefined}
                className={ROW}
              >
                <WorkspaceMark
                  name={workspace.name}
                  isPersonal={false}
                  color={getWorkspaceTheme(workspace.accent).strong}
                  className="h-9 w-9 rounded-[10px] text-base"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold text-ink">
                    {workspace.name}
                  </span>
                  <span className="block text-sm text-muted">
                    {count} {count === 1 ? 'member' : 'members'}
                  </span>
                </span>
                {isCurrent && (
                  <Check
                    size={20}
                    className="text-[var(--ws-accent,#375b4b)]"
                  />
                )}
              </Link>
            )
          })}
      </div>
      <div className="mt-3 divide-y divide-line/70 overflow-hidden rounded-2xl border border-line">
        <button type="button" onClick={() => setCreating(true)} className={ROW}>
          <Plus size={20} className="mx-2 text-[var(--ws-accent,#375b4b)]" />
          <span className="text-base font-semibold text-ink">
            New workspace
          </span>
        </button>
        <Link href="/workspaces" onClick={onClose} className={ROW}>
          <LayoutGrid
            size={20}
            className="mx-2 text-[var(--ws-accent,#375b4b)]"
          />
          <span className="flex-1 text-base font-semibold text-ink">
            All workspaces and invitations
          </span>
          <ChevronRight size={18} className="text-muted" />
        </Link>
      </div>
    </BottomSheet>
  )
}
