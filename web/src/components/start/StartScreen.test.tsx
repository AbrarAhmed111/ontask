import { existsSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactTestRenderer, create } from 'react-test-renderer'
import { act } from '@/test/renderHook'
import { START_SCRIPT, STARTING, startImages } from '@/lib/startScreen'
import { StartScreen } from './StartScreen'

const attributes = new Set<string>()
const session = new Map<string, string>()
const root = {
  setAttribute: (name: string) => attributes.add(name),
  removeAttribute: (name: string) => attributes.delete(name),
  hasAttribute: (name: string) => attributes.has(name),
}

function openWindow({ standalone = false, ios = false } = {}) {
  vi.stubGlobal('document', { documentElement: root })
  vi.stubGlobal('window', { setTimeout, clearTimeout })
  vi.stubGlobal('navigator', ios ? { standalone: true } : {})
  vi.stubGlobal('matchMedia', () => ({ matches: standalone }))
  vi.stubGlobal('sessionStorage', {
    getItem: (key: string) => session.get(key) ?? null,
    setItem: (key: string, value: string) => session.set(key, value),
  })
  new Function(START_SCRIPT)()
}

beforeEach(() => {
  vi.useFakeTimers()
  attributes.clear()
  session.clear()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('when the start screen shows', () => {
  it('is in the installed app only', () => {
    openWindow()
    expect(attributes.has(STARTING)).toBe(false)
    openWindow({ standalone: true })
    expect(attributes.has(STARTING)).toBe(true)
  })

  it('knows an app on the Home Screen of an iPhone', () => {
    openWindow({ ios: true })
    expect(attributes.has(STARTING)).toBe(true)
  })

  it('is once for each window, not at a reload', () => {
    openWindow({ standalone: true })
    attributes.clear()
    openWindow({ standalone: true })
    expect(attributes.has(STARTING)).toBe(false)
  })

  it('ends by itself when the page never starts', () => {
    openWindow({ standalone: true })
    vi.advanceTimersByTime(8000)
    expect(attributes.has(STARTING)).toBe(false)
  })
})

describe('the start screen', () => {
  it('is in the page the server sends', () => {
    expect(renderToStaticMarkup(<StartScreen />)).toContain('OnTask')
  })

  it('leaves once the logo is drawn, without waiting for the dot', async () => {
    openWindow({ standalone: true })
    let drawn = () => {}
    const animation = (iterations: number, finished: Promise<unknown>) => ({
      effect: { getTiming: () => ({ iterations }) },
      finished,
    })
    const animations = [
      animation(1, new Promise<void>(resolve => (drawn = resolve))),
      animation(Infinity, new Promise(() => {})),
    ]
    let screen!: ReactTestRenderer
    act(() => {
      screen = create(<StartScreen />, {
        createNodeMock: () => ({ getAnimations: () => animations }),
      })
    })
    await act(async () => {
      vi.advanceTimersByTime(3000)
    })
    expect(attributes.has(STARTING)).toBe(true)

    await act(async () => drawn())
    await act(async () => {
      vi.advanceTimersByTime(300)
    })
    expect(attributes.has(STARTING)).toBe(false)
    expect(screen.toJSON()).toBeNull()
  })

  it('is taken out of a page in a browser tab', () => {
    openWindow()
    let screen!: ReactTestRenderer
    act(() => {
      screen = create(<StartScreen />)
    })
    expect(screen.toJSON()).toBeNull()
  })
})

it('has a picture for each iPhone', () => {
  for (const { url } of startImages)
    expect(existsSync(`public${url}`), url).toBe(true)
})
