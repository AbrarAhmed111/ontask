import { afterEach, describe, expect, it, vi } from 'vitest'

// The module keeps the page's choice in memory, so each test loads it fresh.
async function load() {
  vi.resetModules()
  return import('@/lib/sidebarMode')
}

function stubBrowser({
  saved = null,
  storageBlocked = false,
  width = 800,
}: {
  saved?: string | null
  storageBlocked?: boolean
  width?: number
} = {}) {
  const values = new Map<string, string>()
  if (saved !== null) values.set('ontask-sidebar-v1', saved)
  const storageListeners = new Set<(event: { key: string | null }) => void>()
  const guard = () => {
    if (storageBlocked) throw new Error('storage is blocked')
  }
  vi.stubGlobal('window', {
    innerWidth: width,
    localStorage: {
      getItem: (key: string) => {
        guard()
        return values.get(key) ?? null
      },
      setItem: (key: string, value: string) => {
        guard()
        values.set(key, value)
      },
    },
    addEventListener: (_: string, fn: () => void) => storageListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) =>
      storageListeners.delete(fn),
  })
  return {
    stored: () => values.get('ontask-sidebar-v1') ?? null,
    storeElsewhere: (key: string | null, value: string) => {
      if (key === null) values.clear()
      else values.set(key, value)
      storageListeners.forEach(fn => fn({ key }))
    },
    listenerCount: () => storageListeners.size,
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the sidebar mode', () => {
  it('starts with names where there is room for them, and as icons where not', async () => {
    stubBrowser({ width: 1440 })
    expect((await load()).getSidebarMode()).toBe('expanded')
    stubBrowser({ width: 800 })
    expect((await load()).getSidebarMode()).toBe('collapsed')
  })

  it('starts the same for a saved value this version does not know', async () => {
    stubBrowser()
    expect((await load()).getSidebarMode()).toBe('collapsed')
    stubBrowser({ saved: 'floating' })
    expect((await load()).getSidebarMode()).toBe('collapsed')
  })

  it.each(['expanded', 'collapsed', 'hover'] as const)(
    'remembers %s on this device',
    async mode => {
      const browser = stubBrowser()
      const first = await load()
      const onChange = vi.fn()
      first.subscribeToSidebarMode(onChange)
      first.setSidebarMode(mode)
      expect(first.getSidebarMode()).toBe(mode)
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(browser.stored()).toBe(mode)

      // The next visit.
      expect((await load()).getSidebarMode()).toBe(mode)
    },
  )

  it('still works for this page when storage is blocked', async () => {
    stubBrowser({ storageBlocked: true })
    const { getSidebarMode, setSidebarMode } = await load()
    expect(getSidebarMode()).toBe('collapsed')
    setSidebarMode('expanded')
    expect(getSidebarMode()).toBe('expanded')
  })

  it('follows a choice made in another tab until it is no longer shown', async () => {
    const browser = stubBrowser()
    const { getSidebarMode, setSidebarMode, subscribeToSidebarMode } =
      await load()
    setSidebarMode('expanded')
    const onChange = vi.fn()
    const stop = subscribeToSidebarMode(onChange)

    browser.storeElsewhere('something-else', 'x')
    expect(onChange).not.toHaveBeenCalled()
    browser.storeElsewhere('ontask-sidebar-v1', 'hover')
    expect(getSidebarMode()).toBe('hover')
    expect(onChange).toHaveBeenCalledTimes(1)

    stop()
    expect(browser.listenerCount()).toBe(0)
  })
})
