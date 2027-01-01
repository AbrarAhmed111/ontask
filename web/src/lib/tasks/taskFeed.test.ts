import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createFakeSupabase } from '@/test/fakeSupabase'
import type { SupabaseClient } from '@supabase/supabase-js'
import { loadTaskList } from '@/lib/tasks/loadTaskLists'
import { forgetTaskFeeds, watchTasks } from '@/lib/tasks/taskFeed'

const fake = createFakeSupabase()
const supabase = fake.client as unknown as SupabaseClient
beforeEach(() => fake.reset())

describe('the live connection of a workspace', () => {
  it('is one channel however many lists watch, closed by the last to leave', () => {
    forgetTaskFeeds()
    const channel = vi.spyOn(fake.client, 'channel')
    const remove = vi.spyOn(fake.client, 'removeChannel')
    const seen = [vi.fn(), vi.fn()]
    const stops = seen.map(onTask => watchTasks(supabase, 'ws', { onTask }))
    expect(channel).toHaveBeenCalledTimes(1)
    fake.emit('workspace_tasks', { eventType: 'UPDATE', new: {}, old: {} })
    seen.forEach(onTask => expect(onTask).toHaveBeenCalledTimes(1))
    stops[0]()
    expect(remove).not.toHaveBeenCalled()
    stops[1]()
    expect(remove).toHaveBeenCalledTimes(1)
  })
})

describe('the lists of a workspace', () => {
  const row = (id: string, goal_id: string | null) => ({
    id,
    workspace_id: 'ws',
    goal_id,
    title: id,
    status: 'queued',
    actual_seconds: 0,
  })

  it('asked for together are read together, each getting its own tasks', async () => {
    fake.setRows('workspace_tasks', [
      row('a', 'g1'),
      row('b', 'g2'),
      row('c', null),
    ])
    const lists = await Promise.all(
      ['g1', 'g2', null].map(list => loadTaskList(supabase, 'ws', list)),
    )
    expect(lists.map(list => list?.map(task => task.id))).toEqual([
      ['a'],
      ['b'],
      ['c'],
    ])
    // One for the Goals, one for the tasks outside them, one for the people.
    expect(fake.reads).toHaveLength(3)
  })

  it('say so when they could not be read', async () => {
    fake.failReads('workspace_tasks', true)
    expect(await loadTaskList(supabase, 'ws', 'g1')).toBeNull()
  })
})
