'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { BellRing, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import {
  type PushSupport,
  isInstalled,
  pushIsOn,
  pushSupport,
  subscribeToPush,
  turnPushOn,
} from '@/lib/alerts/device'
import { browserPermission } from '@/lib/browserNotifications'
import { showErrorToast } from '@/lib/toast'

const HIDDEN_KEY = 'ontask-push-prompt-hidden-v1'

export const offersPush = (device: {
  installed: boolean
  support: PushSupport
  permission: string
  hidden: boolean
}) =>
  device.installed &&
  device.support === 'ready' &&
  device.permission !== 'denied' &&
  !device.hidden

// An app that was installed is expected to alert, but no browser lets it before
// somebody clicked. Settings keeps the switch for whoever says no here.
export function PushPrompt({ userId }: { userId: string }) {
  // Not known before the page is in the browser.
  const [offered, setOffered] = useState(false)
  const [busy, setBusy] = useState(false)
  const isOn = useSyncExternalStore(
    subscribeToPush,
    () => pushIsOn(userId),
    () => true,
  )
  useEffect(() => {
    let hidden = false
    try {
      hidden = window.localStorage.getItem(HIDDEN_KEY) === 'true'
    } catch {
      // Storage is blocked: it asks each time.
    }
    setOffered(
      offersPush({
        installed: isInstalled(),
        support: pushSupport(),
        permission: browserPermission(),
        hidden,
      }),
    )
  }, [])

  if (!offered || isOn) return null

  const hide = () => {
    try {
      window.localStorage.setItem(HIDDEN_KEY, 'true')
    } catch {
      // Hidden for this visit only.
    }
    setOffered(false)
  }
  const turnOn = async () => {
    setBusy(true)
    const result = await turnPushOn(userId)
    setBusy(false)
    if (result === 'failed')
      showErrorToast("Couldn't turn on notifications. Try again.")
    if (result === 'blocked' && browserPermission() === 'denied')
      setOffered(false)
  }

  return (
    <section
      aria-label="Turn on notifications"
      className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface px-4 py-3"
    >
      <p className="flex min-w-0 flex-1 basis-56 items-start gap-2 text-xs leading-5 text-muted">
        <BellRing
          size={15}
          className="mt-0.5 shrink-0 text-[var(--ws-accent,#375b4b)]"
        />
        <span>
          <span className="font-semibold text-ink">
            Turn on notifications on this device.
          </span>{' '}
          Messages, tasks and reminders reach you while OnTask is closed.
        </span>
      </p>
      <div className="flex shrink-0 items-center gap-1">
        <Button disabled={busy} onClick={() => void turnOn()}>
          Turn on
        </Button>
        <button
          type="button"
          aria-label="Not now"
          onClick={hide}
          className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
    </section>
  )
}
