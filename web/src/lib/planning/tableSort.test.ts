import { expect, it } from 'vitest'
import { nextSort, sortTable } from '@/lib/planning/tableSort'
import type { WorkspaceTask } from '@/types/workspace'

const task = (name: string, more: Partial<WorkspaceTask> = {}) =>
  ({
    id: name,
    name,
    status: 'queued',
    priority: null,
    dueOn: null,
    dueTime: null,
    ...more,
  }) as WorkspaceTask

const tasks = [
  task('b', { priority: 'low', dueOn: '2027-01-09' }),
  task('a', { status: 'working' }),
  task('c', { priority: 'high', dueOn: '2027-01-05' }),
]
const order = (...args: Parameters<typeof nextSort>) =>
  sortTable(tasks, nextSort(...args), () => '')
    .map(t => t.name)
    .join('')

it('puts a column in order, then turns it round, then lets it go', () => {
  expect(order(null, 'due')).toBe('cba')
  expect(order({ column: 'due', isReversed: false }, 'due')).toBe('bca')
  expect(order({ column: 'due', isReversed: true }, 'due')).toBe('bac')
  expect(order(null, 'priority')).toBe('cba')
  expect(order(null, 'name')).toBe('abc')
  expect(order(null, 'status')).toBe('bca')
})
