import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const answer = vi.fn()
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      limit: async () => answer(),
    }
    return { from: () => query }
  },
}))

import { clearAlerts, refreshAlerts } from './badge'

const alert = (id: string) => ({ data: { id }, close: vi.fn() })
let shown: ReturnType<typeof alert>[]
const setAppBadge = vi.fn(async () => {})
const clearAppBadge = vi.fn(async () => {})

beforeEach(() => {
  shown = [alert('read'), alert('new')]
  setAppBadge.mockClear()
  clearAppBadge.mockClear()
  vi.stubGlobal('navigator', {
    setAppBadge,
    clearAppBadge,
    serviceWorker: {
      getRegistration: async () => ({
        getNotifications: async () => [...shown],
      }),
    },
  })
})
afterEach(() => vi.unstubAllGlobals())

describe('refreshAlerts', () => {
  it('counts on the icon, and closes what was read elsewhere', async () => {
    answer.mockReturnValue({ data: [{ id: 'new' }], count: 1, error: null })
    await refreshAlerts('sam')
    expect(setAppBadge).toHaveBeenCalledWith(1)
    expect(shown[0].close).toHaveBeenCalled()
    expect(shown[1].close).not.toHaveBeenCalled()
  })

  it('leaves one that came in while it asked', async () => {
    const late = alert('late')
    answer.mockImplementation(() => {
      shown.push(late)
      return { data: [], count: 0, error: null }
    })
    await refreshAlerts('sam')
    expect(late.close).not.toHaveBeenCalled()
    expect(clearAppBadge).toHaveBeenCalled()
  })

  it('changes nothing when it gets no answer', async () => {
    answer.mockReturnValue({ data: null, count: null, error: { message: 'x' } })
    await refreshAlerts('sam')
    expect(shown[0].close).not.toHaveBeenCalled()
    expect(clearAppBadge).not.toHaveBeenCalled()
  })

  it('copes with a browser that has none of this', async () => {
    vi.stubGlobal('navigator', {})
    answer.mockReturnValue({ data: [], count: 0, error: null })
    await expect(refreshAlerts('sam')).resolves.toBeUndefined()
  })
})

it('clearAlerts leaves nothing behind', async () => {
  await clearAlerts()
  expect(shown.every(one => one.close.mock.calls.length === 1)).toBe(true)
  expect(clearAppBadge).toHaveBeenCalled()
})
