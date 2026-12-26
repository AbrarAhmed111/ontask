import { beforeEach, expect, it, vi } from 'vitest'
import { fetchMemberTasks } from '@/hooks/useMemberTasks'

type Row = Record<string, unknown>
let tables: Record<string, Row[] | null>
const asked: { table: string; ids: unknown[] }[] = []

// Answers with the rows of the table that match every filter; null is a failure.
vi.mock('@/lib/supabase/client', () => ({
  createClient: () => ({
    from: (table: string) => {
      const tests: ((row: Row) => boolean)[] = []
      const query = {
        select: () => query,
        eq: (key: string, value: unknown) => {
          tests.push(row => row[key] === value)
          return query
        },
        is: (key: string, value: unknown) => query.eq(key, value),
        in: (key: string, values: unknown[]) => {
          if (key === 'id') asked.push({ table, ids: values })
          tests.push(row => values.includes(row[key]))
          return query
        },
        then: (done: (answer: unknown) => unknown) => {
          const rows = tables[table]
          return Promise.resolve(
            rows
              ? {
                  data: rows.filter(row => tests.every(test => test(row))),
                  error: null,
                }
              : { data: null, error: { message: 'no' } },
          ).then(done)
        },
      }
      return query
    },
  }),
}))

const part = (task_id: string, overrides: Row = {}): Row => ({
  task_id,
  workspace_id: 'w1',
  user_id: 'ada',
  removed_at: null,
  participation_status: 'queued',
  ...overrides,
})
const task = (id: string, overrides: Row = {}): Row => ({
  id,
  title: id,
  workspace_id: 'w1',
  status: 'queued',
  goal_id: null,
  planned_seconds: null,
  actual_seconds: 0,
  ...overrides,
})

beforeEach(() => {
  asked.length = 0
  tables = { task_collaborators: [], workspace_tasks: [], goals: [] }
})

it('lists what is still open for them, soonest first', async () => {
  tables.task_collaborators = [
    part('later'),
    part('soon', { participation_status: 'working' }),
    part('stuck'),
    part('left', { removed_at: '2026-01-01' }),
    part('did mine', { participation_status: 'completed' }),
    part('finished'),
    part('old goal'),
    part('elsewhere', { workspace_id: 'w2' }),
    part('of sam', { user_id: 'sam' }),
  ]
  tables.workspace_tasks = [
    task('later'),
    task('soon', { due_on: '2026-03-01', goal_id: 'g1' }),
    task('stuck', { due_on: '2026-04-01', status: 'blocked' }),
    task('left'),
    task('did mine'),
    task('finished', { status: 'completed' }),
    task('old goal', { goal_id: 'g2' }),
    task('elsewhere'),
    task('of sam'),
  ]
  tables.goals = [
    { id: 'g1', name: 'Launch', status: 'active' },
    { id: 'g2', name: 'Old', status: 'archived' },
  ]
  const found = await fetchMemberTasks('w1', 'ada')
  expect(found?.map(t => [t.task.name, t.part, t.goalName])).toEqual([
    ['soon', 'working', 'Launch'],
    ['stuck', 'blocked', null],
    ['later', 'queued', null],
  ])
})

it('asks for many tasks in parts', async () => {
  const ids = Array.from({ length: 250 }, (_, i) => `t${i}`)
  tables.task_collaborators = ids.map(id => part(id))
  tables.workspace_tasks = ids.map(id => task(id))
  expect(await fetchMemberTasks('w1', 'ada')).toHaveLength(250)
  expect(asked.map(a => a.ids.length)).toEqual([100, 100, 50])
})

it('says nothing is known when a read fails', async () => {
  tables.task_collaborators = [part('a')]
  tables.workspace_tasks = null
  expect(await fetchMemberTasks('w1', 'ada')).toBeNull()
})
