'use client'

import { useEffect, useState, useSyncExternalStore } from 'react'
import {
  getRealtimeHealth,
  subscribeRealtimeHealth,
} from '@/lib/realtime/connectionStatus'
import { useOffline } from '@/lib/offline/connection'

// Waiting this long before showing it keeps a blip of a second or two (a
// channel re-joining on its own) from flashing a notice.
const SHOW_AFTER_MS = 2000

// Says so when live updates are down. The lists still re-read when the
// connection comes back (see lib/realtime/onResync), so nothing is lost; the
// notice only tells people why a change they expect is not showing yet.
export function RealtimeHealthNotice() {
  const health = useSyncExternalStore(
    subscribeRealtimeHealth,
    getRealtimeHealth,
    () => 'live' as const,
  )
  const offline = useOffline()
  const [visible, setVisible] = useState(false)

  useEffect(() => {
    if (health === 'live') return
    const id = window.setTimeout(() => setVisible(true), SHOW_AFTER_MS)
    return () => {
      window.clearTimeout(id)
      setVisible(false)
    }
  }, [health])

  // Offline has its own notice.
  if (health !== 'reconnecting' || !visible || offline) return null
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed bottom-4 max-sm:bottom-[var(--toast-bottom)] max-sm:w-max max-sm:max-w-[calc(100vw-2rem)] left-1/2 z-40 -translate-x-1/2 rounded-full border border-line bg-paper px-3 py-1.5 text-xs text-ink/70 shadow"
    >
      Reconnecting… changes may show with a short delay.
    </div>
  )
}
