import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useDailyTodos } from '@/hooks/useDailyTodos'
import { useDayStart } from '@/hooks/useDayStart'
import { useToday } from '@/hooks/useToday'
import { clearAllCache } from '@/lib/cache/cacheStore'
import { boardFor } from '@/lib/dailyTodos'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const ME = 'user-me'
const MONDAY = '2026-03-02'
const TUESDAY = '2026-03-03'

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  user_id: ME,
  title: id,
  todo_date: MONDAY,
  position: 1,
  completed_at: null,
  carried_from: [],
  task_id: null,
  repeats_daily: false,
  created_at: '2026-03-01T10:00:00Z',
  ...over,
})
let server: ReturnType<typeof row>[]
let browser: ReturnType<typeof stubBrowser>

const serve = () =>
  fakeSupabase.onRpc('open_daily_todos', () => ({ error: null, data: server }))
const offline = () => {
  const error = { message: 'Failed to fetch' }
  fakeSupabase.failWrites('daily_todos', error)
  fakeSupabase.onRpc('open_daily_todos', () => ({ error }))
  fakeSupabase.onRpc('reorder_daily_todos', () => ({ error }))
}
const reads = () =>
  fakeSupabase.rpcCalls.filter(call => call.name === 'open_daily_todos').length

async function pass(ms = 1000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
  await settle()
}
async function open(day = MONDAY, user = ME) {
  const hook = renderHook(
    (props: { day: string; user: string }) =>
      useDailyTodos(props.user, props.day),
    { day, user },
  )
  await pass()
  return hook
}
const titles = (
  hook: Awaited<ReturnType<typeof open>>,
  list: 'today' | 'tomorrow' = 'today',
  day = MONDAY,
) => boardFor(hook.result.current.todos, day)[list].map(todo => todo.title)

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
    ],
    now: Date.parse('2026-03-02T09:00:00Z'),
  })
  browser = stubBrowser()
  fakeSupabase.reset()
  server = []
  serve()
  await clearAllCache()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('useDailyTodos', () => {
  it('adds several in a row, for today and tomorrow, in order', async () => {
    const hook = await open()
    act(() => {
      void hook.result.current.addTodo('One', MONDAY)
      void hook.result.current.addTodo('Two', MONDAY)
      void hook.result.current.addTodo('Later', TUESDAY)
    })
    expect(titles(hook)).toEqual(['One', 'Two'])
    expect(titles(hook, 'tomorrow')).toEqual(['Later'])
    await settle()
    expect(fakeSupabase.writes.map(write => write.value)).toEqual([
      expect.objectContaining({ title: 'One', todo_date: MONDAY, position: 1 }),
      expect.objectContaining({ title: 'Two', todo_date: MONDAY, position: 2 }),
      expect.objectContaining({ title: 'Later', todo_date: TUESDAY }),
    ])
    expect(fakeSupabase.writes[0].value).not.toHaveProperty('user_id')
  })

  it('edits, ticks off, reopens and ties to a task', async () => {
    server = [row('a')]
    const hook = await open()
    act(() => {
      hook.result.current.renameTodo('a', 'Better')
      hook.result.current.completeTodo('a', true)
      hook.result.current.completeTodo('a', false)
      hook.result.current.linkTask('a', 'task-1')
    })
    expect(hook.result.current.todos[0]).toMatchObject({
      title: 'Better',
      completedAt: null,
      taskId: 'task-1',
    })
    await settle()
    expect(fakeSupabase.writes.map(write => write.value)).toEqual([
      { title: 'Better' },
      { completed_at: '2026-03-02T09:00:01.000Z' },
      { completed_at: null },
      { task_id: 'task-1' },
    ])
  })

  it('saves the order of the list it was moved in', async () => {
    server = [
      row('a', { position: 1 }),
      row('b', { position: 2 }),
      row('c', { position: 3 }),
    ]
    const hook = await open()
    act(() => hook.result.current.moveTodo(hook.result.current.todos, 2, 0))
    expect(titles(hook)).toEqual(['c', 'a', 'b'])
    await settle()
    expect(fakeSupabase.rpcCalls).toContainEqual({
      name: 'reorder_daily_todos',
      args: { p_ids: ['c', 'a', 'b'] },
    })
  })

  it('puts back everything that could not be saved, and says so', async () => {
    server = [row('a', { position: 1 }), row('b', { position: 2 })]
    const hook = await open()
    offline()
    let added: Promise<boolean> | undefined
    act(() => {
      added = hook.result.current.addTodo('New', MONDAY)
      hook.result.current.deleteTodo('a')
      hook.result.current.completeTodo('b', true)
    })
    expect(titles(hook)).toEqual(['b', 'New'])
    await pass()
    expect(await added).toBe(false)
    expect(hook.result.current.todos.map(todo => todo.completedAt)).toEqual([
      null,
      null,
    ])
    expect(titles(hook)).toEqual(['a', 'b'])
    expect(hook.result.current.error).toMatch(/^Couldn't/)
    act(() => hook.result.current.moveTodo(hook.result.current.todos, 0, 1))
    await pass()
    expect(titles(hook)).toEqual(['a', 'b'])
  })

  it('reads again when the day changes', async () => {
    server = [row('a')]
    const hook = await open()
    const before = reads()
    server = [row('a', { todo_date: TUESDAY, carried_from: [MONDAY] })]
    hook.rerender({ day: TUESDAY, user: ME })
    // At once, also before the answer.
    expect(titles(hook, 'today', TUESDAY)).toEqual(['a'])
    await pass()
    expect(reads()).toBe(before + 1)
    expect(hook.result.current.todos).toHaveLength(1)
    expect(hook.result.current.todos[0].carriedFrom).toEqual([MONDAY])
  })

  it('opens with the last copy when there is no network', async () => {
    server = [row('a')]
    const first = await open()
    first.unmount()
    offline()
    const hook = await open(TUESDAY)
    expect(titles(hook, 'today', TUESDAY)).toEqual(['a'])
    expect(hook.result.current.ready).toBe(true)
  })

  it('never shows the copy of another account', async () => {
    server = [row('a')]
    const first = await open()
    first.unmount()
    offline()
    const hook = await open(MONDAY, 'somebody-else')
    expect(hook.renders.every(render => render.todos.length === 0)).toBe(true)
    expect(hook.result.current.loadError).toBe("Couldn't load your Daily Todo.")
  })

  it('stays away until the migration is applied', async () => {
    fakeSupabase.onRpc('open_daily_todos', () => ({
      error: { code: 'PGRST202', message: 'Could not find the function' },
    }))
    const hook = await open()
    expect(hook.result.current.available).toBe(false)
  })

  it('follows what happens elsewhere, such as its task being finished', async () => {
    server = [row('a', { task_id: 'task-1' })]
    const hook = await open()
    server = [
      row('a', { task_id: 'task-1', completed_at: '2026-03-02T10:00:00Z' }),
    ]
    act(() => fakeSupabase.emit('daily_todos', { eventType: 'UPDATE' }))
    await pass()
    expect(hook.result.current.todos[0].completedAt).not.toBeNull()
  })
})

describe('every day, and when it starts', () => {
  it('makes a todo repeat, and stops it', async () => {
    server = [row('a')]
    const hook = await open()
    act(() => hook.result.current.repeatTodo('a', true))
    expect(hook.result.current.todos[0].repeats).toBe(true)
    act(() => hook.result.current.repeatTodo('a', false))
    await settle()
    expect(fakeSupabase.writes.map(write => write.value)).toEqual([
      { repeats_daily: true },
      { repeats_daily: false },
    ])
  })

  it('moves the lists along when the day becomes another one', async () => {
    server = [row('a'), row('b', { todo_date: TUESDAY })]
    const hook = await open()
    fakeSupabase.onRpc('set_daily_todo_day_start', () => ({
      error: null,
      data: -1,
    }))
    // Not read again: what is shown is what the hook made of it.
    fakeSupabase.onRpc('open_daily_todos', () => ({
      error: { message: 'Failed to fetch' },
    }))
    let saved: Promise<boolean>
    act(() => {
      saved = hook.result.current.changeDayStart('12:00')
    })
    await settle()
    expect(await saved!).toBe(true)
    expect(titles(hook, 'today', '2026-03-01')).toEqual(['a'])
    expect(titles(hook, 'tomorrow', '2026-03-01')).toEqual(['b'])
  })

  it('leaves them when it is refused, and says so', async () => {
    server = [row('a')]
    const hook = await open()
    fakeSupabase.onRpc('set_daily_todo_day_start', () => ({
      error: { message: 'no' },
    }))
    await act(async () => {
      expect(await hook.result.current.changeDayStart('12:00')).toBe(false)
    })
    expect(titles(hook)).toEqual(['a'])
    expect(hook.result.current.error).toContain('when your day starts')
  })

  it('reads the start, midnight when none was chosen', async () => {
    const none = renderHook(() => useDayStart(ME), undefined)
    expect(none.result.current.settled).toBe(false)
    await pass()
    expect(none.result.current).toMatchObject({
      time: '00:00',
      available: true,
      settled: true,
    })
    none.unmount()
    fakeSupabase.setRows('daily_todo_settings', [
      { user_id: ME, day_starts_at: '12:00:00' },
    ])
    const noon = renderHook(() => useDayStart(ME), undefined)
    await pass()
    expect(noon.result.current.time).toBe('12:00')
  })
})

describe('useToday', () => {
  it('changes at midnight in the timezone, not the browser', async () => {
    vi.setSystemTime(Date.parse('2026-03-02T18:59:55Z'))
    const { result } = renderHook(() => useToday('Asia/Karachi'), undefined)
    expect(result.current).toBe(MONDAY)
    await pass(20_000)
    expect(result.current).toBe(TUESDAY)
  })

  it('changes at once on a device that slept through it', () => {
    const { result } = renderHook(() => useToday('UTC'), undefined)
    vi.setSystemTime(Date.parse('2026-03-05T07:00:00Z'))
    act(() => browser.fire('visibilitychange'))
    expect(result.current).toBe('2026-03-05')
  })
})
