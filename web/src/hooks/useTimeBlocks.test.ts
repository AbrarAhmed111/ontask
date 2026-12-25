import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useTimeBlocks } from '@/hooks/useTimeBlocks'
import { clearAllCache } from '@/lib/cache/cacheStore'
import type { TimeBlock } from '@/lib/planning/timeline'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const ME = 'user-me'
const FROM = '2026-12-25T00:00:00.000Z'
const at = (time: string) => `2026-12-25T${time}:00.000Z`

const row = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  user_id: ME,
  task_id: null,
  title: 'Deep work',
  starts_at: at('09:00'),
  ends_at: at('10:00'),
  workspace_tasks: null,
  ...over,
})
const block = (id: string, over: Partial<TimeBlock> = {}): TimeBlock => ({
  id,
  taskId: null,
  title: 'Deep work',
  startsAt: at('09:00'),
  endsAt: at('10:00'),
  task: null,
  ...over,
})

async function open() {
  const hook = renderHook(() => useTimeBlocks(ME, FROM), undefined)
  await pass()
  return hook
}
// Long enough for a coalesced read or a waiting change to be sent.
async function pass(ms = 1000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
  await settle()
}

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
  })
  stubBrowser()
  fakeSupabase.reset()
  await clearAllCache()
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('useTimeBlocks', () => {
  it('knows what each block is for', async () => {
    fakeSupabase.setRows('time_blocks', [
      row('free'),
      row('work', {
        title: null,
        task_id: 't1',
        workspace_tasks: {
          title: 'Fix login',
          workspaces: { slug: 'acme', type: 'shared', accent: 'ocean' },
        },
      }),
      row('home', {
        title: null,
        task_id: 't2',
        workspace_tasks: {
          title: 'Call the bank',
          workspaces: { slug: 'p-81f', type: 'personal', accent: 'forest' },
        },
      }),
    ])
    const { result } = await open()
    expect(result.current.blocks).toEqual([
      block('free'),
      block('work', {
        title: null,
        taskId: 't1',
        task: { name: 'Fix login', slug: 'acme', accent: 'ocean' },
      }),
      block('home', {
        title: null,
        taskId: 't2',
        task: {
          name: 'Call the bank',
          slug: 'personal-workspace',
          accent: 'forest',
        },
      }),
    ])
  })

  it('shows a new block at once, and never says whose it is', async () => {
    const { result } = await open()
    act(() => result.current.addBlock(block('new')))
    expect(result.current.blocks).toEqual([block('new')])
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'time_blocks',
        op: 'insert',
        value: {
          id: 'new',
          task_id: null,
          title: 'Deep work',
          starts_at: at('09:00'),
          ends_at: at('10:00'),
        },
      },
    ])
  })

  it('takes a refused block away again and says so', async () => {
    fakeSupabase.failWrites('time_blocks', { message: 'no' })
    const { result } = await open()
    act(() => result.current.addBlock(block('new')))
    await pass()
    expect(result.current.blocks).toEqual([])
    expect(result.current.error).toBe("Couldn't set that time aside.")
  })

  it('saves only where a block moved with the keys ends up', async () => {
    fakeSupabase.setRows('time_blocks', [row('a')])
    const { result } = await open()
    for (const minutes of ['15', '30', '45'])
      act(() =>
        result.current.changeBlock('a', {
          startsAt: at(`09:${minutes}`),
          endsAt: at(`10:${minutes}`),
        }),
      )
    expect(result.current.blocks[0].startsAt).toBe(at('09:45'))
    expect(fakeSupabase.writes).toEqual([])
    await pass()
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'time_blocks',
        op: 'update',
        value: { starts_at: at('09:45'), ends_at: at('10:45') },
      },
    ])
  })

  it('puts a refused change back to what was saved, not to the step before', async () => {
    fakeSupabase.setRows('time_blocks', [row('a')])
    const { result } = await open()
    fakeSupabase.failReads('time_blocks', true)
    fakeSupabase.failWrites('time_blocks', { message: 'no' })
    act(() => result.current.changeBlock('a', { startsAt: at('08:45') }))
    act(() => result.current.changeBlock('a', { startsAt: at('08:30') }))
    await pass()
    expect(result.current.blocks).toEqual([block('a')])
    expect(result.current.error).toBe("Couldn't change that block.")
  })

  it('does not let an older answer undo a change on its way', async () => {
    fakeSupabase.setRows('time_blocks', [row('a')])
    const { result } = await open()
    const release = fakeSupabase.hold('time_blocks')
    fakeSupabase.emit('time_blocks', { eventType: 'UPDATE' })
    await pass(300)
    act(() => result.current.changeBlock('a', { endsAt: at('11:00') }))
    release()
    await settle()
    expect(result.current.blocks[0].endsAt).toBe(at('11:00'))
  })

  it('saves a waiting change when the page is left', async () => {
    fakeSupabase.setRows('time_blocks', [row('a')])
    const { result, unmount } = await open()
    act(() => result.current.changeBlock('a', { title: 'Email' }))
    unmount()
    expect(fakeSupabase.writes.map(w => w.value)).toEqual([{ title: 'Email' }])
  })

  it('removes a block at once, and brings it back if it could not', async () => {
    fakeSupabase.setRows('time_blocks', [row('a')])
    const { result } = await open()
    fakeSupabase.failReads('time_blocks', true)
    fakeSupabase.failWrites('time_blocks', { message: 'no' })
    // A change that was still waiting is dropped with it.
    act(() => result.current.changeBlock('a', { title: 'Email' }))
    act(() => result.current.removeBlock('a'))
    expect(result.current.blocks).toEqual([])
    await pass()
    expect(fakeSupabase.writes).toEqual([])
    expect(result.current.blocks).toHaveLength(1)
    expect(result.current.error).toBe("Couldn't remove that block.")
  })

  it('follows what happens in another tab', async () => {
    const { result } = await open()
    fakeSupabase.setRows('time_blocks', [row('a')])
    act(() => fakeSupabase.emit('time_blocks', { eventType: 'INSERT' }))
    await pass()
    expect(result.current.blocks).toEqual([block('a')])
  })
})
