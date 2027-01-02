// Going from page to page inside one workspace without asking the server. Those
// pages carry no data of their own (the browser reads it), so all a request
// would bring is a wait: a second or more on a slow connection. The address is
// changed here, and WorkspaceLayoutClient draws the page it names.

export type OpenWorkspace = {
  // /workspaces/<slug>, as it is in the address.
  base: string
  // Whether the workspace has this page: 'tasks', 'projects/<id>', or '' for
  // the Overview. Any other address is left to the router.
  has: (page: string) => boolean
}

const withoutTrailingSlash = (path: string) =>
  path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path

let open: OpenWorkspace | null = null
// A page further down than its top was left: the next one starts at the top.
let toTop = false
// The server has a newer version of OnTask. Loading the next page from it is
// how an app that stays open for days gets it.
let outdated = false

// Returns the function that says it is closed again.
export function workspaceIsOpen(workspace: OpenWorkspace): () => void {
  open = workspace
  return () => {
    if (open === workspace) open = null
  }
}

export const newVersionIsOut = () => {
  outdated = true
}

// The page of the open workspace an address is for, or null when it is not one.
export function pageWithin(
  workspace: OpenWorkspace | null,
  from: string,
  to: string,
): { page: string; address: string } | null {
  if (!workspace) return null
  let here: URL
  let there: URL
  try {
    here = new URL(from)
    there = new URL(to, here)
  } catch {
    return null
  }
  if (there.origin !== here.origin || there.hash) return null
  const path = withoutTrailingSlash(there.pathname)
  if (path !== workspace.base && !path.startsWith(`${workspace.base}/`))
    return null
  const page = path.slice(workspace.base.length + 1)
  return workspace.has(page) ? { page, address: path + there.search } : null
}

const WORKSPACE = /^\/workspaces\/[^/?#]+/

// Whether a link stays in the workspace of the address. Said before the workspace
// has loaded too, so that nothing is fetched ahead for it.
export function staysHere(href: string): boolean {
  if (typeof window === 'undefined') return false
  const there = WORKSPACE.exec(href)?.[0]
  return (
    there !== undefined &&
    there === WORKSPACE.exec(window.location?.pathname ?? '')?.[0]
  )
}

// Opens an address of the open workspace. False when it is not one: the router
// has to do it.
export function openWithin(
  href: string,
  { replace = false }: { replace?: boolean } = {},
): boolean {
  if (!open || outdated || typeof window === 'undefined') return false
  const found = pageWithin(open, window.location.href, href)
  if (!found) return false
  const { pathname, search } = window.location
  if (found.address === pathname + search) return true
  toTop = found.address.split('?')[0] !== pathname
  // Next.js follows both, usePathname and useSearchParams included.
  if (replace) window.history.replaceState(null, '', found.address)
  else window.history.pushState(null, '', found.address)
  return true
}

// Once per page that was opened here. Not for going back, where the browser
// returns to the place it was left at.
export function startsAtTop(): boolean {
  const start = toTop
  toTop = false
  return start
}

// Changes the address of the page that is open, such as dropping a `?task=` that
// was dealt with. Through the router it would be fetched and drawn anew.
export function replaceAddress(href: string) {
  window.history.replaceState(null, '', href)
}
