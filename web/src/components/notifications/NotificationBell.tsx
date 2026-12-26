'use client'

import { useEffect, useMemo, useRef, useState } from 'react'
import { Bell } from 'lucide-react'
import { NotificationPanel } from '@/components/notifications/NotificationPanel'
import { BottomSheet } from '@/components/ui/DropdownPanel'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useNotifications } from '@/hooks/useNotifications'
import {
  notificationHref,
  notificationScopeFor,
} from '@/lib/workspaceNotifications'
import { isBeingRead } from '@/lib/messages/openConversation'
import { freshArrivals } from '@/lib/notificationGroups'
import { showNotificationToast } from '@/lib/toast'
import type { AuthUser } from '@/hooks/useAuth'

// Bell icon + unread badge — the same visual pattern already used for the
// pending-invitation count badge (Header.tsx's Shared-Workspaces button).
// Rendered only from WorkspaceShell, i.e. only inside a workspace: never on
// the /workspaces hub or the landing page. What it shows depends on where it is
// — a shared workspace's bell lists only that workspace's notifications; the
// Personal Workspace's lists its own plus every shared workspace's, each
// labelled with where it came from (see lib/workspaceNotifications.ts).
//
// A notification that arrives while you're looking at the page (and the panel
// is closed) also shows as a small clickable toast, and the bell wiggles --
// the badge alone was easy to miss. Desktop popups for a tab in the
// background stay with lib/browserNotifications.ts.
export function NotificationBell({
  user,
  workspaceId,
  isPersonal,
  className = 'border-line bg-surface/60 text-forest hover:border-forest',
}: {
  user: AuthUser
  // '' until a shared workspace has resolved from its slug.
  workspaceId: string
  isPersonal: boolean
  className?: string
}) {
  const [open, setOpen] = useState(false)
  const isPhone = useIsPhone()
  const [wiggle, setWiggle] = useState(false)
  const scope = useMemo(
    () => notificationScopeFor({ workspaceId, isPersonal }),
    [workspaceId, isPersonal],
  )
  const { notifications, ready, unreadCount, markRead, markAllRead } =
    useNotifications(user, scope)

  // Everything present at first load is "seen": only later arrivals toast.
  const seen = useRef<Set<string> | null>(null)
  useEffect(() => {
    if (!ready) return
    if (seen.current === null) {
      seen.current = new Set(notifications.map(n => n.id))
      return
    }
    const arrivals = freshArrivals(notifications, seen.current).filter(
      n => !isBeingRead(n.entityType, n.entityId),
    )
    for (const n of notifications) seen.current.add(n.id)
    if (arrivals.length === 0) return
    setWiggle(true)
    const visible =
      typeof document !== 'undefined' && document.visibilityState === 'visible'
    if (!open && visible) {
      // At most two at once; the rest wait in the panel.
      for (const n of arrivals.slice(0, 2)) {
        showNotificationToast({
          // The next message of a conversation takes the last one's place.
          id: (n.entityType === 'conversation' && n.entityId) || n.id,
          title: n.title,
          body: n.body,
          href: notificationHref(n),
          onOpen: () => markRead(n.id),
        })
      }
    }
  }, [notifications, ready, open, markRead])

  useEffect(() => {
    if (!wiggle) return
    const id = window.setTimeout(() => setWiggle(false), 900)
    return () => window.clearTimeout(id)
  }, [wiggle])

  useEffect(() => {
    if (!open) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  const panel = (
    <NotificationPanel
      inSheet={isPhone}
      notifications={notifications}
      ready={ready}
      unreadCount={unreadCount}
      groupByWorkspace={scope?.kind === 'personal'}
      onMarkRead={markRead}
      onMarkAllRead={markAllRead}
      onNavigate={() => setOpen(false)}
    />
  )

  return (
    <div className="relative">
      <button
        type="button"
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : 'Notifications'
        }
        aria-expanded={open}
        onClick={() => setOpen(current => !current)}
        className={`relative grid h-9 w-9 place-items-center rounded-lg border transition ${className}`}
      >
        <Bell
          size={17}
          className={
            wiggle ? 'origin-top animate-[bellRing_0.9s_ease-in-out]' : ''
          }
        />
        {unreadCount > 0 && (
          <span className="absolute -right-1 -top-1 max-sm:right-0.5 max-sm:top-0.5 grid h-4 min-w-4 place-items-center rounded-full bg-coral px-1 font-mono text-[9px] font-bold text-on-accent">
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>
      {open && isPhone && (
        <BottomSheet label="Notifications" onClose={() => setOpen(false)}>
          {panel}
        </BottomSheet>
      )}
      {open && !isPhone && (
        <>
          <button
            type="button"
            aria-hidden
            tabIndex={-1}
            className="fixed inset-0 z-40 cursor-default"
            onClick={() => setOpen(false)}
          />
          {panel}
        </>
      )}
    </div>
  )
}
