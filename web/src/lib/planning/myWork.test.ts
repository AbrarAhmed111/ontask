import { describe, expect, it } from 'vitest'
import {
  MyTask,
  MyTaskWorkspace,
  dueState,
  filterMyWork,
  groupMyWork,
  isMyOpenTask,
  labelsOfMyWork,
  todayLists,
} from '@/lib/planning/myWork'
import { NO_FILTERS } from '@/lib/tasks/taskFilters'
import type {
  TaskCollaborator,
  WorkspaceLabel,
  WorkspaceTask,
} from '@/types/workspace'

const ME = 'me'
const NOW = Date.parse('2026-12-25T10:00:00Z')

const workspace = (over: Partial<MyTaskWorkspace> = {}): MyTaskWorkspace => ({
  id: 'acme',
  name: 'Acme',
  slug: 'acme',
  type: 'shared',
  accent: 'ocean',
  timezone: 'UTC',
  ...over,
})
const HOME = workspace({
  id: 'home',
  name: 'Personal Workspace',
  slug: 'personal-workspace',
  type: 'personal',
})
const part = (
  userId: string,
  participationStatus: TaskCollaborator['participationStatus'] = 'queued',
): TaskCollaborator => ({
  id: userId,
  taskId: 't',
  workspaceId: 'acme',
  userId,
  participationStatus,
  focusedSeconds: 0,
  startedAt: null,
  completedAt: null,
  removedAt: null,
})
const item = (
  name: string,
  task: Partial<WorkspaceTask> = {},
  over: Partial<MyTask> = {},
): MyTask => ({
  task: {
    id: name,
    workspaceId: 'acme',
    parentTaskId: null,
    goalId: null,
    createdBy: ME,
    assignedTo: ME,
    name,
    description: null,
    plannedMinutes: null,
    workedSeconds: 0,
    status: 'queued',
    startedAt: null,
    completedAt: null,
    collaborators: [part(ME)],
    ...task,
  },
  workspace: workspace(),
  goalName: null,
  parentName: null,
  subtasks: 0,
  openSubtasks: 0,
  waitingOn: [],
  people: [],
  labels: [],
  ...over,
})
const names = (items: MyTask[]) => items.map(({ task }) => task.name)
const groups = (...args: Parameters<typeof groupMyWork>) =>
  groupMyWork(...args).map(group => [group.label, names(group.items)])

describe('dueState', () => {
  const state = (task: Partial<WorkspaceTask>, timezone = 'UTC') =>
    dueState(item('t', task, { workspace: workspace({ timezone }) }), NOW)

  it('tells late, today, this week and later apart', () => {
    expect(state({})).toBe('none')
    expect(state({ dueOn: '2026-12-24' })).toBe('overdue')
    expect(state({ dueOn: '2026-12-25' })).toBe('today')
    expect(state({ dueOn: '2026-12-26' })).toBe('week')
    expect(state({ dueOn: '2026-12-31' })).toBe('week')
    expect(state({ dueOn: '2027-01-01' })).toBe('later')
  })

  it('counts a time that has passed today as late', () => {
    expect(state({ dueOn: '2026-12-25', dueTime: '09:30' })).toBe('overdue')
    expect(state({ dueOn: '2026-12-25', dueTime: '10:30' })).toBe('today')
  })

  it("goes by the task's workspace, not one clock for all", () => {
    // 10:00 UTC on the 25th is already the 26th in Kiritimati (UTC+14).
    const due = { dueOn: '2026-12-26' }
    expect(state(due, 'UTC')).toBe('week')
    expect(state(due, 'Pacific/Kiritimati')).toBe('today')
    expect(state({ dueOn: '2026-12-25' }, 'Pacific/Kiritimati')).toBe('overdue')
  })
})

describe('isMyOpenTask', () => {
  it('drops a task when my part is over, though others are still on it', () => {
    const shared = (mine: TaskCollaborator['participationStatus']) =>
      item('t', {
        status: 'working',
        collaborators: [part(ME, mine), part('sara', 'working')],
      })
    expect(isMyOpenTask(shared('working'), ME)).toBe(true)
    expect(isMyOpenTask(shared('completed'), ME)).toBe(false)
    expect(isMyOpenTask(shared('skipped'), ME)).toBe(false)
  })

  it('has tasks nobody is on only from the Personal Workspace', () => {
    const nobody = { collaborators: [] }
    expect(isMyOpenTask(item('t', nobody), ME)).toBe(false)
    expect(isMyOpenTask(item('t', nobody, { workspace: HOME }), ME)).toBe(true)
    expect(
      isMyOpenTask(
        item('t', { ...nobody, status: 'completed' }, { workspace: HOME }),
        ME,
      ),
    ).toBe(false)
  })

  it('leaves out a task I was taken off', () => {
    const removed = { ...part(ME), removedAt: NOW }
    expect(isMyOpenTask(item('t', { collaborators: [removed] }), ME)).toBe(
      false,
    )
  })
})

describe('groupMyWork', () => {
  const items = [
    item('someday'),
    item('friday', { dueOn: '2026-12-25', priority: 'low' }),
    item('late', { dueOn: '2026-12-20' }),
    item('friday, urgent', { dueOn: '2026-12-25', priority: 'urgent' }),
    item('mine', { priority: 'urgent' }, { workspace: HOME }),
  ]

  it('by due date: late first, the most important first within a day', () => {
    expect(groups(items, 'due', NOW)).toEqual([
      ['Overdue', ['late']],
      ['Due today', ['friday, urgent', 'friday']],
      ['No due date', ['mine', 'someday']],
    ])
  })

  it('by workspace: the Personal Workspace first', () => {
    expect(groups(items, 'workspace', NOW)).toEqual([
      ['Personal Workspace', ['mine']],
      ['Acme', ['late', 'friday, urgent', 'friday', 'someday']],
    ])
  })

  it('by priority: the highest first, none last', () => {
    expect(groups(items, 'priority', NOW)).toEqual([
      ['Urgent', ['friday, urgent', 'mine']],
      ['Low', ['friday']],
      ['No priority', ['late', 'someday']],
    ])
  })

  it('keeps two workspaces of the same name apart', () => {
    const twin = workspace({ id: 'acme-2', slug: 'acme-2' })
    expect(
      groups([item('a'), item('b', {}, { workspace: twin })], 'workspace', NOW),
    ).toEqual([
      ['Acme', ['a']],
      ['Acme', ['b']],
    ])
  })
})

describe('labels and filters', () => {
  const label = (id: string, name: string): WorkspaceLabel => ({
    id,
    workspaceId: 'acme',
    name,
    color: 'blue',
    createdBy: null,
    createdAt: '',
  })
  const bug = label('l1', 'Bug')
  const items = [
    item('fix', { labelIds: ['l1'] }, { labels: [bug] }),
    item('fix again', { labelIds: ['l1'] }, { labels: [bug] }),
    item(
      'at home',
      { labelIds: ['l2'] },
      {
        labels: [label('l2', 'bug')],
        workspace: HOME,
      },
    ),
    item('chore', { labelIds: ['l3'] }, { labels: [label('l3', 'Admin')] }),
  ]

  it('lists each label once, and says whose it is when names repeat', () => {
    expect(labelsOfMyWork(items).map(l => l.name)).toEqual([
      'Admin',
      'Bug (Acme)',
      'bug (Personal Workspace)',
    ])
  })

  it("filters by label, and by the due date of the task's workspace", () => {
    const filter = (filters: object, list = items) =>
      names(filterMyWork(list, { ...NO_FILTERS, ...filters }, ME, NOW))
    expect(filter({ labelIds: ['l1'] })).toEqual(['fix', 'fix again'])
    expect(
      filter({ due: 'today' }, [
        item('utc', { dueOn: '2026-12-26' }),
        item(
          'island',
          { dueOn: '2026-12-26' },
          {
            workspace: workspace({ timezone: 'Pacific/Kiritimati' }),
          },
        ),
      ]),
    ).toEqual(['island'])
  })
})

describe('todayLists', () => {
  const items = [
    item('no date'),
    item('tomorrow', { dueOn: '2026-12-26' }),
    item('today', { dueOn: '2026-12-25' }),
    item('late', { dueOn: '2026-12-24' }),
  ]

  it('has what is late, what is due, and the rest by how soon it is due', () => {
    const lists = todayLists(items, NOW)
    expect(names(lists.overdue)).toEqual(['late'])
    expect(names(lists.today)).toEqual(['today'])
    expect(names(lists.unplanned)).toEqual(['tomorrow', 'no date'])
  })

  it('leaves out of "not planned yet" what has time set aside', () => {
    const lists = todayLists(items, NOW, new Set(['tomorrow', 'today']))
    expect(names(lists.unplanned)).toEqual(['no date'])
    // Setting time aside does not hide that it is due.
    expect(names(lists.today)).toEqual(['today'])
  })
})
