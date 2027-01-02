import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// The module remembers which workspace is open, so each test gets its own.
type Module = typeof import('@/lib/navigation/withinWorkspace')
let within: Module
const pushState = vi.fn()
const replaceState = vi.fn()

beforeEach(async () => {
  vi.resetModules()
  pushState.mockClear()
  replaceState.mockClear()
  vi.stubGlobal('window', {
    location: new URL('https://ontask.test/workspaces/team/tasks?view=list'),
    history: { pushState, replaceState },
  })
  within = await import('@/lib/navigation/withinWorkspace')
})
afterEach(() => vi.unstubAllGlobals())

const open = () =>
  within.workspaceIsOpen({
    base: '/workspaces/team',
    has: page => ['', 'tasks', 'events', 'projects/p1'].includes(page),
  })

describe('openWithin', () => {
  it('opens a page of the open workspace by changing the address only', () => {
    open()
    expect(within.openWithin('/workspaces/team/events?new')).toBe(true)
    expect(pushState).toHaveBeenCalledWith(
      null,
      '',
      '/workspaces/team/events?new',
    )
    expect(within.startsAtTop()).toBe(true)
    expect(within.startsAtTop()).toBe(false)
  })

  it('opens the Overview and a project', () => {
    open()
    expect(within.openWithin('/workspaces/team')).toBe(true)
    expect(within.openWithin('/workspaces/team/projects/p1')).toBe(true)
    expect(pushState).toHaveBeenCalledTimes(2)
  })

  it('leaves everything else to the router', () => {
    expect(within.openWithin('/workspaces/team/events')).toBe(false)
    const close = open()
    for (const href of [
      '/workspaces',
      '/workspaces/team-two',
      '/workspaces/other/events',
      '/workspaces/team/today',
      '/workspaces/team/events#there',
      'https://elsewhere.test/workspaces/team/events',
    ])
      expect(within.openWithin(href)).toBe(false)
    close()
    expect(within.openWithin('/workspaces/team/events')).toBe(false)
    expect(pushState).not.toHaveBeenCalled()
  })

  it('stays where the reader is when only the search part changes', () => {
    open()
    expect(within.openWithin('/workspaces/team/tasks?task=1')).toBe(true)
    expect(within.startsAtTop()).toBe(false)
  })

  it('adds nothing to the history for the page that is open', () => {
    open()
    expect(within.openWithin('/workspaces/team/tasks?view=list')).toBe(true)
    expect(pushState).not.toHaveBeenCalled()
  })

  it('loads the next page from the server once there is a newer version', () => {
    open()
    within.newVersionIsOut()
    expect(within.openWithin('/workspaces/team/events')).toBe(false)
  })
})
