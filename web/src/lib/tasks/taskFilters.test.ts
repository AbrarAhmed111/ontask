import { describe, expect, it } from 'vitest'
import {
  ASSIGNED_TO_ME,
  NONE,
  NO_FILTERS,
  TaskFilters,
  applyFilters,
  canReorder,
  isFiltering,
  readFilters,
  sameFilters,
} from '@/lib/tasks/taskFilters'
import type { WorkspaceTask } from '@/types/workspace'

const context = {
  userId: 'me-id',
  timeZone: 'UTC',
  now: Date.parse('2026-12-24T12:00:00Z'),
  labelIds: new Set(['bug', 'ops']),
}

const task = (
  id: string,
  over: Partial<WorkspaceTask> = {},
): WorkspaceTask => ({
  id,
  workspaceId: 'w1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'u1',
  assignedTo: null,
  name: id,
  description: null,
  plannedMinutes: null,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...over,
})

const ids = (tasks: WorkspaceTask[], filters: Partial<TaskFilters>) =>
  applyFilters(tasks, { ...NO_FILTERS, ...filters }, context).map(t => t.id)

describe('applyFilters', () => {
  const list = [
    task('a', { assignedTo: 'me-id', priority: 'low', dueOn: '2026-12-23' }),
    task('b', { assignedTo: 'sam', priority: 'urgent', labelIds: ['bug'] }),
    task('c', { dueOn: '2026-12-24', labelIds: ['ops'], description: 'Login' }),
    task('d', { dueOn: '2026-12-30', priority: 'high' }),
    task('e', { dueOn: '2026-12-31' }),
    task('f', { dueOn: '2026-12-20', status: 'completed' }),
  ]

  it('returns the list untouched without filters', () => {
    expect(applyFilters(list, NO_FILTERS, context)).toBe(list)
  })

  it('searches names and descriptions, whatever the case', () => {
    expect(ids(list, { search: ' LOGIN ' })).toEqual(['c'])
  })

  it('filters by person, including me and nobody', () => {
    expect(ids(list, { assignees: [ASSIGNED_TO_ME] })).toEqual(['a'])
    expect(ids(list, { assignees: ['sam', ASSIGNED_TO_ME] })).toEqual([
      'a',
      'b',
    ])
    expect(ids(list, { assignees: [NONE] })).toEqual(['c', 'd', 'e', 'f'])
  })

  it('filters by priority and label', () => {
    expect(ids(list, { priorities: ['urgent', 'high'] })).toEqual(['b', 'd'])
    expect(ids(list, { priorities: [NONE] })).toEqual(['c', 'e', 'f'])
    expect(ids(list, { labelIds: ['bug', 'ops'] })).toEqual(['b', 'c'])
  })

  it('ignores a label that no longer exists', () => {
    expect(ids(list, { labelIds: ['gone'] })).toHaveLength(list.length)
    expect(ids(list, { labelIds: ['gone', 'bug'] })).toEqual(['b'])
  })

  it('filters by due date', () => {
    // A finished task is never overdue.
    expect(ids(list, { due: 'overdue' })).toEqual(['a'])
    expect(ids(list, { due: 'today' })).toEqual(['c'])
    expect(ids(list, { due: 'week' })).toEqual(['c', 'd'])
    expect(ids(list, { due: 'none' })).toEqual(['b'])
  })

  it('narrows with every filter added', () => {
    expect(ids(list, { due: 'week', priorities: ['high'] })).toEqual(['d'])
  })

  it('sorts without hiding, keeping ties in the shared order', () => {
    expect(ids(list, { sort: 'due' })).toEqual(['f', 'a', 'c', 'd', 'e', 'b'])
    expect(ids(list, { sort: 'priority' })).toEqual([
      'b',
      'd',
      'a',
      'c',
      'e',
      'f',
    ])
  })
})

describe('tasks with subtasks', () => {
  const tree = [
    task('launch'),
    task('copy', { parentTaskId: 'launch', priority: 'high' }),
    task('images', { parentTaskId: 'launch' }),
    task('other', { priority: 'low' }),
  ]

  it('keeps a parent for its matching subtasks only', () => {
    expect(ids(tree, { priorities: ['high'] })).toEqual(['launch', 'copy'])
  })

  it('keeps every subtask when the parent itself matches', () => {
    expect(ids(tree, { search: 'launch' })).toEqual([
      'launch',
      'copy',
      'images',
    ])
  })

  it('sorts a parent by its most pressing open subtask', () => {
    const [launch, copy, images, other] = tree
    const roots = (list: WorkspaceTask[]) =>
      applyFilters(list, { ...NO_FILTERS, sort: 'priority' }, context)
        .filter(t => !t.parentTaskId)
        .map(t => t.id)
    expect(roots([other, launch, copy, images])).toEqual(['launch', 'other'])
    expect(
      roots([other, launch, { ...copy, status: 'completed' }, images]),
    ).toEqual(['other', 'launch'])
  })
})

describe('filter state', () => {
  it('knows when the list is partial or re-sorted', () => {
    expect(isFiltering(NO_FILTERS)).toBe(false)
    expect(isFiltering({ ...NO_FILTERS, search: '  ' })).toBe(false)
    expect(isFiltering({ ...NO_FILTERS, sort: 'due' })).toBe(false)
    expect(isFiltering({ ...NO_FILTERS, due: 'today' })).toBe(true)
    expect(canReorder(NO_FILTERS)).toBe(true)
    expect(canReorder({ ...NO_FILTERS, sort: 'due' })).toBe(false)
    expect(canReorder({ ...NO_FILTERS, search: 'x' })).toBe(false)
  })

  it('compares regardless of the order choices were made in', () => {
    const a = { ...NO_FILTERS, labelIds: ['x', 'y'] }
    expect(sameFilters(a, { ...NO_FILTERS, labelIds: ['y', 'x'] })).toBe(true)
    expect(sameFilters(a, NO_FILTERS)).toBe(false)
  })

  it('reads a stored view defensively', () => {
    for (const junk of [null, undefined, 'x', 7, [], { due: 'toString' }])
      expect(readFilters(junk)).toEqual(NO_FILTERS)
    expect(
      readFilters({
        search: 'login',
        assignees: ['me', 4, 'me'],
        priorities: ['urgent', 'someday', 'none'],
        labelIds: 'bug',
        due: 'week',
        sort: 'alphabetical',
        extra: true,
      }),
    ).toEqual({
      ...NO_FILTERS,
      search: 'login',
      assignees: ['me'],
      priorities: ['urgent', 'none'],
      due: 'week',
    })
  })
})
