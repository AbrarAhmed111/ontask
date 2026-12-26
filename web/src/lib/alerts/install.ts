import { showSuccessToast } from '@/lib/toast'

// The browser's own "install this app" question. It is offered once, early, and
// can only be asked from a click, so it is kept until somebody wants it.

type InstallPrompt = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let waiting: InstallPrompt | null = null
// Said yes: the device takes a few seconds and shows little or nothing meanwhile.
let installing = false
let timer: ReturnType<typeof setTimeout> | undefined
// Not every browser says when it is done.
const AT_MOST_MS = 30_000
const listeners = new Set<() => void>()
const setInstalling = (next: boolean) => {
  clearTimeout(timer)
  if (next) timer = setTimeout(() => setInstalling(false), AT_MOST_MS)
  installing = next
  changed()
}
const changed = () => listeners.forEach(listener => listener())

export function watchInstallPrompt(): () => void {
  const keep = (event: Event) => {
    event.preventDefault()
    waiting = event as InstallPrompt
    changed()
  }
  const done = () => {
    waiting = null
    setInstalling(false)
    showSuccessToast('OnTask is installed. Open it from its own icon.')
  }
  window.addEventListener('beforeinstallprompt', keep)
  window.addEventListener('appinstalled', done)
  return () => {
    window.removeEventListener('beforeinstallprompt', keep)
    window.removeEventListener('appinstalled', done)
  }
}

export const canInstall = () => waiting !== null
export const isInstalling = () => installing

export function subscribeToInstall(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export async function askToInstall(): Promise<boolean> {
  const prompt = waiting
  if (!prompt) return false
  // A browser takes each one once only.
  waiting = null
  setInstalling(true)
  try {
    await prompt.prompt()
    const accepted = (await prompt.userChoice).outcome === 'accepted'
    if (!accepted) setInstalling(false)
    return accepted
  } catch {
    setInstalling(false)
    return false
  }
}
