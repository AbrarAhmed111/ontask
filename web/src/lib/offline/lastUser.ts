import type { AuthUser } from '@/lib/auth/authUser'
import { forgetPersistedWorkspaces } from '@/lib/redux/persist'

// Who was signed in here last.
//
// A session has to be renewed every hour, which needs a connection. Without one
// the app would take the person for signed out and hide everything it has kept
// for them. This is only who they are, not a session: it opens what is on this
// device already, and nothing on the server.

const KEY = 'ontask-last-user-v1'
// Same name as in public/sw.js.
const PAGES = 'ontask-pages-v1'

export function readLastUser(): AuthUser | null {
  try {
    const user = JSON.parse(window.localStorage.getItem(KEY) ?? 'null')
    return typeof user?.id === 'string' ? (user as AuthUser) : null
  } catch {
    return null
  }
}

// null: signed out. The pages kept for somebody else go, as their lists do
// (reconcileCacheOwner in lib/cache/cacheStore.ts).
export function rememberLastUser(user: AuthUser | null) {
  if (typeof window === 'undefined') return
  try {
    const last = readLastUser()
    if (user) window.localStorage.setItem(KEY, JSON.stringify(user))
    else window.localStorage.removeItem(KEY)
    if (last?.id !== user?.id) void forgetPages()
    // Not when it is only unknown who was here: it may have been the same person.
    if (!user || (last && last.id !== user.id)) forgetPersistedWorkspaces()
  } catch {
    // Storage is blocked: offline then starts signed out.
  }
}

export async function forgetPages() {
  if (typeof caches === 'undefined') return
  await caches.delete(PAGES).catch(() => false)
}
