// Whether a page is on its way. An installed app has no browser around it to
// show that a tap was taken, so OnTask shows it itself
// (components/navigation/NavigationProgress.tsx).

// A page that never comes: stop saying so.
export const GIVE_UP_MS = 12_000

// Where to: the page as a path. null while nothing is on its way.
let pending: string | null = null
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const set = (next: string | null) => {
  clearTimeout(timer)
  if (next) timer = setTimeout(() => set(null), GIVE_UP_MS)
  if (pending === next) return
  pending = next
  listeners.forEach(listener => listener())
}

export const navigatingTo = () => pending
export const navigationEnded = () => set(null)

export function subscribeToNavigation(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

// Whether going from one address to the other opens another page.
export function opensPage(from: string, to: string): boolean {
  try {
    const here = new URL(from)
    const there = new URL(to, here)
    return (
      there.origin === here.origin &&
      there.pathname + there.search !== here.pathname + here.search
    )
  } catch {
    return false
  }
}

export function navigationStarted(href: string) {
  if (typeof window === 'undefined') return
  if (opensPage(window.location.href, href))
    set(new URL(href, window.location.href).pathname)
}

const placeOf = (path: string) => path.split('/').slice(0, 3).join('/')

// Whether a page is in another place than the one that is open -- another
// workspace, a client's project, the hub -- so that nothing on the screen stays.
export const leavesPlace = (from: string, to: string) =>
  /^\/(workspaces|projects)(\/|$)/.test(to) && placeOf(from) !== placeOf(to)

type Click = Pick<
  MouseEvent,
  'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey' | 'target'
>

// The address a click opens in this window, if it is on a link that does.
export function linkOpenedBy(event: Click): string | null {
  if (event.button !== 0) return null
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
    return null
  const link = (event.target as Element | null)?.closest?.('a[href]') as
    HTMLAnchorElement | null | undefined
  if (!link || link.hasAttribute('download')) return null
  if (link.target && link.target !== '_self') return null
  return link.href
}
