import { useSyncExternalStore } from 'react'
import { isAppleTouch, isInstalled } from '@/lib/alerts/device'
import {
  canInstall,
  isInstalling,
  subscribeToInstall,
} from '@/lib/alerts/install'

// How OnTask can be installed here. 'offered': the browser can ask.
// 'installing': it asked, and the device is at it. 'apple' and
// 'by-menu': only the person can, so they are told how. 'unknown': not in the
// browser yet.
export type InstallState =
  'installed' | 'installing' | 'offered' | 'apple' | 'by-menu' | 'unknown'

function installState(): InstallState {
  if (isInstalled()) return 'installed'
  if (isInstalling()) return 'installing'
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
