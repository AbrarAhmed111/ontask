import { expect, it } from 'vitest'
import { countWork, needsAttention, workOf } from '@/lib/planning/attention'
import type { TaskDependency, WorkspaceTask } from '@/types/workspace'

const NOW = Date.parse('2027-01-10T12:00:00Z')
const task = (id: string, more: Partial<WorkspaceTask> = {}) =>
  ({
    id,
    name: id,
    status: 'queued',
    goalId: null,
    parentTaskId: null,
    assignedTo: 'ann',
    dueOn: null,
    dueTime: null,
    completedAt: null,
    completedClearedAt: null,
    ...more,
  }) as WorkspaceTask

const tasks = [
  task('parent'),
  task('child', { parentTaskId: 'parent', status: 'working' }),
  task('closed', { goalId: 'done' }),
  task('finished', {
    status: 'completed',
    completedAt: Date.parse('2027-01-10T01:00:00Z'),
  }),
  task('earlier', {
    status: 'completed',
    completedAt: Date.parse('2027-01-09T01:00:00Z'),
  }),
  task('late', { dueOn: '2027-01-08' }),
  task('later', { dueOn: '2027-01-05' }),
  task('stuck', { status: 'blocked' }),
  task('nobody', { dueOn: '2027-01-12', assignedTo: null }),
  task('far', { dueOn: '2027-02-12', assignedTo: null }),
]
const work = workOf(tasks, [{ id: 'done', status: 'completed' }])

it('counts what can be done once, and nothing of a finished Goal', () => {
  expect(work.map(t => t.id)).not.toContain('parent')
  expect(work.map(t => t.id)).not.toContain('closed')
  expect(countWork(work, 'UTC', NOW)).toEqual({
    inProgress: 1,
    blocked: 1,
    todo: 4,
    completedToday: 1,
  })
})

it('lists what is wrong, most pressing first', () => {
  const list = (isPersonal: boolean, links: TaskDependency[] = []) =>
    needsAttention(work, tasks, links, {
      timeZone: 'UTC',
      now: NOW,
      isPersonal,
    }).map(item => `${item.task.id} ${item.kind} ${item.days}`)
  expect(list(false)).toEqual([
    'later overdue 5',
    'late overdue 2',
    'stuck blocked 0',
    'nobody unassigned 2',
  ])
  expect(list(true)).not.toContain('nobody unassigned 2')
})
