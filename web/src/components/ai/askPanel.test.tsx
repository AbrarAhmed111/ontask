import { ReactNode } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AskProvider } from '@/components/ai/AskProvider'
import { useAskPanel } from '@/components/ai/AskPanelContext'
import type { AskEvent, Proposal } from '@/lib/ai/answer'

const mocks = vi.hoisted(() => ({
  detail: {} as Record<string, unknown>,
  cache: new Map<string, { data: unknown; cachedAt: number }>(),
  save: vi.fn(),
}))
vi.mock('next/link', () => ({
  default: ({ prefetch: _, ...props }: Record<string, unknown>) => (
    <a {...props} />
  ),
}))
vi.mock('@/components/workspaces/WorkspaceDetailContext', () => ({
  useWorkspaceDetail: () => mocks.detail,
}))
vi.mock('@/components/workspaces/AssigneePicker', () => ({
  AssigneePicker: () => null,
}))
vi.mock('@/components/ui/SelectMenu', () => ({ SelectMenu: () => null }))
vi.mock('@/lib/ai/actions', () => ({ saveProposal: mocks.save }))
vi.mock('@/lib/cache/cacheStore', () => ({
  getCacheEpoch: () => 0,
  readCache: async (...key: string[]) => mocks.cache.get(key.join()),
  writeCache: async (u: string, e: string, s: string, data: unknown) =>
    void mocks.cache.set([u, e, s].join(), { data, cachedAt: Date.now() }),
  deleteCache: async (...key: string[]) => void mocks.cache.delete(key.join()),
}))

type Node = { children: unknown[] }
const words = (node: Node): string =>
  node.children
    .map(child => (typeof child === 'string' ? child : words(child as Node)))
    .join('')
let page: ReactTestRenderer
let panel: ReturnType<typeof useAskPanel>
const fetched = vi.fn()
const Opener = ({ children }: { children?: ReactNode }) => {
  panel = useAskPanel()
  return <>{children}</>
}

const task = {
  id: 'a',
  title: 'Fix login',
  status: 'queued' as const,
  open: true,
  priority: null,
  dueOn: '2099-01-04',
  dueTime: null,
  people: ['me', 'sara'],
}
const text = (line: string, more: Record<string, unknown> = {}) =>
  ({ type: 'text', text: line, names: [], tasks: [], ...more }) as AskEvent
const end = (proposal: Proposal | null = null, followUps: string[] = []) =>
  ({ type: 'end', followUps, proposal, complete: true }) as AskEvent
const answers = (...events: AskEvent[]) =>
  fetched.mockResolvedValueOnce(
    new Response(events.map(e => JSON.stringify(e)).join('\n')),
  )
// An answer that waits to be written on.
const slowly = () => {
  let to!: ReadableStreamDefaultController<Uint8Array>
  fetched.mockImplementationOnce(async (_, { signal }) => {
    const body = new ReadableStream<Uint8Array>({
      start: controller => void (to = controller),
    })
    signal.addEventListener('abort', () =>
      to.error(new DOMException('', 'AbortError')),
    )
    return new Response(body)
  })
  return (event: AskEvent) =>
    act(async () => {
      to.enqueue(new TextEncoder().encode(`${JSON.stringify(event)}\n`))
      if (event.type === 'end') to.close()
      await new Promise(resolve => setTimeout(resolve))
    })
}
const settled = () =>
  act(async () => void (await new Promise(resolve => setTimeout(resolve, 5))))
const sent = (call: number) => JSON.parse(fetched.mock.calls[call][1].body)
const log = () => words(page.root.findByProps({ role: 'log' }))
const button = (label: string) =>
  page.root
    .findAllByType('button')
    .find(b => words(b).trim() === label || b.props['aria-label'] === label)
const press = async (label: string) => {
  await act(async () =>
    button(label)!.props.onClick({ preventDefault: () => {} }),
  )
  await settled()
}
const open = async (question?: string) => {
  await act(async () => panel!.open(question))
  await settled()
}
const mount = async (detail: Record<string, unknown> = {}) => {
  mocks.detail = {
    user: { id: 'me' },
    workspaceId: 'ws',
    workspace: {
      id: 'ws',
      name: 'Acme',
      slug: 'acme',
      type: 'shared',
      timezone: 'UTC',
      aiEnabled: true,
    },
    members: [
      { userId: 'me', fullName: 'Alice' },
      { userId: 'sara', fullName: 'Sara' },
    ],
    isPersonal: false,
    can: () => true,
    ...detail,
  }
  await act(async () => {
    page = create(
      <AskProvider>
        <Opener />
      </AskProvider>,
      { createNodeMock: () => ({ focus: () => {} }) },
    )
  })
}

beforeEach(() => {
  fetched.mockReset()
  mocks.save.mockReset()
  mocks.cache.clear()
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('window', globalThis)
  vi.stubGlobal('document', { activeElement: null })
  vi.stubGlobal('HTMLElement', class {})
})
afterEach(() => {
  act(() => page?.unmount())
  vi.unstubAllGlobals()
})

describe('Ask OnTask', () => {
  it('is not there when AI is off', async () => {
    await mount({ workspace: { aiEnabled: false } })
    expect(panel).toBeNull()
  })

  it('shows an answer line by line, its tasks as rows and what to ask next', async () => {
    await mount()
    const write = slowly()
    await open('What is late?')
    expect(log()).toContain('Looking…')
    await write(text('One is late:'))
    expect(log()).toContain('One is late:')
    expect(button('Stop')).toBeDefined()
    await write(
      text('- [[task:a]]: most urgent of yours', {
        names: [{ kind: 'task', id: 'a', name: 'Fix login' }],
        tasks: [task],
      }),
    )
    await write(end(null, ['Who is on it?']))
    const row = page.root
      .findAllByType('a')
      .find(a => a.props.href === '/workspaces/acme/tasks?task=a')!
    expect(words(row)).toBe('Fix login')
    expect(log()).toContain('most urgent of yours')
    expect(log()).toContain('With Alice, Sara')

    answers(text('Sara.'), end())
    await press('Who is on it?')
    expect(sent(1)).toMatchObject({
      question: 'Who is on it?',
      history: [
        { role: 'person', text: 'What is late?' },
        {
          role: 'assistant',
          text: 'One is late:\n- [[task:a]]: most urgent of yours',
        },
      ],
    })
    expect(log()).toContain('Sara.')
    // Under the newest answer only.
    expect(button('Who is on it?')).toBeUndefined()
  })

  it('offers the places an answer names', async () => {
    await mount()
    answers(
      text('Open [[place:general]].', {
        names: [{ kind: 'place', id: 'general', name: 'Settings → General' }],
      }),
      end(),
    )
    await open('How can I leave?')
    const link = page.root
      .findAllByType('a')
      .find(a => words(a).startsWith('Open Settings'))!
    expect(link.props.href).toBe('/workspaces/acme/settings?workspace-settings')
  })

  it('stops, keeps what there is, and tries again in its place', async () => {
    await mount()
    const write = slowly()
    await open('Why?')
    await write(text('Because'))
    await press('Stop')
    expect(log()).toContain('Because')
    expect(log()).toContain('Stopped.')
    answers(text('Another.'), end())
    await press('Try again')
    expect(sent(1)).toMatchObject({ question: 'Why?', history: [] })
    expect(log()).not.toContain('Because')
    expect(log().match(/Why\?/g)).toHaveLength(1)
    expect(log()).toContain('Another.')
  })

  it('says why there is no answer', async () => {
    await mount()
    fetched.mockResolvedValueOnce(
      new Response('{"error":"That is all for this hour."}', { status: 429 }),
    )
    await open('Why?')
    expect(words(page.root.findByProps({ role: 'alert' }))).toContain(
      'That is all for this hour.',
    )
    answers({ type: 'error', error: 'Not available.' })
    await press('Try again')
    expect(words(page.root.findByProps({ role: 'alert' }))).toContain(
      'Not available.',
    )
  })

  it('goes on while it is closed, and is kept for this person only', async () => {
    await mount()
    const write = slowly()
    await open('Hello?')
    await act(async () => panel!.close())
    await write(text('Kept.'))
    await write(end())
    act(() => page.unmount())
    await mount()
    await open()
    expect(log()).toContain('Kept.')
    act(() => page.unmount())
    await mount({ user: { id: 'other' } })
    await open()
    expect(log()).toContain('How can I help?')
    act(() => page.unmount())
    await mount()
    await open()
    await press('New chat')
    expect(log()).not.toContain('Kept.')
    expect(mocks.cache.size).toBe(0)
  })

  it('forgets a conversation after 30 days', async () => {
    mocks.cache.set('me,ask,ws', {
      data: [{ role: 'person', text: 'Old?', names: [] }],
      cachedAt: Date.now() - 31 * 86_400_000,
    })
    await mount()
    await open()
    expect(log()).not.toContain('Old?')
  })
})

describe('a proposal', () => {
  const change: Proposal = {
    kind: 'change_date',
    task,
    dueOn: '2099-01-05',
    dueTime: null,
  }
  const propose = async (proposal: Proposal) => {
    await mount()
    answers(text('Ready to save.'), end(proposal))
    await open('Move it to Monday')
  }

  it('saves nothing until the button is pressed, and then once', async () => {
    await propose(change)
    expect(log()).toContain('Sun, Jan 4, 2099')
    expect(log()).toContain('Mon, Jan 5, 2099')
    expect(mocks.save).not.toHaveBeenCalled()
    mocks.save.mockResolvedValue({ done: { id: 'a', name: 'Fix login' } })
    await press('Change date')
    expect(mocks.save).toHaveBeenCalledTimes(1)
    expect(mocks.save).toHaveBeenCalledWith(
      change,
      expect.objectContaining({ workspaceId: 'ws', userId: 'me' }),
    )
    expect(log()).toContain('Date changed: Fix login')
    expect(button('Change date')).toBeUndefined()
    // It would take away what was done.
    expect(button('Try again')).toBeUndefined()
  })

  it('tells the next question what became of it', async () => {
    await propose(change)
    await press('Cancel')
    expect(mocks.save).not.toHaveBeenCalled()
    expect(log()).toContain('not saved')
    answers(text('Fine.'), end())
    await open('Thanks')
    expect(sent(1).history[1].text).toContain(
      'You proposed another date for [[task:a]], due 2099-01-05.',
    )
    expect(sent(1).history[1].text).toContain('nothing was changed')
    expect(sent(1).names).toContainEqual({
      kind: 'task',
      id: 'a',
      name: 'Fix login',
    })
  })

  it('shows what changed meanwhile and asks again', async () => {
    await propose(change)
    mocks.save.mockResolvedValueOnce({
      changed: { ...change, task: { ...task, dueOn: '2099-02-01' } },
    })
    await press('Change date')
    expect(log()).toContain('changed in the meantime')
    expect(log()).toContain('Feb 1, 2099')
    mocks.save.mockResolvedValueOnce({ error: 'You no longer may.' })
    await press('Change date')
    expect(words(page.root.findByProps({ role: 'alert' }))).toContain(
      'You no longer may.',
    )
    expect(button('Change date')).toBeDefined()
  })

  it('is not offered again after a reload', async () => {
    await propose(change)
    act(() => page.unmount())
    await mount()
    await open()
    expect(log()).toContain('too old by now')
    expect(button('Change date')).toBeUndefined()
  })

  it('lets a new task be changed first', async () => {
    await propose({
      kind: 'add_task',
      title: 'Call Sara',
      dueOn: '2099-01-09',
      dueTime: null,
      remind: true,
      people: ['me'],
      priority: null,
      goalId: null,
      goals: [],
    })
    const name = page.root
      .findAllByType('input')
      .find(input => input.props.value === 'Call Sara')!
    act(() => name.props.onChange({ target: { value: 'Ring Sara' } }))
    mocks.save.mockResolvedValue({ done: { id: 'n', name: 'Ring Sara' } })
    await press('Add task')
    expect(mocks.save.mock.calls[0][0]).toMatchObject({
      title: 'Ring Sara',
      remind: true,
    })
    expect(log()).toContain('Added: Ring Sara')
  })

  it('says that others still have a part', async () => {
    await propose({ kind: 'finish', task })
    expect(log()).toContain('This finishes your part. Also on it: Sara.')
  })
})
