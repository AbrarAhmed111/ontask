import type { ReactElement, ReactNode } from 'react'
import { act, create, ReactTestRenderer } from 'react-test-renderer'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AskModal } from '@/components/ai/AskModal'
import { ReferencedLines } from '@/components/ai/ReferencedText'
import { SuggestTasksModal } from '@/components/ai/SuggestTasksModal'
import { SummaryCard } from '@/components/reports/SummaryCard'
import type { BriefView } from '@/hooks/useWorkspaceBrief'
import type { Named } from '@/lib/ai/references'

vi.mock('next/link', () => ({
  default: ({ prefetch: _, ...props }: Record<string, unknown>) => (
    <a {...props} />
  ),
}))
vi.mock('@/components/ui/Modal', () => ({
  Modal: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}))

const names: Named[] = [
  { kind: 'task', id: 'a', name: 'Fix login' },
  { kind: 'goal', id: 'g', name: 'Launch' },
  { kind: 'project', id: 'p', name: 'Website' },
  { kind: 'person', id: 's', name: 'Sara' },
]
type Node = { children: unknown[] }
const words = (node: Node): string =>
  node.children
    .map(child => (typeof child === 'string' ? child : words(child as Node)))
    .join('')

let page: ReactTestRenderer
const fetched = vi.fn()
const answer = (status: number, body: unknown) =>
  fetched.mockResolvedValueOnce({
    ok: status < 400,
    status,
    json: async () => body,
  })
const sent = (call: number) => JSON.parse(fetched.mock.calls[call][1].body)
const button = (label: string) =>
  page.root
    .findAllByType('button')
    .find(b => words(b).includes(label) || b.props['aria-label'] === label)
const press = (label: string) =>
  act(async () => button(label)!.props.onClick({ preventDefault: () => {} }))
const render = (element: ReactElement) =>
  act(async () => {
    page = create(element, {
      createNodeMock: () => ({ focus: () => {}, scrollIntoView: () => {} }),
    })
  })

beforeEach(() => {
  fetched.mockReset()
  vi.stubGlobal('fetch', fetched)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})
afterEach(() => {
  act(() => page?.unmount())
  vi.unstubAllGlobals()
})

describe('ReferencedLines', () => {
  it('links what it names, and makes lists of dashes and numbers', () => {
    const html = renderToStaticMarkup(
      <ReferencedLines
        text={
          '[[person:s]] works on:\n- [[task:a]]\n- [[goal:g]]\n\n1. [[project:p]]\nDone.'
        }
        names={names}
        base="/workspaces/acme"
      />,
    )
    expect(html).toContain('href="/workspaces/acme/tasks?task=a"')
    expect(html).toContain('href="/workspaces/acme?goal=g"')
    expect(html).toContain('href="/workspaces/acme/projects/p"')
    expect(html).toContain('Sara</span> works on:')
    expect(html.match(/<li>/g)).toHaveLength(3)
    expect(html.match(/<p>/g)).toHaveLength(2)
  })
})

describe('AskModal', () => {
  const modal = (userId: string, firstQuestion?: string) => (
    <AskModal
      userId={userId}
      workspace={{ id: 'ws', name: 'Acme', slug: 'acme', type: 'shared' }}
      firstQuestion={firstQuestion}
      onClose={() => {}}
    />
  )
  const log = () => words(page.root.findByProps({ role: 'log' }))

  it('asks the question it was opened with, once, and shows the answer', async () => {
    answer(200, { answer: '[[person:s]] has [[task:a]].', names })
    await render(modal('one', 'What is late?'))
    await act(async () => page.update(modal('one', 'What is late?')))
    expect(fetched).toHaveBeenCalledTimes(1)
    expect(sent(0)).toEqual({
      workspaceId: 'ws',
      question: 'What is late?',
      history: [],
      names: [],
    })
    expect(log()).toContain('Sara has Fix login.')
  })

  it('sends the conversation along with the next question', async () => {
    answer(200, { answer: 'Yes.', names: [] })
    await render(modal('two', 'Is it done?'))
    answer(200, { answer: 'By Sara.', names: [] })
    act(() =>
      page.root
        .findByType('textarea')
        .props.onChange({ target: { value: ' By whom? ' } }),
    )
    await act(async () =>
      page.root.findByType('form').props.onSubmit({ preventDefault: () => {} }),
    )
    expect(sent(1)).toMatchObject({
      question: 'By whom?',
      history: [
        { role: 'person', text: 'Is it done?' },
        { role: 'assistant', text: 'Yes.' },
      ],
    })
  })

  it('says why there is no answer and asks again without repeating itself', async () => {
    answer(429, { error: 'That is all for this hour.' })
    await render(modal('three', 'Why?'))
    expect(words(page.root.findByProps({ role: 'alert' }))).toContain(
      'That is all for this hour.',
    )
    answer(200, { answer: 'Because.', names: [] })
    await press('Ask again')
    expect(sent(1).history).toEqual([])
    expect(log().match(/Why\?/g)).toHaveLength(1)
    expect(log()).toContain('Because.')
  })

  it('keeps the conversation of this visit for this person only', async () => {
    answer(200, { answer: 'Kept.', names: [] })
    await render(modal('four', 'Hello?'))
    act(() => page.unmount())
    await render(modal('four'))
    expect(log()).toContain('Kept.')
    await press('Start over')
    expect(log()).not.toContain('Kept.')
    act(() => page.unmount())
    await render(modal('five'))
    expect(log()).toContain('What is late, and why?')
  })
})

describe('SuggestTasksModal', () => {
  it('adds only what is ticked, as reworded', async () => {
    const onAdd = vi.fn()
    answer(200, {
      tasks: [
        { title: 'Pick a date', note: 'With sales', priority: 'high' },
        { title: 'Tell people', note: '', priority: null },
        { title: 'Party', note: '', priority: null },
      ],
    })
    await render(
      <SuggestTasksModal
        goal={{ id: 'g', name: 'Launch' }}
        onAdd={onAdd}
        onClose={() => {}}
      />,
    )
    expect(sent(0)).toEqual({ goalId: 'g', wish: '' })
    const input = (label: string, at: number) =>
      page.root.findAll(
        n => n.type === 'input' && n.props['aria-label'] === label,
      )[at]
    act(() =>
      input('Title', 0).props.onChange({ target: { value: 'Pick the day ' } }),
    )
    act(() =>
      input('Add “Party”', 0).props.onChange({ target: { checked: false } }),
    )
    act(() => input('Title', 1).props.onChange({ target: { value: ' ' } }))
    expect(button('Add 1 task')).toBeTruthy()
    const event = { preventDefault: () => {} }
    act(() => page.root.findAllByType('form')[1].props.onSubmit(event))
    expect(onAdd).toHaveBeenCalledWith(event, [
      { title: 'Pick the day', note: 'With sales', priority: 'high' },
    ])
  })
})

describe('SummaryCard', () => {
  const view: BriefView = {
    source: 'ai',
    generatedAt: '2026-12-26T10:00:00Z',
    brief: {
      headline: 'Login is fixed',
      summary: ['[[person:s]] finished [[task:a]].'],
      next: ['Finish [[task:b]].'],
    },
    facts: {
      workspace: 'Acme',
      shared: true,
      today: '2026-12-26',
      as_of: '2026-12-26T10:00:00Z',
      active: true,
      people: [{ id: 's', name: 'Sara Khan' }],
      finished_projects: [],
      finished_goals: [],
      worked_goals: [],
      finished_count: 9,
      finished_tasks: [
        { id: 'a', title: 'Fix login', people: ['s'], goal: null },
      ],
      state: {
        open_count: 1,
        late_count: 1,
        soon_count: 0,
        blocked_count: 0,
        late: [
          {
            id: 'b',
            title: 'Pay invoice',
            people: ['s'],
            due_on: '2026-12-24',
          },
        ],
        soon: [],
        unassigned: [],
        blocked: [],
        busy: [],
        projects: [],
        goals: [],
      },
    },
  }
  const card = (over: Partial<Parameters<typeof SummaryCard>[0]> = {}) =>
    renderToStaticMarkup(
      <SummaryCard
        view={view}
        busy={false}
        failed={false}
        base="/workspaces/acme"
        {...over}
      />,
    )
  const plain = (html: string) => html.replace(/<[^>]+>/g, '')

  it('says how it went, what needs attention and what comes next', () => {
    const text = plain(card())
    expect(text).toContain('Login is fixed')
    expect(text).toContain('Sara finished Fix login.')
    expect(text).toContain('Pay invoice2 days late · Sara')
    expect(text).toContain('Finish Pay invoice.')
    expect(text).toContain('and 8 more')
  })

  it('says who wrote it, and offers a new one only where that helps', () => {
    expect(card()).toContain('Written by AI')
    expect(card({ view: { ...view, source: 'rules' } })).not.toContain(
      'Written by AI',
    )
    expect(plain(card())).not.toContain('Update')
    expect(plain(card({ onRefresh: () => {} }))).toContain('Update')
  })

  it('says when it could not be written', () => {
    expect(plain(card({ view: null, failed: true }))).toContain(
      'Couldn’t write the summary',
    )
    expect(plain(card({ failed: true }))).toContain('This is the last one')
  })
})
