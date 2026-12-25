import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, settle } from '@/test/renderHook'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { useConversations } from '@/hooks/useConversations'
import { useMessages } from '@/hooks/useMessages'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
vi.mock('@/lib/realtime/coalesce', () => ({
  REALTIME_COALESCE_MS: 0,
  coalesce: (run: () => void) => ({ run, cancel: () => {} }),
}))

const me = { id: 'me', name: 'Me' }
const row = (n: number, values: Record<string, unknown> = {}) => ({
  id: `m${n}`,
  conversation_id: 'c1',
  author_id: 'sara',
  author_name: 'Sara',
  kind: 'text',
  body: `Message ${n}`,
  created_at: new Date(Date.UTC(2026, 11, 26, 9, n)).toISOString(),
  edited_at: null,
  deleted_at: null,
  ...values,
})
const newestFirst = (...rows: ReturnType<typeof row>[]) =>
  fakeSupabase.setRows('messages', rows.reverse())
const conversation = (id: string, values: Record<string, unknown> = {}) => ({
  id,
  kind: 'direct',
  name: null,
  created_by: 'me',
  created_at: '2026-12-26T09:00:00Z',
  last_message_at: null,
  last_message: null,
  unread: 0,
  last_read_at: '2026-12-26T09:00:00Z',
  muted: false,
  people: null,
  ...values,
})

beforeEach(() => {
  stubBrowser()
  fakeSupabase.reset()
})
afterEach(() => vi.unstubAllGlobals())

describe('the messages of a conversation', () => {
  const open = async () => {
    const hook = renderHook(() => useMessages('c1', me), undefined)
    await settle()
    return hook.result
  }
  const bodies = (feed: { messages: { body: string }[] }) =>
    feed.messages.map(m => m.body)

  it('are the oldest first, and follow what is written', async () => {
    newestFirst(row(1), row(2))
    const result = await open()
    expect(bodies(result.current)).toEqual(['Message 1', 'Message 2'])
    expect(result.current.hasOlder).toBe(false)
    newestFirst(row(1), row(2), row(3))
    act(() => fakeSupabase.emit('messages', { eventType: 'INSERT' }))
    await settle()
    expect(bodies(result.current)).toHaveLength(3)
    expect(result.current.newest).toBe(row(3).created_at)
  })

  it('show the last page and that there is more', async () => {
    newestFirst(...Array.from({ length: 51 }, (_, i) => row(i + 1)))
    const result = await open()
    expect(result.current.messages).toHaveLength(50)
    expect(bodies(result.current)[0]).toBe('Message 2')
    expect(result.current.hasOlder).toBe(true)
    act(() => result.current.showOlder())
    await settle()
    expect(result.current.messages).toHaveLength(51)
    expect(result.current.hasOlder).toBe(false)
  })

  it('show one at once and replace it with the one that arrived', async () => {
    newestFirst(row(1))
    const result = await open()
    act(() => result.current.send('  Hi there \n'))
    expect(result.current.messages.at(-1)).toMatchObject({
      body: 'Hi there',
      state: 'sending',
      authorId: 'me',
    })
    // Not something to mark as read.
    expect(result.current.newest).toBe(row(1).created_at)
    const sent = result.current.messages.at(-1)!
    newestFirst(row(1), row(2, { id: sent.id, body: 'Hi there' }))
    await settle()
    expect(fakeSupabase.writes).toEqual([
      {
        table: 'messages',
        op: 'insert',
        value: { id: sent.id, conversation_id: 'c1', body: 'Hi there' },
      },
    ])
    expect(result.current.messages).toHaveLength(2)
    expect(result.current.messages[1].state).toBeUndefined()
  })

  it('send nothing when nothing was written', async () => {
    const result = await open()
    act(() => result.current.send('  \n '))
    await settle()
    expect(fakeSupabase.writes).toEqual([])
    expect(result.current.messages).toEqual([])
  })

  it('keep one that did not go, and send the same one again', async () => {
    const result = await open()
    fakeSupabase.failWrites('messages', { message: 'Failed to fetch' })
    act(() => result.current.send('Hello'))
    await settle()
    const [failed] = result.current.messages
    expect(failed).toMatchObject({ body: 'Hello', state: 'failed' })

    // The first attempt had arrived after all.
    fakeSupabase.failWrites('messages', { code: '23505', message: 'duplicate' })
    act(() => result.current.retry(failed))
    expect(result.current.messages[0].state).toBe('sending')
    newestFirst(row(1, { id: failed.id, body: 'Hello' }))
    await settle()
    expect(fakeSupabase.writes.map(w => w.value.id)).toEqual([
      failed.id,
      failed.id,
    ])
    expect(result.current.messages).toHaveLength(1)
    expect(result.current.messages[0].state).toBeUndefined()
  })

  it('forget one that is discarded', async () => {
    const result = await open()
    fakeSupabase.failWrites('messages', { message: 'Failed to fetch' })
    act(() => result.current.send('Hello'))
    await settle()
    act(() => result.current.discard(result.current.messages[0].id))
    expect(result.current.messages).toEqual([])
  })

  it('go out one after the other', async () => {
    const result = await open()
    act(() => {
      result.current.send('One')
      result.current.send('Two')
      result.current.send('Three')
    })
    await settle()
    expect(fakeSupabase.writes.map(w => w.value.body)).toEqual([
      'One',
      'Two',
      'Three',
    ])
  })
})

describe('the conversations', () => {
  const open = async (props = { workspaceId: 'ws-1' }) => {
    const hook = renderHook(
      ({ workspaceId }) => useConversations(workspaceId, 'me'),
      props,
    )
    await settle()
    return hook
  }
  const serve = (...rows: unknown[]) =>
    fakeSupabase.onRpc('list_conversations', () => ({
      data: rows,
      error: null,
    }))

  it('load for a shared workspace only', async () => {
    serve(conversation('c1'))
    const { result, rerender } = await open({ workspaceId: '' })
    expect(fakeSupabase.rpcCalls).toEqual([])
    expect(result.current.ready).toBe(false)
    rerender({ workspaceId: 'ws-1' })
    await settle()
    expect(result.current.conversations.map(c => c.id)).toEqual(['c1'])
    // Never those of the workspace before.
    rerender({ workspaceId: 'ws-2' })
    expect(result.current.conversations).toEqual([])
  })

  it('follow messages, people and names', async () => {
    serve(conversation('c1'))
    const { result } = await open()
    let unread = 0
    for (const table of ['messages', 'conversations', 'conversation_members']) {
      serve(conversation('c1', { unread: ++unread }))
      act(() => fakeSupabase.emit(table, { eventType: 'UPDATE' }))
      await settle()
      expect(result.current.conversations[0].unread).toBe(unread)
    }
  })

  it('are read at once', async () => {
    serve(conversation('c1', { unread: 4 }), conversation('c2', { unread: 1 }))
    const { result } = await open()
    await act(() => result.current.markRead('c1', '2026-12-26T10:00:00Z'))
    expect(result.current.conversations.map(c => c.unread)).toEqual([0, 1])
    expect(fakeSupabase.rpcCalls.at(-1)).toEqual({
      name: 'mark_conversation_read',
      args: { p_conversation_id: 'c1', p_until: '2026-12-26T10:00:00Z' },
    })
  })

  it('start with one person or as a group', async () => {
    serve()
    const { result } = await open()
    fakeSupabase.onRpc('start_direct_conversation', () => ({
      data: 'c9',
      error: null,
    }))
    fakeSupabase.onRpc('start_group_conversation', () => ({
      error: { code: '22023', message: 'Give the group a name.' },
    }))
    let answer
    await act(async () => {
      answer = await result.current.start(['sara'], null)
    })
    expect(answer).toEqual({ success: true, id: 'c9' })
    await act(async () => {
      answer = await result.current.start(['sara', 'omar'], '')
    })
    expect(answer).toEqual({ success: false, error: 'Give the group a name.' })
  })

  it('stay on screen when a refresh fails', async () => {
    serve(conversation('c1'))
    const { result } = await open()
    fakeSupabase.onRpc('list_conversations', () => ({
      error: { message: 'Failed to fetch' },
    }))
    act(() => fakeSupabase.emit('messages', { eventType: 'INSERT' }))
    await settle()
    expect(result.current.conversations).toHaveLength(1)
    expect(result.current).toMatchObject({ failed: false, outdated: true })
  })
})
