import type { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { ReactTestRenderer, create } from 'react-test-renderer'
import { act } from '@/test/renderHook'
import type { TurnOnResult } from '@/lib/alerts/device'

const turnPushOn = vi.fn<() => Promise<TurnOnResult>>()
const showErrorToast = vi.fn()
let isPhone = true
let installed = true
let permission = 'default'
vi.mock('@/hooks/useIsPhone', () => ({ useIsPhone: () => isPhone }))
vi.mock('@/lib/browserNotifications', () => ({
  browserPermission: () => permission,
}))
vi.mock('@/lib/toast', () => ({
  showErrorToast: (text: string) => showErrorToast(text),
}))
vi.mock('@/lib/alerts/device', () => ({
  isInstalled: () => installed,
  pushIsOn: () => false,
  pushSupport: () => 'ready',
  subscribeToPush: () => () => {},
  turnPushOn: () => turnPushOn(),
}))
// The real one renders through a portal, which has nowhere to go here.
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={`sheet: ${title}`}>{children}</section>
  ),
}))

import { PushPrompt, offersPush } from './PushPrompt'

describe('the offer to turn on notifications', () => {
  const device = {
    installed: true,
    phone: false,
    support: 'ready',
    permission: 'default',
    hidden: false,
  } as const

  it('is made in the installed app and on a phone, where it can work', () => {
    expect(offersPush(device)).toBe(true)
    expect(offersPush({ ...device, permission: 'granted' })).toBe(true)
    expect(offersPush({ ...device, installed: false })).toBe(false)
    expect(offersPush({ ...device, installed: false, phone: true })).toBe(true)
    expect(
      offersPush({ ...device, phone: true, support: 'install-first' }),
    ).toBe(false)
    expect(offersPush({ ...device, support: 'off-site' })).toBe(false)
    expect(offersPush({ ...device, permission: 'denied' })).toBe(false)
    expect(offersPush({ ...device, hidden: true })).toBe(false)
  })

  it('is not in the page the server sends', () => {
    expect(renderToStaticMarkup(<PushPrompt userId="sam" />)).toBe('')
  })
})

describe('the dialog that asks', () => {
  let page: ReactTestRenderer
  let dialogOpen: boolean

  const open = () =>
    act(() => {
      page = create(<PushPrompt userId="sam" />)
    })
  const wait = () =>
    act(() => {
      vi.advanceTimersByTime(2000)
    })
  const shown = () =>
    page.root.findAllByType('section').map(node => node.props['aria-label'])
  const press = async (label: string) => {
    const button = page.root
      .findAllByType('button')
      .find(node => [node.props.children].flat().includes(label))
    await act(async () => button!.props.onClick())
  }

  const row = ['Turn on notifications']
  const sheet = ['sheet: Turn on notifications', ...row]

  beforeEach(() => {
    vi.useFakeTimers()
    isPhone = true
    installed = true
    permission = 'default'
    dialogOpen = false
    turnPushOn.mockReset()
    showErrorToast.mockReset()
    const values = new Map<string, string>()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => values.get(key) ?? null,
        setItem: (key: string, value: string) => values.set(key, value),
      },
    })
    vi.stubGlobal('document', {
      querySelector: () => (dialogOpen ? {} : null),
    })
  })
  afterEach(() => {
    act(() => page.unmount())
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('asks once, and leaves the row after "Not now"', async () => {
    open()
    expect(shown()).toEqual(row)
    wait()
    expect(shown()).toEqual(sheet)
    await press('Not now')
    expect(shown()).toEqual(row)

    act(() => page.unmount())
    open()
    wait()
    expect(shown()).toEqual(row)
  })

  it('waits until another dialog is closed', () => {
    dialogOpen = true
    open()
    wait()
    expect(shown()).toEqual(row)
    dialogOpen = false
    wait()
    expect(shown()).toEqual(sheet)
  })

  it('stays to try again when it failed', async () => {
    turnPushOn.mockResolvedValue('failed')
    open()
    wait()
    await press('Turn on notifications')
    expect(showErrorToast).toHaveBeenCalledOnce()
    expect(shown()).toEqual(sheet)
  })

  it('goes away when the phone blocks it', async () => {
    turnPushOn.mockImplementation(async () => {
      permission = 'denied'
      return 'blocked'
    })
    open()
    wait()
    await press('Turn on notifications')
    expect(shown()).toEqual([])
  })

  it('asks in the installed app on a computer too', () => {
    isPhone = false
    open()
    wait()
    expect(shown()).toEqual(sheet)
  })

  it('never asks in a browser tab on a computer', () => {
    isPhone = false
    installed = false
    open()
    wait()
    expect(shown()).toEqual([])
  })
})
