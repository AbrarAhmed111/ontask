'use client'

import { useEffect } from 'react'
import { usePathname, useRouter } from 'next/navigation'
import { clearAlerts, refreshAlerts } from '@/lib/alerts/badge'
import { syncPush } from '@/lib/alerts/device'
import { watchInstallPrompt } from '@/lib/alerts/install'
import { watchKeyboard } from '@/lib/keyboard'
import { navigationStarted } from '@/lib/navigation/pending'
import { openWithin } from '@/lib/navigation/withinWorkspace'
import { createClient } from '@/lib/supabase/client'

// Next's development files keep their names when they change, so a kept copy
// would be an old one.
const USE_SERVICE_WORKER = process.env.NODE_ENV === 'production'

async function markRead(id: string) {
  await createClient()
    .from('notifications')
    .update({ read_at: new Date().toISOString() })
    .eq('id', id)
    .is('read_at', null)
}

// Connects the pages to the service worker (public/sw.js) and to the alerts it
// shows. Mounted once, in the root layout.
export function AppBridge() {
  const router = useRouter()
  const pathname = usePathname()

  useEffect(() => watchInstallPrompt(), [])
  useEffect(() => watchKeyboard(), [])

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return
    if (!USE_SERVICE_WORKER) {
      // Left over from a production build on the same address.
      void navigator.serviceWorker
        .getRegistrations()
        .then(all => all.forEach(one => void one.unregister()))
      return
    }
    void navigator.serviceWorker
      .register('/sw.js', { updateViaCache: 'none' })
      .catch(error => console.error('No service worker:', error))

    // An alert was clicked while OnTask is open.
    const open = (event: MessageEvent) => {
      const message = event.data as {
        type?: string
        path?: string
        id?: string
      }
      if (message?.type !== 'open' || !message.path?.startsWith('/')) return
      if (message.id) void markRead(message.id)
      navigationStarted(message.path)
      if (!openWithin(message.path)) router.push(message.path)
    }
    navigator.serviceWorker.addEventListener('message', open)
    return () => navigator.serviceWorker.removeEventListener('message', open)
  }, [router])

  // Keeps the page for when there is no connection.
  useEffect(() => {
    if (!USE_SERVICE_WORKER || !('serviceWorker' in navigator)) return
    void navigator.serviceWorker.ready.then(worker =>
      worker.active?.postMessage({ type: 'keep', path: pathname }),
    )
  }, [pathname])

  // Opened from an alert or an email: `#read=<notification>`.
  useEffect(() => {
    const id = /^#read=([0-9a-f-]{36})$/.exec(window.location.hash)?.[1]
    if (!id) return
    window.history.replaceState(
      null,
      '',
      window.location.pathname + window.location.search,
    )
    void markRead(id)
  }, [pathname])

  useEffect(() => {
    // Not set up yet: there is nobody to sign in.
    if (!process.env.NEXT_PUBLIC_SUPABASE_URL) return
    let current: string | null = null
    const { data } = createClient().auth.onAuthStateChange((_, session) => {
      const userId = session?.user.id ?? null
      if (userId && userId !== current)
        // Not within the callback: calls to the database wait for it to end.
        window.setTimeout(() => {
          void syncPush(userId)
          void refreshAlerts(userId)
        }, 0)
      if (!userId && current) void clearAlerts()
      current = userId
    })
    // An installed app is rarely closed, only put away.
    const back = () => {
      if (document.visibilityState === 'visible' && current)
        void refreshAlerts(current)
    }
    document.addEventListener('visibilitychange', back)
    return () => {
      document.removeEventListener('visibilitychange', back)
      data.subscription.unsubscribe()
    }
  }, [])

  return null
}
