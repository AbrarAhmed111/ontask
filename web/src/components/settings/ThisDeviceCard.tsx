'use client'

import { useState, useSyncExternalStore } from 'react'
import { BellRing, Download, Smartphone } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { PreferenceToggle } from '@/components/ui/PreferenceToggle'
import {
  type PushSupport,
  isAppleTouch,
  isInstalled,
  pushIsOn,
  pushSupport,
  subscribeToPush,
  turnPushOff,
  turnPushOn,
} from '@/lib/alerts/device'
import {
  askToInstall,
  canInstall,
  subscribeToInstall,
} from '@/lib/alerts/install'
import {
  type BrowserPermission,
  browserPermission,
} from '@/lib/browserNotifications'
import { showErrorToast } from '@/lib/toast'

export type InstallState = 'installed' | 'offered' | 'apple' | 'by-menu'

const INSTALL_TEXT: Record<InstallState, string> = {
  installed: 'Installed. You are using it as an app.',
  offered: 'With its own icon and window, on this phone or computer.',
  apple: 'In Safari, tap Share, then Add to Home Screen.',
  'by-menu':
    'Look for “Install” or “Add to Home Screen” in your browser’s menu.',
}

function pushText(support: PushSupport, permission: BrowserPermission) {
  if (support === 'install-first')
    return 'On an iPhone or iPad this works once OnTask is on your Home Screen.'
  if (support === 'unsupported') return 'This browser can’t do this.'
  if (permission === 'denied')
    return 'Blocked in your browser’s site settings. Allow notifications for OnTask there to use this.'
  return 'Everything that reaches your bell, on this device, also while OnTask is closed.'
}

// The view, given what this device can do.
export function ThisDeviceView({
  install,
  onInstall,
  push,
  permission,
  pushOn,
  busy,
  onPushChange,
}: {
  install: InstallState
  onInstall: () => void
  push: PushSupport
  permission: BrowserPermission
  pushOn: boolean
  busy: boolean
  onPushChange: (on: boolean) => void
}) {
  return (
    <SettingsCard icon={Smartphone} title="This device">
      <div className="grid gap-2 px-5 py-4 lg:grid-cols-2">
        {push !== 'off-site' && (
          <PreferenceToggle
            icon={BellRing}
            title="Push notifications"
            description={pushText(push, permission)}
            checked={pushOn}
            disabled={busy || push !== 'ready' || permission === 'denied'}
            onChange={onPushChange}
          />
        )}
        <div className="flex items-start gap-3 rounded-xl border border-line p-3">
          <Download
            size={14}
            className="mt-0.5 shrink-0 text-[var(--ws-accent,#375b4b)]"
          />
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-ink">OnTask as an app</p>
            <p className="mt-1 text-[11px] leading-5 text-muted">
              {INSTALL_TEXT[install]}
            </p>
          </div>
          {install === 'offered' && (
            <Button variant="secondary" onClick={onInstall}>
              Install
            </Button>
          )}
        </div>
      </div>
    </SettingsCard>
  )
}

export function ThisDeviceCard({ userId }: { userId: string }) {
  const pushOn = useSyncExternalStore(
    subscribeToPush,
    () => pushIsOn(userId),
    () => false,
  )
  const offered = useSyncExternalStore(
    subscribeToInstall,
    canInstall,
    () => false,
  )
  const [permission, setPermission] =
    useState<BrowserPermission>(browserPermission)
  const [busy, setBusy] = useState(false)

  const changePush = async (on: boolean) => {
    setBusy(true)
    if (on) {
      const result = await turnPushOn(userId)
      if (result === 'failed')
        showErrorToast("Couldn't turn on push notifications. Try again.")
    } else await turnPushOff()
    setPermission(browserPermission())
    setBusy(false)
  }

  const install: InstallState = isInstalled()
    ? 'installed'
    : offered
      ? 'offered'
      : isAppleTouch()
        ? 'apple'
        : 'by-menu'

  return (
    <ThisDeviceView
      install={install}
      onInstall={() => void askToInstall()}
      push={pushSupport()}
      permission={permission}
      pushOn={pushOn && permission === 'granted'}
      busy={busy}
      onPushChange={on => void changePush(on)}
    />
  )
}
