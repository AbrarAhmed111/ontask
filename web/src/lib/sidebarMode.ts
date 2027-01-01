import { useSyncExternalStore } from 'react'

// How the workspace sidebar shows. Like the appearance, it belongs to the
// person on this device, so it is the same in every workspace (see the
// persistence rules in lib/storage.ts).
//
//  expanded  -> icons and names, beside the page.
//  collapsed -> icons only.
//  hover     -> icons only, until the mouse or keyboard focus is in the
//               sidebar; then the names open over the page.
export type SidebarMode = 'expanded' | 'collapsed' | 'hover'

const SIDEBAR_KEY = 'ontask-sidebar-v1'
// Names beside the icons, until the person chooses otherwise. On a narrow window
// they would take too much of the page.
const WIDE_ENOUGH = 1024
const defaultMode = (): SidebarMode =>
  typeof window !== 'undefined' && window.innerWidth < WIDE_ENOUGH
    ? 'collapsed'
    : 'expanded'

function parseSidebarMode(value: string | null): SidebarMode {
  return value === 'expanded' || value === 'collapsed' || value === 'hover'
    ? value
    : defaultMode()
}

// The choice made on this page. Kept besides localStorage so the control still
// works where storage is blocked.
let chosen: SidebarMode | null = null
const listeners = new Set<() => void>()

export function getSidebarMode(): SidebarMode {
  if (chosen) return chosen
  try {
    return parseSidebarMode(window.localStorage.getItem(SIDEBAR_KEY))
  } catch {
    return defaultMode()
  }
}

export function setSidebarMode(next: SidebarMode) {
  chosen = next
  try {
    window.localStorage.setItem(SIDEBAR_KEY, next)
  } catch {
    // Storage is blocked or full: the choice lasts until the page closes.
  }
  listeners.forEach(listener => listener())
}

// Also hears a choice made in another tab. Returns the cleanup.
export function subscribeToSidebarMode(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key means the whole storage was cleared.
    if (event.key !== null && event.key !== SIDEBAR_KEY) return
    chosen = null
    listener()
  }
  listeners.add(listener)
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

export function useSidebarMode(): SidebarMode {
  return useSyncExternalStore(
    subscribeToSidebarMode,
    getSidebarMode,
    defaultMode,
  )
}
