// The sound of a new message, on this device. The browser lets a page make one
// only after it was clicked, which `primeEventSound` waits for.
import { claimAlert, playMessageSound } from '@/lib/eventAlerts'

const KEY = 'ontask:chat-sound'

export function chatSoundEnabled(): boolean {
  try {
    return window.localStorage.getItem(KEY) !== 'off'
  } catch {
    return true
  }
}

export function setChatSoundEnabled(enabled: boolean) {
  try {
    window.localStorage.setItem(KEY, enabled ? 'on' : 'off')
  } catch {
    // Private mode: it stays as it is.
  }
}

const RECENT_MS = 60_000

// One tab rings for a message, not every one that is open.
export function ringForMessage(notification: {
  id: string
  createdAt: string
}) {
  if (Date.now() - Date.parse(notification.createdAt) > RECENT_MS) return
  if (!chatSoundEnabled() || !claimAlert(`sound:${notification.id}`)) return
  playMessageSound()
}
