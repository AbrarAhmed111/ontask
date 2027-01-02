'use client'

import { Link } from '@/components/navigation/Link'
import toast from 'react-hot-toast'
import { AlertTriangle, Bell, Check } from 'lucide-react'
import { ACCESS_LOST } from '@/lib/access'

// Custom-rendered toasts styled to match the app's own card language
// (rounded-2xl panel, forest/coral accents) rather than react-hot-toast's
// plain default bubble — still flows through the same <Toaster/> mounted in
// the root layout, so position/stacking/dismiss timing all just work.
// `id`: toasts with the same id replace each other instead of stacking -- for
// a message that can be raised more than once for one event (an outcome read
// from the URL, which several renders can see before it is removed).
type ToastOptions = { id?: string }

let lastSuccess: string | undefined

export function showSuccessToast(
  message: string,
  {
    id,
    action,
  }: ToastOptions & { action?: { label: string; run: () => void } } = {},
) {
  lastSuccess = toast.custom(
    t => (
      <div
        className={`flex items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-3.5 shadow-xl ${t.visible ? 'animate-[fadeIn_180ms_ease-out]' : 'opacity-0'}`}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-forest text-on-accent">
          <Check size={15} />
        </span>
        <p className="min-w-0 break-words text-xs font-semibold text-ink">
          {message}
        </p>
        {action && (
          <button
            type="button"
            onClick={() => {
              toast.dismiss(t.id)
              action.run()
            }}
            className="-my-2 -mr-2 min-h-11 shrink-0 rounded-lg px-3 text-[15px] font-bold text-[var(--ws-accent,#375b4b)]"
          >
            {action.label}
          </button>
        )}
      </div>
    ),
    { duration: action ? 6000 : 4000, id },
  )
}

// A notification that just arrived while the panel is closed and the tab is in
// view: its title (and first body line), clickable to where it leads.
export function showNotificationToast({
  id,
  title,
  body,
  href,
  onOpen,
}: {
  id: string
  title: string
  body?: string | null
  href: string
  onOpen: () => void
}) {
  toast.custom(
    t => (
      <Link
        href={href}
        onClick={() => {
          toast.dismiss(t.id)
          onOpen()
        }}
        className={`flex max-w-sm items-start gap-3 rounded-2xl border border-line bg-panel px-4 py-3.5 text-left shadow-xl transition hover:border-[var(--ws-accent,#375b4b)] ${t.visible ? 'animate-[fadeIn_180ms_ease-out]' : 'opacity-0'}`}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-[var(--ws-accent,#375b4b)] text-on-accent">
          <Bell size={15} />
        </span>
        <span className="min-w-0">
          <span className="block text-xs font-bold text-ink">{title}</span>
          {body && (
            <span className="mt-0.5 line-clamp-2 block text-detail text-muted">
              {body.split('\n')[0]}
            </span>
          )}
        </span>
      </Link>
    ),
    { duration: 6000, id: `notification-${id}` },
  )
}

export function showErrorToast(message: string, { id }: ToastOptions = {}) {
  // Most changes say they are done before the database has answered. When it
  // refuses, "Goal created." must not stay beside the refusal.
  if (message === ACCESS_LOST && lastSuccess) toast.dismiss(lastSuccess)
  toast.custom(
    t => (
      <div
        className={`flex items-center gap-3 rounded-2xl border border-coral/20 bg-panel px-4 py-3.5 shadow-xl ${t.visible ? 'animate-[fadeIn_180ms_ease-out]' : 'opacity-0'}`}
      >
        <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-coral text-on-accent">
          <AlertTriangle size={15} />
        </span>
        <p className="text-xs font-semibold text-ink">{message}</p>
      </div>
    ),
    { duration: 5000, id },
  )
}
