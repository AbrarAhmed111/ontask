import { isOffline } from '@/lib/offline/connection'
import { createClient } from '@/lib/supabase/client'

// Push alerts, on this device. The server's side is lib/alerts/push.ts.

// Which subscription is saved for whom. Whether push is on is a property of the
// device, so it is not an account setting.
const KEY = 'ontask-push-v1'
type Saved = { userId: string; endpoint: string }

const listeners = new Set<() => void>()

function readSaved(): Saved | null {
  try {
    const saved = JSON.parse(window.localStorage.getItem(KEY) ?? 'null')
    return typeof saved?.userId === 'string' ? (saved as Saved) : null
  } catch {
    return null
  }
}

function writeSaved(saved: Saved | null) {
  try {
    if (saved) window.localStorage.setItem(KEY, JSON.stringify(saved))
    else window.localStorage.removeItem(KEY)
  } catch {
    // Storage is blocked: it asks again next time.
  }
  listeners.forEach(listener => listener())
}

export function subscribeToPush(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function pushIsOn(userId: string): boolean {
  return typeof window !== 'undefined' && readSaved()?.userId === userId
}

// 'off-site': the site has no keys for it. 'install-first': an iPhone or iPad
// only does it for an app on the Home Screen.
export type PushSupport = 'ready' | 'install-first' | 'unsupported' | 'off-site'

export function pushSupport(): PushSupport {
  if (!process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY) return 'off-site'
  if (typeof window === 'undefined') return 'unsupported'
  if (
    'serviceWorker' in navigator &&
    'PushManager' in window &&
    'Notification' in window
  )
    return 'ready'
  return isAppleTouch() && !isInstalled() ? 'install-first' : 'unsupported'
}

export function isAppleTouch(): boolean {
  if (typeof navigator === 'undefined') return false
  return (
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    // An iPad says it is a Mac.
    (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
  )
}

export function isInstalled(): boolean {
  if (typeof window === 'undefined') return false
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  )
}

function applicationServerKey(): Uint8Array<ArrayBuffer> {
  const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
  const raw = window.atob(key.replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(raw, character => character.charCodeAt(0))
}

// `ready` waits for ever when there is no service worker.
async function registration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  return (await navigator.serviceWorker.getRegistration()) ?? null
}

// Right after the first visit or an install the worker is still starting, and
// takes no subscription yet.
async function startedWorker(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>(resolve => setTimeout(() => resolve(null), 10_000)),
  ])
}

async function subscribeAndSave(userId: string): Promise<boolean> {
  const worker = await startedWorker()
  if (!worker) return false
  const options = {
    userVisibleOnly: true,
    applicationServerKey: applicationServerKey(),
  }
  let subscription: PushSubscription
  try {
    subscription = await worker.pushManager.subscribe(options)
  } catch (error) {
    // Made with other keys than the site has now.
    const old = await worker.pushManager.getSubscription()
    if (!old) throw error
    await old.unsubscribe()
    subscription = await worker.pushManager.subscribe(options)
  }
  const { endpoint, keys } = subscription.toJSON()
  if (!endpoint || !keys) return false
  const { error } = await createClient().rpc('save_push_subscription', {
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
  })
  if (error) return false
  writeSaved({ userId, endpoint })
  return true
}

export type TurnOnResult = 'on' | 'blocked' | 'failed'

// Only on a click: browsers ask for the permission only then.
export async function turnPushOn(userId: string): Promise<TurnOnResult> {
  try {
    const permission = await Notification.requestPermission()
    if (permission !== 'granted') return 'blocked'
    return (await subscribeAndSave(userId)) ? 'on' : 'failed'
  } catch (error) {
    console.error('Push could not be turned on:', error)
    return 'failed'
  }
}

export async function turnPushOff(): Promise<void> {
  const saved = readSaved()
  writeSaved(null)
  try {
    if (saved)
      await createClient().rpc('remove_push_subscription', {
        p_endpoint: saved.endpoint,
      })
    const worker = await registration()
    await (await worker?.pushManager?.getSubscription())?.unsubscribe()
  } catch (error) {
    // Without a subscription the push service refuses the next alert, and the
    // server then forgets this device.
    console.error('Push could not be turned off:', error)
  }
}

// When the app starts or comes back: browsers change a subscription now and then, and
// somebody else may have signed in.
export async function syncPush(userId: string): Promise<void> {
  const saved = readSaved()
  if (!saved || pushSupport() !== 'ready') return
  if (saved.userId !== userId || Notification.permission !== 'granted') {
    await turnPushOff()
    return
  }
  try {
    // Saved again even when nothing changed: the server may have forgotten this
    // device, and then nothing would ever arrive.
    if (await subscribeAndSave(userId)) return
  } catch (error) {
    console.error('Push could not be renewed:', error)
  }
  // It is off, then: the settings say so, and an open tab shows alerts again.
  if (!isOffline()) writeSaved(null)
}
