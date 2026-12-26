'use client'

import { WifiOff } from 'lucide-react'
import { useOffline } from '@/lib/offline/connection'

// Says so on every page: what is shown may be old, and saving does not work.
export function OfflineNotice() {
  const offline = useOffline()
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-4 max-sm:bottom-[var(--toast-bottom)] z-50 flex justify-center px-4"
    >
      {offline && (
        <p className="flex items-center gap-2 rounded-2xl border border-line bg-panel px-4 py-2.5 text-xs font-semibold text-ink shadow-xl">
          <WifiOff size={14} className="shrink-0 text-coral" aria-hidden />
          You’re offline. This is what was last loaded, and changes can’t be
          saved.
        </p>
      )}
    </div>
  )
}
