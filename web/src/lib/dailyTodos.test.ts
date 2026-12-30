import { describe, expect, it } from 'vitest'
import {
  DailyTodo,
  boardFor,
  carriedSince,
  longDay,
  moveInList,
  nextDay,
  titlesFrom,
} from '@/lib/dailyTodos'

const todo = (id: string, over: Partial<DailyTodo> = {}): DailyTodo => ({
  id,
  title: id,
  day: '2026-03-02',
  position: 1,
  completedAt: null,
  carriedFrom: [],
  taskId: null,
  createdAt: '2026-03-01T10:00:00Z',
  ...over,
})
const ids = (todos: DailyTodo[]) => todos.map(t => t.id)

describe('boardFor', () => {
  const monday = [
    todo('done', { completedAt: '2026-03-02T09:00:00Z', position: 1 }),
    todo('jobs', { position: 2 }),
    todo('exercise', { position: 3 }),
    todo('planned', { day: '2026-03-03', position: 1 }),
  ]

  it('keeps finished todos in their place on the day', () => {
    const board = boardFor(monday, '2026-03-02')
    expect(ids(board.today)).toEqual(['done', 'jobs', 'exercise'])
    expect(ids(board.tomorrow)).toEqual(['planned'])
  })

  it('shows the new day at midnight, before the database has answered', () => {
    const board = boardFor(monday, '2026-03-03')
    expect(ids(board.today)).toEqual(['jobs', 'exercise', 'planned'])
    expect(board.tomorrow).toEqual([])
  })

  it('loses nothing after several days', () => {
    expect(ids(boardFor(monday, '2026-03-20').today)).toEqual([
      'jobs',
      'exercise',
      'planned',
    ])
  })
})

describe('days', () => {
  it('knows the next one across months, years and clock changes', () => {
    expect(nextDay('2026-02-28')).toBe('2026-03-01')
    expect(nextDay('2026-12-31')).toBe('2027-01-01')
    expect(nextDay('2026-03-29')).toBe('2026-03-30')
  })

  it('writes one out', () => {
    expect(longDay('2026-03-02')).toBe('Monday, March 2')
  })

  it('says since when a todo has been waiting', () => {
    const since = (carriedFrom: string[], day = '2026-03-10') =>
      carriedSince(todo('a', { carriedFrom, day }), '2026-03-10')
    expect(since([])).toBeNull()
    expect(since(['2026-03-09'])).toBe('yesterday')
    expect(since(['2026-03-08', '2026-03-09'])).toBe('Sunday')
    expect(since(['2026-03-01', '2026-03-02'])).toBe('Mar 1')
    // Not moved by the database yet.
    expect(since([], '2026-03-09')).toBe('yesterday')
  })
})

it('moves within a list', () => {
  expect(moveInList(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
  expect(moveInList(['a', 'b', 'c'], 2, 0)).toEqual(['c', 'a', 'b'])
})

it('reads a pasted list, one todo a line', () => {
  expect(
    titlesFrom('- Buy milk\r\n\n * [ ] Call Sam\n[x] Run\n2-day trip'),
  ).toEqual(['Buy milk', 'Call Sam', 'Run', '2-day trip'])
  expect(titlesFrom('x'.repeat(400))[0]).toHaveLength(300)
})
