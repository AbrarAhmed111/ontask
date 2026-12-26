import { useSyncExternalStore } from 'react'
import { isAppleTouch, isInstalled } from '@/lib/alerts/device'
import { canInstall, subscribeToInstall } from '@/lib/alerts/install'

// How OnTask can be installed here. 'offered': the browser can ask. 'apple' and
// 'by-menu': only the person can, so they are told how. 'unknown': not in the
// browser yet.
export type InstallState =
  'installed' | 'offered' | 'apple' | 'by-menu' | 'unknown'

function installState(): InstallState {
  if (isInstalled()) return 'installed'
  if (canInstall()) return 'offered'
  return isAppleTouch() ? 'apple' : 'by-menu'
}

export function useInstall(): InstallState {
  return useSyncExternalStore(
    subscribeToInstall,
    installState,
    () => 'unknown' as const,
  )
}
