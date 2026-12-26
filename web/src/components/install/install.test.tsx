import { afterEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { InstallBanner, showsBanner } from '@/components/install/InstallBanner'
import { hideInstall, installHidden } from '@/lib/alerts/installNotice'

afterEach(() => vi.unstubAllGlobals())

describe('the install banner', () => {
  it('shows only where installing works', () => {
    expect(showsBanner('offered', false)).toBe(true)
    expect(showsBanner('apple', false)).toBe(true)
    for (const state of ['installed', 'by-menu', 'unknown'] as const)
      expect(showsBanner(state, false)).toBe(false)
  })

  it('stays away once hidden', () => {
    expect(showsBanner('offered', true)).toBe(false)
  })

  it('is not in the page the server sends', () => {
    expect(renderToStaticMarkup(<InstallBanner />)).toBe('')
  })

  it('remembers on the device that it was hidden', () => {
    const values = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    })
    expect(installHidden()).toBe(false)
    hideInstall()
    expect(installHidden()).toBe(true)
  })

  it('copes with blocked storage', () => {
    vi.stubGlobal('window', {
      get localStorage() {
        throw new Error('blocked')
      },
    })
    expect(() => hideInstall()).not.toThrow()
    expect(installHidden()).toBe(false)
  })
})
