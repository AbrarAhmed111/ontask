import { afterEach, describe, expect, it, vi } from 'vitest'

// The module keeps the page's answer in memory, so each test loads it fresh.
async function load() {
  vi.resetModules()
  return import('@/lib/cookieChoice')
}

function stubBrowser({
  saved = null,
  storageBlocked = false,
}: { saved?: string | null; storageBlocked?: boolean } = {}) {
  const values = new Map<string, string>()
  if (saved !== null) values.set('ontask-cookies-v1', saved)
  const storageListeners = new Set<(event: { key: string | null }) => void>()
  const guard = () => {
    if (storageBlocked) throw new Error('storage is blocked')
  }
  const document = { cookie: '' }
  vi.stubGlobal('document', document)
  vi.stubGlobal('window', {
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
    document,
    stored: () => values.get('ontask-cookies-v1') ?? null,
    storeElsewhere: (value: string) => {
      values.set('ontask-cookies-v1', value)
      storageListeners.forEach(fn => fn({ key: 'ontask-cookies-v1' }))
    },
  }
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the answer about cookies', () => {
  it('is open until given, also for a saved value this version does not know', async () => {
    stubBrowser()
    expect((await load()).getCookieChoice()).toBe('unanswered')
    stubBrowser({ saved: 'maybe' })
    expect((await load()).getCookieChoice()).toBe('unanswered')
  })

  it.each(['accepted', 'necessary'] as const)(
    'remembers %s on this device',
    async choice => {
      const browser = stubBrowser()
      const first = await load()
      const onChange = vi.fn()
      first.subscribeToCookieChoice(onChange)
      first.setCookieChoice(choice)
      expect(first.getCookieChoice()).toBe(choice)
      expect(onChange).toHaveBeenCalledTimes(1)
      expect(browser.stored()).toBe(choice)

      // The next visit.
      expect((await load()).getCookieChoice()).toBe(choice)
    },
  )

  it('removes the cookie of Google’s pop-up when only necessary ones may stay', async () => {
    const { document } = stubBrowser({ saved: 'accepted' })
    const { setCookieChoice } = await load()
    setCookieChoice('accepted')
    expect(document.cookie).toBe('')
    setCookieChoice('necessary')
    expect(document.cookie).toMatch(/^g_state=;.*max-age=0/)
  })

  it('lasts for this page when storage is blocked', async () => {
    stubBrowser({ storageBlocked: true })
    const { getCookieChoice, setCookieChoice } = await load()
    expect(getCookieChoice()).toBe('unanswered')
    setCookieChoice('necessary')
    expect(getCookieChoice()).toBe('necessary')
  })

  it('follows an answer given in another tab', async () => {
    const browser = stubBrowser()
    const { getCookieChoice, setCookieChoice, subscribeToCookieChoice } =
      await load()
    setCookieChoice('accepted')
    const onChange = vi.fn()
    subscribeToCookieChoice(onChange)
    browser.storeElsewhere('necessary')
    expect(getCookieChoice()).toBe('necessary')
    expect(onChange).toHaveBeenCalledTimes(1)
  })
})
