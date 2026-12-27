import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useChat } from '@/hooks/useChat'
import { releaseHolds } from '@/lib/messages/hold'
import { MessageStore, feedKey } from '@/lib/messages/messageStore'
import { MessageRow, rowToMessage } from '@/lib/messages/messages'
import { fakeSupabase, stubBrowser } from '@/test/fakeSupabase'
import { act, renderHook, settle } from '@/test/renderHook'

vi.mock('@/lib/supabase/client', async () => {
  const { fakeSupabase: fake } = await import('@/test/fakeSupabase')
  return { createClient: () => fake.client }
})
vi.mock('@/lib/realtime/coalesce', () => ({
  REALTIME_COALESCE_MS: 0,
  coalesce: (run: () => void) => ({ run, cancel: () => {} }),
}))
const upload = vi.hoisted(() => vi.fn())
vi.mock('@/lib/messages/upload', () => ({ uploadChatFile: upload }))
const ring = vi.hoisted(() => vi.fn())
vi.mock('@/lib/messages/chatSound', () => ({ ringForMessage: ring }))

const at = (n: number) => new Date(Date.UTC(2026, 11, 26, 9, n)).toISOString()
const row = (n: number, values: Partial<MessageRow> = {}): MessageRow => ({
  id: `m${n}`,
  conversation_id: 'c1',
  author_id: 'sara',
  author_name: 'Sara Khan',
  kind: 'text',
  body: `Message ${n}`,
  created_at: at(n),
  edited_at: null,
  deleted_at: null,
  reply_to_id: null,
  thread_root_id: null,
  reply_count: 0,
  last_reply_at: null,
  mentions: [],
  mentions_all: false,
  reactions: {},
  attachments: [],
  forwarded: false,
  pinned_at: null,
  ...values,
})
const newestFirst = (...rows: MessageRow[]) =>
  fakeSupabase.setRows('messages', rows.reverse())

beforeEach(() => {
  stubBrowser()
  fakeSupabase.reset()
  upload.mockReset()
  ring.mockReset()
})
afterEach(() => vi.unstubAllGlobals())

describe('the messages of a conversation', () => {
  const opened = async (key = 'c1', holdMs = 0) => {
    const store = new MessageStore('me', holdMs)
    store.myName = 'Me'
    store.open(key)
    await settle()
    const bodies = () => [
      ...(store.feed(key).messages ?? []).map(m => m.body),
      ...store.feed(key).outgoing.map(m => `${m.body} (${m.state})`),
    ]
    return { store, bodies }
  }
  const sends = () =>
    fakeSupabase.rpcCalls.filter(c => c.name === 'send_message')

  it('are the oldest first and follow what is written, in its order', async () => {
    newestFirst(row(1), row(3))
    const { store, bodies } = await opened()
    expect(bodies()).toEqual(['Message 1', 'Message 3'])
    // One that arrives late still goes in its place, and only once.
    store.receive(row(2))
    store.receive(row(2))
    store.receive(row(3, { body: 'Changed' }))
    expect(bodies()).toEqual(['Message 1', 'Message 2', 'Changed'])
    // No second question to the server for any of it.
    expect(fakeSupabase.reads).toHaveLength(1)
  })

  it('leave out what belongs to a thread or to somebody else’s conversation', async () => {
    newestFirst(row(1))
    const { store, bodies } = await opened()
    store.receive(row(2, { thread_root_id: 'm1' }))
    store.receive(row(3, { conversation_id: 'c2' }))
    expect(bodies()).toEqual(['Message 1'])
    expect(store.feed('c2').messages).toBeNull()
    store.open(feedKey('c1', 'm1'))
    await settle()
    store.receive(row(4, { thread_root_id: 'm1' }))
    expect(store.feed('c1/m1').messages?.at(-1)?.body).toBe('Message 4')
  })

  it('come in pages', async () => {
    newestFirst(...Array.from({ length: 51 }, (_, i) => row(i + 5)))
    const { store, bodies } = await opened()
    expect(bodies()).toHaveLength(50)
    expect(store.feed('c1').hasOlder).toBe(true)
    // A change to one that is not loaded is not put on top of the page.
    store.receive(row(1))
    expect(bodies()[0]).toBe('Message 6')
    newestFirst(row(4), row(5))
    await store.showOlder('c1')
    expect(bodies()).toHaveLength(52)
    expect(bodies()[0]).toBe('Message 4')
    expect(store.feed('c1').hasOlder).toBe(false)
  })

  it('can be asked for again when they did not come', async () => {
    newestFirst(row(1))
    fakeSupabase.failReads('messages', true)
    const { store, bodies } = await opened()
    expect(store.feed('c1')).toMatchObject({ failed: true, messages: null })
    fakeSupabase.failReads('messages', false)
    store.again('c1')
    expect(store.feed('c1').failed).toBe(false)
    await settle()
    expect(bodies()).toEqual(['Message 1'])
  })

  it('show one’s own at once and only once', async () => {
    newestFirst(row(1))
    const { store, bodies } = await opened()
    let answer!: (value: { error: null; data: unknown }) => void
    fakeSupabase.onRpc(
      'send_message',
      () => new Promise(resolve => (answer = resolve)),
    )
    store.send('c1', { body: ' Hello ' })
    await settle()
    expect(bodies()).toEqual(['Message 1', 'Hello (sending)'])
    const mine = row(2, {
      id: sends()[0].args.p_id as string,
      author_id: 'me',
      body: 'Hello',
    })
    // Realtime is quicker than the answer.
    store.receive(mine)
    answer({ error: null, data: mine })
    await settle()
    expect(bodies()).toEqual(['Message 1', 'Hello'])
  })

  it('keep their order and the same id when one has to be sent again', async () => {
    const { store, bodies } = await opened()
    fakeSupabase.onRpc('send_message', () => ({
      error: { message: 'Failed to fetch' },
    }))
    store.send('c1', { body: 'One' })
    store.send('c1', { body: 'Two' })
    await settle()
    expect(bodies()).toEqual(['One (failed)', 'Two (failed)'])
    expect(sends().map(c => c.args.p_body)).toEqual(['One', 'Two'])
    let n = 0
    fakeSupabase.onRpc('send_message', args => ({
      error: null,
      data: row(++n, {
        id: args.p_id as string,
        body: args.p_body as string,
        author_id: 'me',
      }),
    }))
    // The connection is back: nobody has to press anything.
    store.refresh()
    await settle()
    expect(bodies()).toEqual(['One', 'Two'])
    expect(sends()[2].args.p_id).toBe(sends()[0].args.p_id)
  })

  it('say why one was refused, and do not send it again by themselves', async () => {
    const { store } = await opened()
    fakeSupabase.onRpc('send_message', () => ({
      error: { code: '42501', message: 'not allowed' },
    }))
    store.send('c1', { body: 'One' })
    await settle()
    const [failed] = store.feed('c1').outgoing
    expect(failed.problem).toBe('You can’t write here any more.')
    store.refresh()
    await settle()
    expect(sends()).toHaveLength(1)
    store.discard('c1', failed.id)
    expect(store.feed('c1').outgoing).toEqual([])
  })

  it('send nothing until every file is there', async () => {
    const { store } = await opened()
    fakeSupabase.onRpc('send_message', args => ({
      error: null,
      data: row(1, { id: args.p_id as string, author_id: 'me' }),
    }))
    const file = (name: string) => ({
      id: name.padEnd(36, '0'),
      file: { name, size: 3, type: 'text/plain' } as File,
      duration: null,
      progress: 0,
      done: false,
    })
    upload
      .mockResolvedValueOnce({ ok: true })
      .mockResolvedValueOnce({ ok: false, network: true })
    store.send('c1', { body: '', files: [file('a.txt'), file('b.txt')] })
    await settle()
    expect(sends()).toHaveLength(0)
    const [failed] = store.feed('c1').outgoing
    expect(failed.state).toBe('failed')
    upload.mockResolvedValue({ ok: true })
    store.retry('c1', failed)
    await settle()
    // The first one is not sent a second time.
    expect(upload.mock.calls.map(call => call[1].name)).toEqual([
      'a.txt',
      'b.txt',
      'b.txt',
    ])
    expect(sends()).toHaveLength(1)
    const files = sends()[0].args.p_attachments as { path: string }[]
    expect(files.map(f => f.path.split('/').slice(0, 3))).toEqual([
      ['c1', failed.id, 'me'],
      ['c1', failed.id, 'me'],
    ])
  })

  const localFile = (name: string) => ({
    id: name.padEnd(36, '0'),
    file: { name, size: 3, type: 'text/plain' } as File,
    duration: null,
    progress: 0,
    done: false,
  })

  it('can be taken back before they go, files and all', async () => {
    const { store } = await opened('c1', 60_000)
    upload.mockResolvedValue({ ok: true })
    store.send('c1', { body: 'Oops', files: [localFile('a.txt')] })
    await settle()
    // The file is there already; nobody has been told.
    expect(upload).toHaveBeenCalledTimes(1)
    expect(sends()).toHaveLength(0)
    const [{ id }] = store.feed('c1').outgoing
    expect(store.cancel('c1', id)?.body).toBe('Oops')
    await settle()
    expect(store.feed('c1').outgoing).toEqual([])
    expect(sends()).toHaveLength(0)
    expect(fakeSupabase.storageCalls).toEqual([
      { op: 'remove', paths: [`c1/${id}/me/${'a.txt'.padEnd(36, '0')}-a.txt`] },
    ])
  })

  it('stop uploading when they are taken back', async () => {
    const { store } = await opened('c1', 60_000)
    let signal!: AbortSignal
    upload.mockImplementation(
      (_path, _file, _progress, given: AbortSignal) =>
        new Promise(resolve => {
          signal = given
          given.addEventListener('abort', () =>
            resolve({ ok: false, network: false }),
          )
        }),
    )
    store.send('c1', { body: '', files: [localFile('a.txt')] })
    await settle()
    const [{ id }] = store.feed('c1').outgoing
    expect(store.cancel('c1', id)?.uploads).toHaveLength(1)
    await settle()
    expect(signal.aborted).toBe(true)
    expect(store.feed('c1').outgoing).toEqual([])
    expect(sends()).toHaveLength(0)
    expect(fakeSupabase.storageCalls.at(-1)?.op).toBe('remove')
  })

  it('go at once when the next one is written, or the page is hidden', async () => {
    const { store } = await opened('c1', 60_000)
    store.send('c1', { body: 'One' })
    store.send('c1', { body: 'Two' })
    await settle()
    expect(sends().map(c => c.args.p_body)).toEqual(['One'])
    expect(releaseHolds()).toBe(true)
    expect(releaseHolds()).toBe(false)
    await settle()
    expect(sends().map(c => c.args.p_body)).toEqual(['One', 'Two'])
  })

  it('cannot be taken back once they are on their way', async () => {
    const { store } = await opened()
    fakeSupabase.onRpc('send_message', () => new Promise(() => {}))
    store.send('c1', { body: 'One' })
    await settle()
    const [{ id }] = store.feed('c1').outgoing
    expect(store.cancel('c1', id)).toBeNull()
    expect(store.feed('c1').outgoing).toHaveLength(1)
  })

  it('still go when the workspace is left, but only as the same person', async () => {
    const session = vi.spyOn(fakeSupabase.client.auth, 'getSession')
    const as = (id: string) =>
      session.mockResolvedValue({
        data: { session: { user: { id } } },
      } as never)
    const leave = async (id: string) => {
      const { store } = await opened('c1', 60_000)
      as(id)
      store.send('c1', { body: `As ${id}` })
      store.dispose()
      await settle()
    }
    await leave('sara')
    expect(sends()).toHaveLength(0)
    await leave('me')
    expect(sends().map(c => c.args.p_body)).toEqual(['As me'])
    session.mockRestore()
  })

  it('take their files along to another conversation as copies', async () => {
    const { store } = await opened()
    const path = `c1/m1/sara/${'0'.repeat(36)}-a.pdf`
    const message = rowToMessage(
      row(1, { attachments: [{ path, name: 'a.pdf' }] }),
    )
    expect(await store.forward(message, 'c2')).toBeNull()
    const [{ paths }] = fakeSupabase.storageCalls
    expect(paths[0]).toBe(path)
    expect(paths[1]).toMatch(/^c2\/[0-9a-f-]{36}\/me\/[0-9a-f-]{36}-a\.pdf$/)
    expect(sends()[0].args).toMatchObject({
      p_conversation_id: 'c2',
      p_forwarded: true,
      p_attachments: [{ path: paths[1], name: 'a.pdf' }],
    })
    // Refused: the copies do not stay behind.
    fakeSupabase.onRpc('send_message', () => ({
      error: { code: '42501', message: 'x' },
    }))
    expect(await store.forward(message, 'c2')).toMatch(/Couldn’t forward/)
    expect(fakeSupabase.storageCalls.at(-1)?.op).toBe('remove')
  })

  it('are gone from the screen once they cannot be read any more', async () => {
    newestFirst(row(1))
    const { store } = await opened()
    store.drop('c1')
    expect(store.feed('c1').messages).toBeNull()
  })
})

describe('the conversations of a workspace', () => {
  const conversation = (id: string, values: Record<string, unknown> = {}) => ({
    id,
    kind: 'direct',
    name: null,
    description: null,
    avatar_path: null,
    is_general: false,
    created_by: 'me',
    created_at: at(0),
    last_message_at: null,
    last_message: null,
    unread: 0,
    unread_mentions: 0,
    last_read_at: at(0),
    muted: false,
    notify: 'all',
    pinned: false,
    archived: false,
    posting: 'everyone',
    adding: 'everyone',
    editing: 'everyone',
    is_admin: false,
    can_write: true,
    can_add: true,
    can_edit: true,
    blocked: false,
    people_count: 2,
    people: [],
    ...values,
  })
  let conversations: Record<string, unknown>[] = []
  const lists = () =>
    fakeSupabase.rpcCalls.filter(c => c.name === 'list_conversations').length
  const open = async () => {
    fakeSupabase.onRpc('list_conversations', () => ({
      error: null,
      data: conversations,
    }))
    const me = { id: 'me', name: 'Me' }
    const hook = renderHook(() => useChat('w1', me), undefined)
    await settle()
    return hook.result
  }
  const arrive = async (message: MessageRow, eventType = 'INSERT') => {
    act(() =>
      fakeSupabase.emit('messages', { eventType, new: message, old: {} }),
    )
    await settle()
  }

  it('move up and count when a message comes, without a new list', async () => {
    conversations = [conversation('c2'), conversation('c1')]
    const result = await open()
    const before = lists()
    await arrive(row(5, { body: '**Hi** there', mentions: ['me'] }))
    const [first] = result.current.conversations
    expect(first).toMatchObject({
      id: 'c1',
      unread: 1,
      unreadMentions: 1,
      lastMessage: { body: 'Hi there' },
    })
    expect(lists()).toBe(before)
    expect(ring).toHaveBeenCalledTimes(1)
    // One's own is no news, here or from another device.
    await arrive(row(6, { author_id: 'me' }))
    expect(result.current.conversations[0].unread).toBe(0)
    expect(ring).toHaveBeenCalledTimes(1)
  })

  it('make no sound when they are muted', async () => {
    conversations = [conversation('c1', { notify: 'mentions' })]
    await open()
    await arrive(row(5))
    expect(ring).not.toHaveBeenCalled()
    await arrive(row(6, { mentions_all: true }))
    expect(ring).toHaveBeenCalledTimes(1)
  })

  it('appear when somebody writes for the first time', async () => {
    conversations = []
    const result = await open()
    conversations = [conversation('c1')]
    await arrive(row(1))
    expect(result.current.conversations.map(c => c.id)).toEqual(['c1'])
  })

  it('are gone, messages and all, when somebody is taken out', async () => {
    conversations = [conversation('c1')]
    newestFirst(row(1))
    const result = await open()
    act(() => void result.current.store.open('c1'))
    await settle()
    expect(result.current.store.feed('c1').messages).toHaveLength(1)
    conversations = []
    act(() =>
      fakeSupabase.emit('conversation_members', {
        eventType: 'DELETE',
        new: {},
        old: { conversation_id: 'c1', user_id: 'me' },
      }),
    )
    await settle()
    expect(result.current.conversations).toEqual([])
    expect(result.current.store.feed('c1').messages).toBeNull()
  })

  it('show at once that somebody has read them', async () => {
    const sara = {
      user_id: 'sara',
      full_name: 'Sara',
      email: null,
      avatar_url: null,
      last_read_at: at(0),
      in_workspace: true,
      kind: 'member',
      role: 'member',
    }
    conversations = [conversation('c1', { people: [sara] })]
    const result = await open()
    const before = lists()
    act(() =>
      fakeSupabase.emit('conversation_members', {
        eventType: 'UPDATE',
        new: {
          conversation_id: 'c1',
          user_id: 'sara',
          last_read_at: at(9),
          role: 'member',
        },
        old: {},
      }),
    )
    expect(result.current.conversations[0].people[0].lastReadAt).toBe(at(9))
    expect(lists()).toBe(before)
  })

  it('take a reaction back when it is refused', async () => {
    conversations = [conversation('c1')]
    newestFirst(row(1))
    const result = await open()
    act(() => void result.current.store.open('c1'))
    await settle()
    const message = () => result.current.store.feed('c1').messages![0]
    fakeSupabase.onRpc('react_to_message', () => ({
      error: { code: '42501', message: 'not allowed' },
    }))
    let done!: Promise<unknown>
    act(() => {
      done = result.current.actions.react(message(), '👍')
    })
    expect(message().reactions).toEqual({ '👍': ['me'] })
    await act(async () => void (await done))
    expect(message().reactions).toEqual({})
  })

  it('show a changed setting at once, and the old one when it is refused', async () => {
    conversations = [conversation('c1')]
    const result = await open()
    let answer!: (value: { error: { message: string } }) => void
    fakeSupabase.onRpc(
      'set_conversation_preferences',
      () => new Promise(resolve => (answer = resolve)),
    )
    const before = lists()
    let done!: Promise<unknown>
    act(() => {
      done = result.current.actions.setPreferences('c1', { notify: 'none' })
    })
    await settle()
    const muted = () => result.current.conversations[0].muted
    expect(muted()).toBe(true)
    expect(lists()).toBe(before)
    answer({ error: { message: 'no' } })
    await act(async () => void (await done))
    expect(muted()).toBe(false)
  })

  it('look again who is there when somebody new is in one', async () => {
    conversations = [conversation('c1')]
    await open()
    const looks = () =>
      fakeSupabase.reads.filter(r => r.table === 'chat_presence').length
    const before = looks()
    const omar = { user_id: 'omar', full_name: 'Omar', last_read_at: at(0) }
    conversations = [conversation('c1', { people: [omar] })]
    act(() =>
      fakeSupabase.emit('conversation_members', {
        eventType: 'INSERT',
        new: { conversation_id: 'c1', user_id: 'omar', role: 'member' },
        old: {},
      }),
    )
    await settle()
    expect(looks()).toBe(before + 1)
    // Nothing new about who is in it: no question.
    await arrive(row(5))
    expect(looks()).toBe(before + 1)
  })

  it('load nothing in a personal workspace', async () => {
    renderHook(() => useChat('', { id: 'me', name: 'Me' }), undefined)
    await settle()
    expect(fakeSupabase.rpcCalls).toEqual([])
  })
})
