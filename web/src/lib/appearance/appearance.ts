// The Light / Dark / System choice. It belongs to the person on this device
// (see the persistence rules in lib/storage.ts) and shows as a `dark` class on
// <html>, which globals.css and the Tailwind colours read.

export type Appearance = 'light' | 'dark' | 'system'

export const APPEARANCE_KEY = 'ontask-appearance-v1'
export const DEFAULT_APPEARANCE: Appearance = 'light'
const SYSTEM_DARK_QUERY = '(prefers-color-scheme: dark)'

export function parseAppearance(value: string | null): Appearance {
  return value === 'light' || value === 'dark' || value === 'system'
    ? value
    : DEFAULT_APPEARANCE
}

export function isDark(appearance: Appearance, systemIsDark: boolean): boolean {
  return appearance === 'dark' || (appearance === 'system' && systemIsDark)
}

// Runs in <head> before the first paint, so a dark page never flashes white.
// It repeats parseAppearance and isDark because no module has loaded yet;
// appearance.test.ts checks that it agrees with them.
export const APPEARANCE_SCRIPT = `(function(){try{var a=localStorage.getItem('${APPEARANCE_KEY}');document.documentElement.classList.toggle('dark',a==='dark'||(a==='system'&&matchMedia('${SYSTEM_DARK_QUERY}').matches))}catch(e){}})()`

// The choice made on this page. Kept besides localStorage so the control still
// works where storage is blocked.
let chosen: Appearance | null = null
const listeners = new Set<() => void>()

export function getAppearance(): Appearance {
  if (chosen) return chosen
  try {
    return parseAppearance(window.localStorage.getItem(APPEARANCE_KEY))
  } catch {
    return DEFAULT_APPEARANCE
  }
}

function applyAppearance() {
  const dark = isDark(
    getAppearance(),
    window.matchMedia(SYSTEM_DARK_QUERY).matches,
  )
  document.documentElement.classList.toggle('dark', dark)
  // The title bar of the installed app: `paper` in lib/appearance/palette.ts.
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', dark ? '#141a18' : '#f5f6f1')
}

export function setAppearance(next: Appearance) {
  chosen = next
  try {
    window.localStorage.setItem(APPEARANCE_KEY, next)
  } catch {
    // Storage is blocked or full: the choice lasts until the page closes.
  }
  applyAppearance()
  listeners.forEach(listener => listener())
}

export function subscribeToAppearance(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Keeps the page right after it has loaded: a choice made in another tab, and
// the computer switching mode while the choice is System. Returns the cleanup.
export function watchAppearance(): () => void {
  const system = window.matchMedia(SYSTEM_DARK_QUERY)
  const onStorage = (event: StorageEvent) => {
    // A null key means the whole storage was cleared.
    if (event.key !== null && event.key !== APPEARANCE_KEY) return
    chosen = null
    applyAppearance()
    listeners.forEach(listener => listener())
  }
  applyAppearance()
  system.addEventListener('change', applyAppearance)
  window.addEventListener('storage', onStorage)
  return () => {
    system.removeEventListener('change', applyAppearance)
    window.removeEventListener('storage', onStorage)
  }
}
