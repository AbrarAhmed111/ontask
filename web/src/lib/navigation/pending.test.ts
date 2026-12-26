import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  GIVE_UP_MS,
  leavesPlace,
  linkOpenedBy,
  navigatingTo,
  navigationEnded,
  navigationStarted,
  opensPage,
  subscribeToNavigation,
} from '@/lib/navigation/pending'

const HERE = 'https://ontask.test/workspaces/acme?view=board'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', { location: { href: HERE } })
})
afterEach(() => {
  navigationEnded()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a page on its way', () => {
  it('is said from the start until the page is there', () => {
    const heard = vi.fn()
    const stop = subscribeToNavigation(heard)
    navigationStarted('/workspaces/acme/tasks?new')
    expect(navigatingTo()).toBe('/workspaces/acme/tasks')
    navigationEnded()
    expect(navigatingTo()).toBeNull()
    expect(heard).toHaveBeenCalledTimes(2)
    stop()
  })

  it('is given up on', () => {
    navigationStarted('/workspaces')
    vi.advanceTimersByTime(GIVE_UP_MS)
    expect(navigatingTo()).toBeNull()
  })

  it('is not one that is open already, or on another site', () => {
    expect(opensPage(HERE, HERE)).toBe(false)
    expect(opensPage(HERE, '#top')).toBe(false)
    expect(opensPage(HERE, 'https://example.com/')).toBe(false)
    expect(opensPage(HERE, 'http://[')).toBe(false)
    expect(opensPage(HERE, '/workspaces/acme?view=list')).toBe(true)
  })
})

describe('a page in another place', () => {
  it('is another workspace, project or the hub', () => {
    expect(leavesPlace('/workspaces', '/workspaces/acme')).toBe(true)
    expect(leavesPlace('/workspaces/acme/tasks', '/workspaces')).toBe(true)
    expect(leavesPlace('/workspaces/acme', '/workspaces/other')).toBe(true)
    expect(leavesPlace('/workspaces', '/projects/1')).toBe(true)
    expect(leavesPlace('/workspaces/acme', '/workspaces/acme/tasks')).toBe(
      false,
    )
    expect(leavesPlace('/workspaces', '/privacy')).toBe(false)
  })
})

describe('the link a click opens', () => {
  const click = (link: object | null, keys = {}) =>
    linkOpenedBy({
      button: 0,
      metaKey: false,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      target: { closest: () => link } as unknown as EventTarget,
      ...keys,
    })
  const link = (more = {}) => ({
    href: 'https://ontask.test/workspaces',
    target: '',
    hasAttribute: () => false,
    ...more,
  })

  it('is the one in this window', () => {
    expect(click(link())).toBe('https://ontask.test/workspaces')
    expect(click(link({ target: '_blank' }))).toBeNull()
    expect(click(link({ hasAttribute: () => true }))).toBeNull()
    expect(click(link(), { ctrlKey: true })).toBeNull()
    expect(click(link(), { button: 1 })).toBeNull()
    expect(click(null)).toBeNull()
  })
})
