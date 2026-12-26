import { combineChunks, parse, stringFromBase64URL } from '@supabase/ssr'
import { type AuthUser, toAuthUser } from '@/lib/auth/authUser'

const SESSION_COOKIE = /^(sb-.+-auth-token)(?:\.\d+)?$/
const BASE64 = 'base64-'

// Who the session on this device belongs to, without waiting for anything.
//
// A session has to be renewed every hour, and Supabase says who is signed in only
// after that. An installed app is mostly opened after longer than that, so it
// waited for the auth server each time before it showed what it has on the device.
// This is only who it was: the renewal and the server check still decide, and
// every request to the database waits for the renewed session.
export async function readStoredUser(
  cookies = typeof document === 'undefined' ? '' : document.cookie,
): Promise<AuthUser | null> {
  try {
    const all = parse(cookies)
    const name = Object.keys(all)
      .map(key => SESSION_COOKIE.exec(key)?.[1])
      .find(Boolean)
    if (!name) return null
    const value = await combineChunks(name, key => all[key])
    if (!value) return null
    const session = JSON.parse(
      value.startsWith(BASE64)
        ? stringFromBase64URL(value.slice(BASE64.length))
        : value,
    )
    return typeof session?.user?.id === 'string'
      ? toAuthUser(session.user)
      : null
  } catch {
    return null
  }
}
