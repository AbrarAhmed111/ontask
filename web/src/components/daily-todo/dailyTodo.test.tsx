import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DailyTodo } from '@/components/daily-todo/DailyTodo'
import type { DailyTodo as Todo } from '@/lib/dailyTodos'

const page = vi.hoisted(() => ({
  isPersonal: true,
  board: {} as Record<string, unknown>,
  dayStart: { time: '00:00', available: true, settled: true },
}))
vi.mock('@/components/workspaces/WorkspaceDetailContext', () => ({
  useWorkspaceDetail: () => ({
    user: { id: 'me' },
    workspace: { timezone: 'UTC' },
    isPersonal: page.isPersonal,
  }),
}))
vi.mock('@/hooks/useToday', () => ({ useToday: () => '2026-03-02' }))
vi.mock('@/hooks/useDayStart', () => ({ useDayStart: () => page.dayStart }))
vi.mock('@/hooks/useDailyTodos', () => ({ useDailyTodos: () => page.board }))

const todo = (id: string, over: Partial<Todo> = {}): Todo => ({
  id,
  title: id,
  day: '2026-03-02',
  position: 1,
  completedAt: null,
  carriedFrom: [],
  taskId: null,
  repeats: false,
  createdAt: '2026-03-01T10:00:00Z',
  ...over,
})
const show = (todos: Todo[], over: Record<string, unknown> = {}) => {
  page.board = {
    todos,
    ready: true,
    available: true,
    loadError: null,
    error: null,
    completeTodo: () => {},
    repeatTodo: () => {},
    ...over,
  }
  return renderToStaticMarkup(<DailyTodo onCreateTask={() => {}} />)
}

beforeEach(() => {
  page.isPersonal = true
  page.dayStart = { time: '00:00', available: true, settled: true }
})

describe('DailyTodo', () => {
  it('shows the day, the progress and both lists', () => {
    const html = show([
      todo('Apply for jobs', { carriedFrom: ['2026-03-01'] }),
      todo('Exercise', { completedAt: '2026-03-02T09:00:00Z', position: 2 }),
      todo('Call the bank', { day: '2026-03-03' }),
    ])
    expect(html).toContain('Monday, March 2')
    expect(html).toContain('aria-valuetext="1 of 2 done"')
    expect(html).toContain('yesterday')
    expect(html).toContain('line-through')
    expect(html.match(/type="checkbox"/g)).toHaveLength(2)
    expect(html.indexOf('Call the bank')).toBeGreaterThan(
      html.indexOf('id="daily-todo-tomorrow"'),
    )
  })

  it('invites to write something down when the board is clear', () => {
    const html = show([])
    expect(html).toContain('Your board is clear.')
    expect(html).toContain('Add something you want to accomplish today...')
  })

  it('offers a task once, and not for what is done', () => {
    const offers = (over: Partial<Todo>) =>
      show([todo('a', over)]).includes('Create a task from a')
    expect(offers({})).toBe(true)
    expect(offers({ taskId: 't' })).toBe(false)
    expect(offers({ completedAt: '2026-03-02T09:00:00Z' })).toBe(false)
  })

  it('says what comes back every day', () => {
    expect(show([todo('a')])).toContain('Repeat daily: a')
    const html = show([todo('a', { repeats: true })])
    expect(html).toContain('Comes back every day')
    expect(html).toContain('Stop repeating: a')
  })

  it('says when the new day starts, unless that is midnight', () => {
    expect(show([])).not.toContain('new day at')
    page.dayStart.time = '12:00'
    expect(show([])).toContain('new day at 12:00 PM')
  })

  it('offers neither before the database can do it', () => {
    page.dayStart.available = false
    const html = show([todo('a')])
    expect(html).not.toContain('Repeat daily')
    expect(html).not.toContain('New day starts at')
  })

  it('says when it is loading, and when it could not be read', () => {
    expect(show([], { ready: false })).toContain('Loading your Daily Todo')
    const broken = show([], { loadError: "Couldn't load your Daily Todo." })
    expect(broken).toContain('Try again')
    expect(broken).not.toContain('Your board is clear.')
  })

  it('is only in the Personal Workspace, and only once there is a table', () => {
    expect(show([], { available: false })).toBe('')
    page.isPersonal = false
    expect(show([])).toBe('')
  })
})
