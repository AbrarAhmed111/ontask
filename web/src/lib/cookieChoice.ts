import { useSyncExternalStore } from 'react'

// What somebody said about cookies OnTask can do without. Today that is only
// Google's sign-in pop-up on the landing page: it loads after "Accept", and
// anything else that sets cookies it doesn't need has to wait for the same
// answer. Kept on the device, and not cleared by signing out.
//
//  unanswered -> the card asks; nothing optional loads.
//  necessary  -> nothing optional loads.
//  accepted   -> Google's pop-up may load.
export type CookieAnswer = 'accepted' | 'necessary'
export type CookieChoice = CookieAnswer | 'unanswered'

const COOKIE_CHOICE_KEY = 'ontask-cookies-v1'

// The answer given on this page. Kept besides localStorage so the card goes
// away where storage is blocked.
let chosen: CookieAnswer | null = null
const listeners = new Set<() => void>()

export function getCookieChoice(): CookieChoice {
  if (chosen) return chosen
  try {
    const saved = window.localStorage.getItem(COOKIE_CHOICE_KEY)
    return saved === 'accepted' || saved === 'necessary' ? saved : 'unanswered'
  } catch {
    return 'unanswered'
  }
}

export function setCookieChoice(next: CookieAnswer) {
  chosen = next
  try {
    window.localStorage.setItem(COOKIE_CHOICE_KEY, next)
  } catch {
    // Storage is blocked or full: the answer lasts until the page closes.
  }
  // Google's pop-up keeps this one on OnTask's own address. Those on Google's
  // address are out of reach.
  if (next === 'necessary') document.cookie = 'g_state=; path=/; max-age=0'
  listeners.forEach(listener => listener())
}

// Also hears an answer given in another tab. Returns the cleanup.
export function subscribeToCookieChoice(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    // A null key means the whole storage was cleared.
    if (event.key !== null && event.key !== COOKIE_CHOICE_KEY) return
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

// Null until this device's answer has been read, so that the server never
// sends the card to somebody who already answered.
export function useCookieChoice(): CookieChoice | null {
  return useSyncExternalStore(
    subscribeToCookieChoice,
    getCookieChoice,
    () => null,
  )
}
