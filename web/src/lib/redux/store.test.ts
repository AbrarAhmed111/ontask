import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AuthUser } from '@/lib/auth/authUser'
import { rememberLastUser } from '@/lib/offline/lastUser'
import { makeStore } from '@/lib/redux/store'
import { upsertWorkspaceIdentity } from '@/lib/redux/workspaceCacheSlice'

const KEY = 'ontask-workspace-cache-v1'
const workspace = {
  id: 'ws-1',
  slug: 'design-team',
  name: 'Design Team',
  accent: 'ocean',
  timezone: 'Europe/London',
}
const person = (id: string) => ({ id }) as AuthUser

describe('the workspaces kept on this device', () => {
  let stored: Map<string, string>
  beforeEach(() => {
    stored = new Map()
    vi.stubGlobal(
      'window',
      Object.assign(new EventTarget(), {
        localStorage: {
          getItem: (key: string) => stored.get(key) ?? null,
          setItem: (key: string, value: string) => stored.set(key, value),
          removeItem: (key: string) => stored.delete(key),
        },
      }),
    )
  })
  afterEach(() => vi.unstubAllGlobals())

  const signedIn = () => {
    const store = makeStore()
    rememberLastUser(person('user-a'))
    store.dispatch(upsertWorkspaceIdentity(workspace))
    expect(stored.get(KEY)).toContain('Design Team')
    return store
  }

  it('are forgotten when the person signs out, also by the open page', () => {
    const store = signedIn()
    rememberLastUser(null)
    expect(stored.get(KEY) ?? '').not.toContain('Design Team')
    expect(store.getState().workspaceCache.byId).toEqual({})
  })

  it('are forgotten when somebody else signs in', () => {
    signedIn()
    rememberLastUser(person('user-b'))
    expect(stored.get(KEY) ?? '').not.toContain('Design Team')
  })

  it('are forgotten when no page has them open', () => {
    stored.set(KEY, JSON.stringify({ byId: { 'ws-1': workspace } }))
    rememberLastUser(null)
    expect(stored.has(KEY)).toBe(false)
  })

  it('stay while the same person is signed in', () => {
    const store = signedIn()
    rememberLastUser(person('user-a'))
    expect(store.getState().workspaceCache.byId).toEqual({ 'ws-1': workspace })
  })
})
