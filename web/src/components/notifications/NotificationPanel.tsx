'use client'

import { useRef, useState } from 'react'
import Link from 'next/link'
import {
  AlertTriangle,
  Bell,
  CalendarClock,
  Check,
  CheckCheck,
  CheckCircle2,
  ClipboardList,
  GitPullRequest,
  ListTodo,
  Lock,
  AtSign,
  OctagonAlert,
  UserRound,
  Users,
} from 'lucide-react'
import { SwipeRow } from '@/components/ui/SwipeRow'
import { useTopLayerPanel } from '@/hooks/useTopLayer'
import { timeAgo } from '@/lib/time'
import { getWorkspaceTheme } from '@/lib/workspaceThemes'
import {
  groupNotificationsByWorkspace,
  notificationAction,
  notificationBody,
  notificationHref,
} from '@/lib/workspaceNotifications'
import {
  NotificationCategory,
  NotificationFilter,
  filterNotifications,
  groupNotificationsByDay,
  notificationCategory,
} from '@/lib/notificationGroups'
import { NotificationWithWorkspace, WorkspaceType } from '@/types/workspace'

function WorkspaceIcon({ type, size }: { type: WorkspaceType; size: number }) {
  const Icon = type === 'personal' ? Lock : Users
  return <Icon size={size} className="shrink-0" />
}

const CATEGORY_ICON: Record<
  NotificationCategory,
  { icon: typeof Bell; className: string }
> = {
  task: { icon: ListTodo, className: 'bg-sky-50 text-sky-700' },
  done: { icon: CheckCircle2, className: 'bg-emerald-50 text-emerald-700' },
  blocker: { icon: OctagonAlert, className: 'bg-rose-50 text-rose-700' },
  people: { icon: UserRound, className: 'bg-indigo-50 text-indigo-700' },
  mention: { icon: AtSign, className: 'bg-violet-50 text-violet-700' },
  report: { icon: ClipboardList, className: 'bg-teal-50 text-teal-700' },
  code: { icon: GitPullRequest, className: 'bg-slate-100 text-slate-700' },
  event: { icon: CalendarClock, className: 'bg-amber-50 text-amber-700' },
  alert: { icon: AlertTriangle, className: 'bg-orange-50 text-orange-700' },
}

// The workspace a notification came from, in that workspace's own accent
// colour so it's recognisable at a glance.
function WorkspacePill({
  notification,
}: {
  notification: NotificationWithWorkspace
}) {
  const theme = getWorkspaceTheme(notification.workspaceAccent)
  return (
    <span
      style={{ backgroundColor: theme.soft, color: theme.strong }}
      className="inline-flex min-w-0 max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold"
    >
      <WorkspaceIcon type={notification.workspaceType} size={10} />
      <span className="truncate">{notification.workspaceName}</span>
    </span>
  )
}

function NotificationItem({
  notification,
  showWorkspace,
  onMarkRead,
  onNavigate,
}: {
  notification: NotificationWithWorkspace
  showWorkspace: boolean
  onMarkRead: (id: string) => void
  onNavigate: () => void
}) {
  const unread = !notification.readAt
  const body = notificationBody(notification)
  const action = notificationAction(notification)
  const category =
    CATEGORY_ICON[notificationCategory(notification.notificationType)]
  const Icon = category.icon
  return (
    <li
      className={`group relative animate-[slideInFade_260ms_ease-out] ${unread ? 'bg-[var(--ws-accent-soft,#e9f0ec)]/40' : ''}`}
    >
      <SwipeRow
        start={
          unread
            ? {
                label: 'Read',
                icon: <CheckCheck size={20} />,
                run: () => onMarkRead(notification.id),
              }
            : undefined
        }
      >
        <div className="max-sm:bg-panel">
          <div
            className={
              unread ? 'max-sm:bg-[var(--ws-accent-soft,#e9f0ec)]/40' : ''
            }
          >
            <Link
              href={notificationHref(notification)}
              onClick={() => {
                if (unread) onMarkRead(notification.id)
                onNavigate()
              }}
              className="block py-3 pl-3.5 pr-10 transition hover:bg-slate-50"
            >
              <div className="flex items-start gap-2.5">
                <span
                  className={`relative mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full ${category.className}`}
                  aria-hidden
                >
                  <Icon size={13} />
                  {unread && (
                    <span className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-coral ring-2 ring-panel" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p
                    className={`text-xs text-ink ${unread ? 'font-bold' : 'font-semibold'}`}
                  >
                    {notification.title}
                  </p>
                  {/* A blocker's body is the task, then its reason, one per line. */}
                  {body && (
                    <p className="mt-0.5 line-clamp-2 whitespace-pre-line break-words text-[11px] text-muted">
                      {body}
                    </p>
                  )}
                  <div className="mt-1.5 flex items-center gap-2">
                    {showWorkspace && (
                      <WorkspacePill notification={notification} />
                    )}
                    <p className="shrink-0 text-[10px] text-muted">
                      {timeAgo(notification.createdAt)}
                    </p>
                  </div>
                </div>
              </div>
            </Link>
            {/* A sibling of the main link, never inside it: links don't nest. */}
            {action && (
              <Link
                href={action.href}
                onClick={() => {
                  if (unread) onMarkRead(notification.id)
                  onNavigate()
                }}
                className="-mt-1.5 mb-2 ml-[48px] inline-block text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
              >
                {action.label}
              </Link>
            )}
          </div>
        </div>
      </SwipeRow>
      {unread && (
        <button
          type="button"
          onClick={() => onMarkRead(notification.id)}
          aria-label="Mark as read"
          title="Mark as read"
          className="absolute right-2.5 top-3 grid h-6 w-6 place-items-center rounded-full border border-line bg-surface text-muted opacity-0 transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink focus:opacity-100 group-hover:opacity-100 max-sm:hidden"
        >
          <Check size={12} />
        </button>
      )}
    </li>
  )
}

function ItemList({
  notifications,
  showWorkspace,
  onMarkRead,
  onNavigate,
}: {
  notifications: NotificationWithWorkspace[]
  showWorkspace: boolean
  onMarkRead: (id: string) => void
  onNavigate: () => void
}) {
  return (
    <ul className="divide-y divide-line/70">
      {notifications.map(notification => (
        <NotificationItem
          key={notification.id}
          notification={notification}
          showWorkspace={showWorkspace}
          onMarkRead={onMarkRead}
          onNavigate={onNavigate}
        />
      ))}
    </ul>
  )
}

// `groupByWorkspace` is the Personal Workspace's panel: notifications from
// several workspaces, grouped under each workspace's name, with the name
// repeated on every entry. A shared workspace's panel is one workspace, so it
// is grouped by day instead (Today, Yesterday, ...). Both can show everything
// or only what is unread.
export function NotificationPanel({
  inSheet = false,
  notifications,
  ready,
  unreadCount,
  groupByWorkspace,
  onMarkRead,
  onMarkAllRead,
  onNavigate,
}: {
  // On a phone: the sheet around it is the dialog, and scrolls.
  inSheet?: boolean
  notifications: NotificationWithWorkspace[]
  ready: boolean
  unreadCount: number
  groupByWorkspace: boolean
  onMarkRead: (id: string) => void
  onMarkAllRead: () => void
  onNavigate: () => void
}) {
  const [filter, setFilter] = useState<NotificationFilter>('all')
  const shown = filterNotifications(notifications, filter)
  const panel = useRef<HTMLDivElement>(null)
  useTopLayerPanel(panel, { align: 'right' })

  return (
    <div
      ref={inSheet ? undefined : panel}
      role={inSheet ? undefined : 'dialog'}
      aria-label={inSheet ? undefined : 'Notifications'}
      className={
        inSheet
          ? '-mx-3'
          : 'absolute right-0 z-50 mt-2 w-96 max-w-[calc(100vw-32px)] rounded-xl border border-line bg-panel shadow-xl animate-[fadeIn_150ms_ease-out]'
      }
    >
      <div className="flex items-center justify-between gap-3 border-b border-line/70 px-3.5 py-2.5">
        <div className="flex items-center gap-2">
          <p className="text-xs font-bold text-ink">Notifications</p>
          <div
            className="inline-flex rounded-md border border-line bg-surface/70 p-0.5"
            role="tablist"
          >
            {(['all', 'unread'] as const).map(option => (
              <button
                key={option}
                type="button"
                role="tab"
                aria-selected={filter === option}
                onClick={() => setFilter(option)}
                className={`rounded px-2 py-0.5 text-[10px] font-semibold transition ${
                  filter === option
                    ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {option === 'all'
                  ? 'All'
                  : `Unread${unreadCount > 0 ? ` (${unreadCount})` : ''}`}
              </button>
            ))}
          </div>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="flex items-center gap-1 text-[10px] font-semibold text-muted transition hover:text-ink"
          >
            <CheckCheck size={12} /> Mark all read
          </button>
        )}
      </div>
      <div
        className={
          inSheet
            ? ''
            : 'max-h-[min(480px,70vh)] overflow-y-auto overscroll-contain'
        }
      >
        {shown.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <Bell size={18} className="mx-auto text-muted" />
            <p className="mt-2 text-[11px] text-muted">
              {!ready
                ? 'Loading notifications…'
                : filter === 'unread' && notifications.length > 0
                  ? 'Nothing unread. Nice!'
                  : 'You’re all caught up.'}
            </p>
          </div>
        ) : groupByWorkspace ? (
          groupNotificationsByWorkspace(shown).map(group => {
            const theme = getWorkspaceTheme(group.accent)
            return (
              <section key={group.workspaceId} aria-label={group.name}>
                <div className="sticky top-0 z-10 flex items-center gap-1.5 border-b border-line/70 bg-slate-50 px-3.5 py-1.5">
                  <span
                    style={{ color: theme.strong }}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] font-bold uppercase tracking-[0.12em]"
                  >
                    <WorkspaceIcon type={group.type} size={11} />
                    <span className="truncate">{group.name}</span>
                  </span>
                  {group.unreadCount > 0 && (
                    <span className="shrink-0 font-mono text-[9px] font-bold text-muted">
                      {group.unreadCount} new
                    </span>
                  )}
                </div>
                <div className="border-b border-line/70 last:border-b-0">
                  <ItemList
                    notifications={group.notifications}
                    showWorkspace
                    onMarkRead={onMarkRead}
                    onNavigate={onNavigate}
                  />
                </div>
              </section>
            )
          })
        ) : (
          groupNotificationsByDay(shown).map(group => (
            <section key={group.label} aria-label={group.label}>
              <p className="sticky top-0 z-10 border-b border-line/70 bg-slate-50 px-3.5 py-1.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted">
                {group.label}
              </p>
              <ItemList
                notifications={group.notifications}
                showWorkspace={false}
                onMarkRead={onMarkRead}
                onNavigate={onNavigate}
              />
            </section>
          ))
        )}
      </div>
    </div>
  )
}
