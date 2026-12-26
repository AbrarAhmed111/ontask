'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import { BellRing, X } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useIsPhone } from '@/hooks/useIsPhone'
import {
  type PushSupport,
  isInstalled,
  pushIsOn,
  pushSupport,
  subscribeToPush,
  turnPushOn,
} from '@/lib/alerts/device'
import { STARTING } from '@/lib/startScreen'
import { browserPermission } from '@/lib/browserNotifications'
import { showErrorToast } from '@/lib/toast'

const HIDDEN_KEY = 'ontask-push-prompt-hidden-v1'
const ASKED_KEY = 'ontask-push-asked-v1'
// Long enough for the page to be seen before something covers it.
const ASK_AFTER_MS = 1500

function remembers(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === 'true'
  } catch {
    // Storage is blocked: it asks each time.
    return false
  }
}

function remember(key: string) {
  try {
    window.localStorage.setItem(key, 'true')
  } catch {
    // Forgotten after this visit.
  }
}

export const offersPush = (device: {
  installed: boolean
  phone: boolean
  support: PushSupport
  permission: string
  hidden: boolean
}) =>
  (device.installed || device.phone) &&
  device.support === 'ready' &&
  device.permission !== 'denied' &&
  !device.hidden

// An app that was installed, or is open on a phone, is expected to alert, but no
// browser lets it before somebody clicked. A phone asks once in a sheet; after
// that only the row in the page is left, until it is hidden too. Settings keeps
// the switch for whoever says no here.
export function PushPrompt({ userId }: { userId: string }) {
  // Not known before the page is in the browser.
  const [offered, setOffered] = useState(false)
  const [asking, setAsking] = useState(false)
  const [busy, setBusy] = useState(false)
  const isPhone = useIsPhone()
  const isOn = useSyncExternalStore(
    subscribeToPush,
    () => pushIsOn(userId),
    () => true,
  )
  useEffect(() => {
    setOffered(
      offersPush({
        installed: isInstalled(),
        phone: isPhone,
        support: pushSupport(),
        permission: browserPermission(),
        hidden: remembers(HIDDEN_KEY),
      }),
    )
  }, [isPhone])

  const asks = offered && isPhone && !isOn
  useEffect(() => {
    if (!asks || remembers(ASKED_KEY)) return
    // Never on top of a dialog, a tour or the start screen: it waits for them.
    const timer = setInterval(() => {
      if (document.querySelector(`[role="dialog"], [${STARTING}]`)) return
      clearInterval(timer)
      setAsking(true)
    }, ASK_AFTER_MS)
    return () => clearInterval(timer)
  }, [asks])

  if (!offered || isOn) return null

  const hide = () => {
    remember(HIDDEN_KEY)
    setOffered(false)
  }
  const closeSheet = () => {
    remember(ASKED_KEY)
    setAsking(false)
  }
  const turnOn = async () => {
    setBusy(true)
    const result = await turnPushOn(userId)
    setBusy(false)
    if (result === 'failed') {
      showErrorToast("Couldn't turn on notifications. Try again.")
      return
    }
    closeSheet()
    if (result === 'blocked' && browserPermission() === 'denied')
      setOffered(false)
  }

  const sheet = asking && isPhone && (
    <Modal title="Turn on notifications" onClose={closeSheet}>
      <div className="grid justify-items-center gap-3 text-center">
        <span className="grid h-14 w-14 place-items-center rounded-2xl bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]">
          <BellRing size={26} />
        </span>
        <p className="max-w-xs text-[15px] leading-6 text-muted">
          Messages, tasks and reminders reach you on this phone, even while
          OnTask is closed.
        </p>
      </div>
      <div className="mt-6 grid gap-2">
        <Button disabled={busy} onClick={() => void turnOn()}>
          Turn on notifications
        </Button>
        <Button variant="ghost" disabled={busy} onClick={closeSheet}>
          Not now
        </Button>
      </div>
    </Modal>
  )

  return (
    <>
      {sheet}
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
    </>
  )
}
