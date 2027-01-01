import 'fake-indexeddb/auto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { usePrivateNotes } from '@/hooks/usePrivateNotes'
import { clearAllCache } from '@/lib/cache/cacheStore'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})

const ME = 'user-me'
const row = (id: string, taskId: string | null, content = `Note ${id}`) => ({
  id,
  user_id: ME,
  task_id: taskId,
  content,
  created_at: `2026-12-25T10:0${id}:00Z`,
  updated_at: `2026-12-25T10:0${id}:00Z`,
})

async function pass(ms = 1000) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms)
  })
  await settle()
}
async function open(taskId: string | null = 't1') {
  const hook = renderHook(() => usePrivateNotes(ME, taskId), undefined)
  await pass()
  return hook
}
const contents = (hook: Awaited<ReturnType<typeof open>>) =>
  hook.result.current.notes.map(note => note.content)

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

describe('usePrivateNotes', () => {
  it("shows a task's notes, or the ones without a task", async () => {
    fakeSupabase.setRows('private_notes', [row('1', 't1'), row('2', null)])
    expect(contents(await open('t1'))).toEqual(['Note 1'])
    expect(contents(await open(null))).toEqual(['Note 2'])
  })

  it('writes to its own table only, and never says whose it is', async () => {
    const hook = await open()
    await act(async () => {
      expect(await hook.result.current.addNote('Ask for a raise')).toBe(true)
    })
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'private_notes',
        op: 'insert',
        value: {
          id: expect.any(String),
          task_id: 't1',
          content: 'Ask for a raise',
        },
      },
    ])
    expect(fakeSupabase.rpcCalls).toEqual([])
  })

  it('says when a note was not saved, so its text can come back', async () => {
    const hook = await open()
    fakeSupabase.failWrites('private_notes', { message: 'no' })
    await act(async () => {
      expect(await hook.result.current.addNote('Ask for a raise')).toBe(false)
    })
    expect(contents(hook)).toEqual([])
    expect(hook.result.current.error).toBe("Couldn't save the note.")
  })

  it('puts back a change and a removal that were refused', async () => {
    fakeSupabase.setRows('private_notes', [row('1', 't1'), row('2', 't1')])
    const hook = await open()
    fakeSupabase.failWrites('private_notes', { message: 'no' })
    await act(async () => {
      const change = hook.result.current.updateNote('1', 'Other')
      expect(await change).toBe(false)
    })
    expect(contents(hook)).toEqual(['Note 1', 'Note 2'])
    await act(async () => {
      expect(await hook.result.current.deleteNote('1')).toBe(false)
    })
    expect(contents(hook)).toEqual(['Note 1', 'Note 2'])
    expect(hook.result.current.error).toBe("Couldn't remove the note.")
  })

  it('is not available while the table cannot be read', async () => {
    fakeSupabase.failReads('private_notes', true)
    const hook = await open()
    expect(hook.result.current.available).toBe(false)
  })
})

// Private notes and time blocks are for their owner alone. Anything else that
// read them, an API route above all, could pass them on.
describe('what only its owner may see', () => {
  const root = join(process.cwd(), 'src')
  const readers = (table: string) =>
    readdirSync(root, { recursive: true })
      .map(String)
      .filter(name => /\.tsx?$/.test(name) && !name.includes('.test.'))
      .filter(name => readFileSync(join(root, name), 'utf8').includes(table))
      .map(name => name.replaceAll('\\', '/'))
      .sort()

  // The export reads them for their owner, with the owner's own session.
  it('is read in one place, and by the download of one’s own data', () => {
    const download = 'app/api/account-export/route.ts'
    expect(readers('private_notes')).toEqual([
      download,
      'hooks/usePrivateNotes.ts',
    ])
    expect(readers('time_blocks')).toEqual([download, 'hooks/useTimeBlocks.ts'])
  })
})
