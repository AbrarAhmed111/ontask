import { beforeEach, describe, expect, it, vi } from 'vitest'

// Behaves like the real client where it matters here: one channel per topic,
// and listening on a channel that has already been subscribed throws.
const fake = vi.hoisted(() => {
  type Channel = {
    topic: string
    options: unknown
    tracked: unknown[]
    state: Record<string, unknown[]>
    status: (status: string) => void
    sync: () => void
  }
  const open = new Map<string, Channel>()
  const opened: Channel[] = []
  const client = {
    realtime: { setAuth: vi.fn(async () => {}) },
    channel(topic: string, options: unknown) {
      const existing = open.get(topic)
      if (existing) return existing
      let subscribed = false
      const channel = {
        topic,
        options,
        tracked: [] as unknown[],
        state: {} as Record<string, unknown[]>,
        status: (_status: string) => {},
        sync: () => {},
        on(_type: string, _filter: unknown, callback: () => void) {
          if (subscribed) throw new Error('cannot add `presence` callbacks')
          channel.sync = callback
          return channel
        },
        subscribe(callback: (status: string) => void) {
          subscribed = true
          channel.status = callback
          return channel
        },
        presenceState: () => channel.state,
        track: async (meta: unknown) => void channel.tracked.push(meta),
      }
      open.set(topic, channel)
      opened.push(channel)
      return channel
    },
    removeChannel: vi.fn(async (channel: Channel) => {
      open.delete(channel.topic)
    }),
  }
  return { client, open, opened }
})
vi.mock('@/lib/supabase/client', () => ({ createClient: () => fake.client }))

import { joinPresence } from './presenceChannel'

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve()
}

beforeEach(() => {
  fake.open.clear()
  fake.opened.length = 0
  fake.client.removeChannel.mockClear()
})

describe('joinPresence', () => {
  it('shares one private channel between two places showing the same task', async () => {
    const notes = joinPresence('t1', 'me', { typing: false }, () => {})
    await flush()
    fake.opened[0].status('SUBSCRIBED')
    const seen = vi.fn()
    const edit = joinPresence('t1', 'me', { editing: false }, seen)
    await flush()

    expect(fake.opened).toHaveLength(1)
    expect(fake.opened[0].options).toEqual({
      config: { private: true, presence: { key: 'me' } },
    })
    // The second one learns who is here without waiting for a change.
    expect(seen).toHaveBeenCalledTimes(1)

    notes.leave()
    expect(fake.client.removeChannel).not.toHaveBeenCalled()
    edit.leave()
    edit.leave()
    expect(fake.client.removeChannel).toHaveBeenCalledTimes(1)
  })

  it('keeps a flag up while any place has it up', async () => {
    const notes = joinPresence('t2', 'me', { editing: false }, () => {})
    const edit = joinPresence('t2', 'me', { editing: true }, () => {})
    await flush()
    const channel = fake.opened[0]
    channel.status('SUBSCRIBED')
    expect(channel.tracked).toEqual([{ editing: true }])

    notes.update({ editing: false })
    expect(channel.tracked).toHaveLength(1)
    edit.leave()
    expect(channel.tracked).toEqual([{ editing: true }, { editing: false }])
    notes.leave()
  })

  it('announces itself again after a reconnect, and tells everyone who is here', async () => {
    const first = vi.fn()
    const second = vi.fn()
    const a = joinPresence('t3', 'me', { name: 'Me' }, first)
    const b = joinPresence('t3', 'me', { name: 'Me' }, second)
    await flush()
    const channel = fake.opened[0]
    channel.status('SUBSCRIBED')
    channel.status('CHANNEL_ERROR')
    channel.status('SUBSCRIBED')
    expect(channel.tracked).toHaveLength(2)

    channel.state = { ana: [{ name: 'Ana' }] }
    channel.sync()
    expect(first).toHaveBeenLastCalledWith(channel.state)
    expect(second).toHaveBeenLastCalledWith(channel.state)
    a.leave()
    b.leave()
  })

  it('opens nothing when everyone left before the token was ready', async () => {
    joinPresence('t4', 'me', {}, () => {}).leave()
    await flush()
    expect(fake.opened).toHaveLength(0)
  })

  it('opens a fresh channel when the task is opened again', async () => {
    joinPresence('t5', 'me', {}, () => {}).leave()
    const again = joinPresence('t5', 'me', {}, () => {})
    await flush()
    expect(fake.opened).toHaveLength(1)
    again.leave()
  })
})
