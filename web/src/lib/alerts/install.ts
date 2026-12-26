// The browser's own "install this app" question. It is offered once, early, and
// can only be asked from a click, so it is kept until somebody wants it.

type InstallPrompt = Event & {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let waiting: InstallPrompt | null = null
const listeners = new Set<() => void>()
const changed = () => listeners.forEach(listener => listener())

export function watchInstallPrompt(): () => void {
  const keep = (event: Event) => {
    event.preventDefault()
    waiting = event as InstallPrompt
    changed()
  }
  const done = () => {
    waiting = null
    changed()
  }
  window.addEventListener('beforeinstallprompt', keep)
  window.addEventListener('appinstalled', done)
  return () => {
    window.removeEventListener('beforeinstallprompt', keep)
    window.removeEventListener('appinstalled', done)
  }
}

export const canInstall = () => waiting !== null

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
  changed()
  await prompt.prompt()
  return (await prompt.userChoice).outcome === 'accepted'
}
