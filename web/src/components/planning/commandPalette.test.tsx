import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CommandPalette } from '@/components/planning/CommandPalette'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }))
vi.mock('@/lib/navigation/pending', () => ({ navigationStarted: vi.fn() }))
vi.mock('next/link', () => ({
  default: ({ prefetch: _, ...props }: Record<string, unknown>) => (
    <a {...props} />
  ),
}))
vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

const found = (id: string, title: string) => ({
  kind: 'task',
  id,
  title,
  status: 'queued',
  goal_id: null,
  goal_name: null,
  workspace_id: 'ws',
  workspace_name: 'Acme',
  workspace_slug: 'acme',
  workspace_type: 'shared',
  workspace_accent: 'ocean',
})
const TASKS = [found('1', 'Fix login'), found('2', 'Write login help')]

let page: ReactTestRenderer
const keyListeners = new Set<(event: unknown) => void>()
let dialogOpen = false

const wait = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
const shortcut = (over: Record<string, unknown> = {}) => {
  const event = {
    key: 'k',
    code: 'KeyK',
    ctrlKey: true,
    metaKey: false,
    shiftKey: false,
    altKey: false,
    defaultPrevented: false,
    preventDefault: vi.fn(),
    ...over,
  }
  act(() => [...keyListeners].forEach(listener => listener(event)))
  return event
}
const input = () => page.root.findByType('input')
const isOpen = () => page.root.findAllByType('input').length > 0
const options = () =>
  page.root.findAll(
    node => typeof node.type === 'string' && node.props.role === 'option',
  )
const text = (node: { children: unknown[] }): string =>
  node.children
    .map(child =>
      typeof child === 'string'
        ? child
        : text(child as { children: unknown[] }),
    )
    .join('')
const active = () =>
  options()
    .filter(option => option.props['aria-selected'])
    .map(text)
const type = (value: string) =>
  act(() => input().props.onChange({ target: { value } }))
const press = (key: string, over: Record<string, unknown> = {}) => {
  const event = {
    key,
    nativeEvent: { isComposing: false },
    preventDefault: vi.fn(),
    ...over,
  }
  act(() => input().props.onKeyDown(event))
  return event
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  push.mockClear()
  keyListeners.clear()
  dialogOpen = false
  stubBrowser()
  vi.stubGlobal('document', {
    addEventListener: (_: string, listener: (event: unknown) => void) =>
      keyListeners.add(listener),
    removeEventListener: (_: string, listener: (event: unknown) => void) =>
      keyListeners.delete(listener),
    querySelector: () => (dialogOpen ? {} : null),
    getElementById: () => null,
  })
  fakeSupabase.reset()
  fakeSupabase.setRows(
    'workspaces',
    [
      { id: 'ws', name: 'Acme', slug: 'acme', type: 'shared', accent: 'ocean' },
      { id: 'me', name: 'Mine', slug: 'x', type: 'personal', accent: 'forest' },
    ].map(row => ({ ...row, 'workspace_members.user_id': 'me' })),
  )
  fakeSupabase.onRpc('search_my_workspaces', args => ({
    error: null,
    data: TASKS.filter(row =>
      row.title.toLowerCase().includes(String(args.p_query)),
    ),
  }))
  act(() => {
    page = create(<CommandPalette userId="me" workspaceId="ws" />)
  })
})
afterEach(() => {
  act(() => page.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('CommandPalette', () => {
  it('opens and closes with Ctrl+K, Command+K, and on any keyboard', () => {
    expect(shortcut().preventDefault).toHaveBeenCalled()
    expect(isOpen()).toBe(true)
    shortcut({ ctrlKey: false, metaKey: true })
    expect(isOpen()).toBe(false)
    shortcut({ key: '\u06A9' })
    expect(isOpen()).toBe(true)
  })

  it('leaves other keys, and other dialogs, alone', () => {
    shortcut({ ctrlKey: false })
    shortcut({ shiftKey: true })
    shortcut({ key: 'j', code: 'KeyJ' })
    // A "t" where a "k" is on another layout.
    shortcut({ key: 't' })
    expect(isOpen()).toBe(false)
    dialogOpen = true
    expect(shortcut().preventDefault).not.toHaveBeenCalled()
    expect(isOpen()).toBe(false)
  })

  it('asks once typing pauses, and lists only what fits meanwhile', async () => {
    shortcut()
    await wait(0)
    expect(options().map(text)).toContain('Task: Fix loginAcme')
    type('w')
    // The answer to "" is still the one in hand.
    expect(options().map(text)).not.toContain('Task: Fix loginAcme')
    expect(options().map(text)).toContain('Task: Write login helpAcme')
    type('write')
    await wait(200)
    const asked = fakeSupabase.rpcCalls.map(
      call => `${call.name}: ${call.args.p_query}`,
    )
    // The text of notes and messages only once there is enough to look for.
    expect(asked).toEqual([
      'search_my_workspaces: ',
      'search_my_workspaces: write',
      'search_my_content: write',
    ])
  })

  it('works by keyboard alone', async () => {
    shortcut()
    type('login')
    await wait(200)
    expect(active()).toEqual(['Task: Fix loginAcme'])
    press('ArrowDown')
    expect(active()).toEqual(['Task: Write login helpAcme'])
    press('ArrowDown')
    expect(active()).toEqual(['Task: Fix loginAcme'])
    press('ArrowUp')
    press('Enter')
    expect(push).toHaveBeenCalledWith('/workspaces/acme/tasks?task=2')
    expect(isOpen()).toBe(false)
  })

  it('leaves Enter to an input method that is composing', async () => {
    shortcut()
    await wait(0)
    press('Enter', { nativeEvent: { isComposing: true } })
    expect(push).not.toHaveBeenCalled()
  })

  it('asks where a new task goes', async () => {
    shortcut()
    type('add')
    await wait(200)
    press('Enter')
    expect(options().map(text)).toEqual([
      'Workspace: Acme',
      'Workspace: Personal Workspace',
    ])
    press('Backspace')
    expect(options().map(text)).toContain('Add a task')
    type('add')
    press('Enter')
    press('Enter')
    expect(push).toHaveBeenCalledWith('/workspaces/acme/tasks?new')
  })

  it('says so when nothing fits, and when it could not look', async () => {
    shortcut()
    type('zzz')
    await wait(200)
    expect(text(page.root)).toContain('Nothing found for “zzz”.')
    fakeSupabase.onRpc('search_my_workspaces', () => ({
      error: { message: 'offline' },
    }))
    type('today')
    await wait(200)
    expect(text(page.root)).toContain('search everything')
    // Pages still work.
    expect(options().map(text)).toEqual(['Page: Today'])
  })
})
