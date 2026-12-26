import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Appearance } from '@/lib/appearance/appearance'

// The module keeps the page's choice in memory, so each test loads it fresh.
async function load() {
  vi.resetModules()
  return import('@/lib/appearance/appearance')
}

type Browser = {
  isDark: () => boolean
  titleBar: () => string
  stored: () => string | null
  storeElsewhere: (key: string | null, value: string | null) => void
  setSystemDark: (dark: boolean) => void
  listenerCount: () => number
}

function stubBrowser({
  saved = null,
  systemDark = false,
  storageBlocked = false,
}: {
  saved?: string | null
  systemDark?: boolean
  storageBlocked?: boolean
} = {}): Browser {
  const values = new Map<string, string>()
  if (saved !== null) values.set('ontask-appearance-v1', saved)
  const classes = new Set<string>()
  const mediaListeners = new Set<() => void>()
  const storageListeners = new Set<(event: { key: string | null }) => void>()
  const media = {
    matches: systemDark,
    addEventListener: (_: string, fn: () => void) => mediaListeners.add(fn),
    removeEventListener: (_: string, fn: () => void) =>
      mediaListeners.delete(fn),
  }
  const blocked = () => {
    throw new Error('storage is blocked')
  }
  const localStorage = {
    getItem: (key: string) =>
      storageBlocked ? blocked() : (values.get(key) ?? null),
    setItem: (key: string, value: string) =>
      storageBlocked ? blocked() : void values.set(key, value),
  }
  const matchMedia = () => media
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('matchMedia', matchMedia)
  let titleBar = ''
  vi.stubGlobal('window', {
    localStorage,
    matchMedia,
    addEventListener: (
      _: string,
      fn: (event: { key: string | null }) => void,
    ) => storageListeners.add(fn),
    removeEventListener: (
      _: string,
      fn: (event: { key: string | null }) => void,
    ) => storageListeners.delete(fn),
  })
  vi.stubGlobal('document', {
    documentElement: {
      classList: {
        toggle: (name: string, on: boolean) =>
          on ? classes.add(name) : classes.delete(name),
      },
    },
    querySelector: () => ({
      setAttribute: (_: string, value: string) => (titleBar = value),
    }),
  })
  return {
    isDark: () => classes.has('dark'),
    titleBar: () => titleBar,
    stored: () => values.get('ontask-appearance-v1') ?? null,
    storeElsewhere: (key, value) => {
      if (key === null) values.clear()
      else if (value === null) values.delete(key)
      else values.set(key, value)
      storageListeners.forEach(fn => fn({ key }))
    },
    setSystemDark: dark => {
      media.matches = dark
      mediaListeners.forEach(fn => fn())
    },
    listenerCount: () => mediaListeners.size + storageListeners.size,
  }
}

beforeEach(() => {
  stubBrowser()
})
afterEach(() => {
  vi.unstubAllGlobals()
})

describe('the default', () => {
  it('is Light, even on a computer set to dark', async () => {
    const browser = stubBrowser({ systemDark: true })
    const { getAppearance, watchAppearance } = await load()
    watchAppearance()
    expect(getAppearance()).toBe('light')
    expect(browser.isDark()).toBe(false)
  })

  it('also covers a saved value this version does not know', async () => {
    const { parseAppearance } = await load()
    expect(parseAppearance('sepia')).toBe('light')
    expect(parseAppearance(null)).toBe('light')
  })
})

describe('the script in <head>', () => {
  const saved: (string | null)[] = [null, 'light', 'dark', 'system', 'sepia']

  it.each(saved.flatMap(value => [true, false].map(dark => [value, dark])))(
    'agrees with the app for %s on a computer where dark is %s',
    async (value, systemDark) => {
      const browser = stubBrowser({
        saved: value as string | null,
        systemDark: systemDark as boolean,
      })
      const { APPEARANCE_SCRIPT, isDark, parseAppearance } = await load()
      new Function(APPEARANCE_SCRIPT)()
      expect(browser.isDark()).toBe(
        isDark(parseAppearance(value as string | null), systemDark as boolean),
      )
    },
  )

  it('leaves the page light when storage is blocked', async () => {
    const browser = stubBrowser({ storageBlocked: true, systemDark: true })
    const { APPEARANCE_SCRIPT } = await load()
    expect(() => new Function(APPEARANCE_SCRIPT)()).not.toThrow()
    expect(browser.isDark()).toBe(false)
  })
})

describe('choosing', () => {
  it.each<[Appearance, boolean]>([
    ['dark', true],
    ['light', false],
    ['system', true],
  ])('%s applies at once and is saved', async (choice, dark) => {
    const browser = stubBrowser({ systemDark: true })
    const { getAppearance, setAppearance, subscribeToAppearance } = await load()
    const onChange = vi.fn()
    subscribeToAppearance(onChange)
    setAppearance(choice)
    expect(getAppearance()).toBe(choice)
    expect(browser.stored()).toBe(choice)
    expect(browser.isDark()).toBe(dark)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('still works for this page when storage is blocked', async () => {
    const browser = stubBrowser({ storageBlocked: true })
    const { getAppearance, setAppearance } = await load()
    setAppearance('dark')
    expect(getAppearance()).toBe('dark')
    expect(browser.isDark()).toBe(true)
  })
})

describe('while the page is open', () => {
  it('System follows the computer', async () => {
    const browser = stubBrowser({ saved: 'system' })
    const { watchAppearance } = await load()
    watchAppearance()
    expect(browser.isDark()).toBe(false)
    browser.setSystemDark(true)
    expect(browser.isDark()).toBe(true)
    expect(browser.titleBar()).toBe('#141a18')
    browser.setSystemDark(false)
    expect(browser.isDark()).toBe(false)
    expect(browser.titleBar()).toBe('#f5f6f1')
  })

  it('Dark and Light ignore the computer', async () => {
    const browser = stubBrowser({ saved: 'dark' })
    const { setAppearance, watchAppearance } = await load()
    watchAppearance()
    browser.setSystemDark(false)
    expect(browser.isDark()).toBe(true)
    setAppearance('light')
    browser.setSystemDark(true)
    expect(browser.isDark()).toBe(false)
  })

  it('follows a choice made in another tab, over its own earlier one', async () => {
    const browser = stubBrowser()
    const {
      getAppearance,
      setAppearance,
      subscribeToAppearance,
      watchAppearance,
    } = await load()
    const onChange = vi.fn()
    watchAppearance()
    setAppearance('light')
    subscribeToAppearance(onChange)
    browser.storeElsewhere('ontask-appearance-v1', 'dark')
    expect(getAppearance()).toBe('dark')
    expect(browser.isDark()).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)

    browser.storeElsewhere('something-else', 'x')
    expect(onChange).toHaveBeenCalledTimes(1)

    browser.storeElsewhere(null, null)
    expect(browser.isDark()).toBe(false)
  })

  it('stops listening when the page is left', async () => {
    const browser = stubBrowser()
    const { watchAppearance } = await load()
    const stop = watchAppearance()
    expect(browser.listenerCount()).toBe(2)
    stop()
    expect(browser.listenerCount()).toBe(0)
  })
})
