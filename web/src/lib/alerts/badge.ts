import { createClient } from '@/lib/supabase/client'

// Keeps what this device shows outside of the app in step with the bell: the
// number on the app's icon, and the alerts that are still on screen.

type Badge = {
  setAppBadge?: (count: number) => Promise<void>
  clearAppBadge?: () => Promise<void>
}

const MAX_IDS = 1000

async function shownAlerts(): Promise<Notification[]> {
  if (!('serviceWorker' in navigator)) return []
  const worker = await navigator.serviceWorker.getRegistration()
  return (await worker?.getNotifications?.()) ?? []
}

async function setCount(count: number) {
  const badge = navigator as Navigator & Badge
  if (count > 0) await badge.setAppBadge?.(count)
  else await badge.clearAppBadge?.()
}

// What was read here or on another device does not stay on screen.
export async function refreshAlerts(userId: string): Promise<void> {
  try {
    // Before asking what is unread: one that comes in meanwhile must stay.
    const shown = await shownAlerts()
    const { data, count, error } = await createClient()
      .from('notifications')
      .select('id', { count: 'exact' })
      .eq('user_id', userId)
      .is('read_at', null)
      .limit(MAX_IDS)
    if (error || !data) return
    const unread = new Set(data.map(row => row.id as string))
    if ((count ?? 0) <= data.length)
      for (const alert of shown) {
        const id = (alert.data as { id?: string } | null)?.id
        if (id && !unread.has(id)) alert.close()
      }
    await setCount(count ?? data.length)
  } catch {
    // Offline, or this device shows no numbers.
  }
}

// Signed out: nothing of theirs stays on the device.
export async function clearAlerts(): Promise<void> {
  try {
    for (const alert of await shownAlerts()) alert.close()
    await setCount(0)
  } catch {
    // This device shows no numbers.
  }
}
