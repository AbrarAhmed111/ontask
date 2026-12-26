import { useSyncExternalStore } from 'react'

// Whether this device has a connection. `onLine` can be true without one that
// works, never the other way round, so "offline" can be relied on.

export function isOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false
}

function subscribe(listener: () => void): () => void {
  window.addEventListener('online', listener)
  window.addEventListener('offline', listener)
  return () => {
    window.removeEventListener('online', listener)
    window.removeEventListener('offline', listener)
  }
}

export function useOffline(): boolean {
  return useSyncExternalStore(subscribe, isOffline, () => false)
}
