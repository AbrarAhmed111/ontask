import { describe, expect, it } from 'vitest'
import {
  ClientProjectPayload,
  readClientProject,
} from '@/lib/projects/clientProject'
import {
  describeDeadline,
  projectRights,
  sortProjects,
  sumProgress,
  timeGone,
  workloadOf,
} from '@/lib/projects/projects'
import type {
  GoalProgress,
  Project,
  TaskCollaborator,
  WorkspacePermission,
  WorkspaceTask,
} from '@/types/workspace'

const project = (values: Partial<Project> = {}): Project => ({
  id: 'p',
  workspaceId: 'w',
  name: 'Website',
  description: null,
  clientName: null,
  status: 'active',
  health: null,
  startOn: null,
  dueOn: null,
  isPrivate: false,
  createdBy: 'alice',
  createdAt: '',
  completedAt: null,
  ...values,
})
const goal = (values: Partial<GoalProgress>): GoalProgress => ({
  goalId: 'g',
  projectId: 'p',
  total: 0,
  done: 0,
  overdue: 0,
  blocked: 0,
  workedSeconds: 0,
  ...values,
})

describe('progress', () => {
  it('is that of the tasks, whatever Goal they are in', () => {
    // Two of three, not the average of 100% and 0%.
    expect(
      sumProgress([
        goal({ total: 2, done: 2, workedSeconds: 60 }),
        goal({ total: 1, overdue: 1, workedSeconds: 30 }),
      ]),
    ).toEqual({
      total: 3,
      done: 2,
      overdue: 1,
      blocked: 0,
      workedSeconds: 90,
      percent: 67,
    })
  })

  it('is 0% of nothing', () => {
    expect(sumProgress([]).percent).toBe(0)
  })
})

describe('describeDeadline', () => {
  const on = (dueOn: string | null, status: Project['status'] = 'active') =>
    describeDeadline({ dueOn, status }, '2026-12-25')

  it('counts the days', () => {
    expect(on('2027-01-06')).toEqual({ text: '12 days left', late: false })
    expect(on('2026-12-26')).toEqual({ text: '1 day left', late: false })
    expect(on('2026-12-25')).toEqual({ text: 'Due today', late: false })
    expect(on('2026-12-22')).toEqual({ text: '3 days over', late: true })
  })

  it('says nothing without a date or once it is over', () => {
    expect(on(null)).toBeNull()
    expect(on('2026-12-22', 'completed')).toBeNull()
  })
})

describe('timeGone', () => {
  const gone = (startOn: string | null, dueOn: string | null) =>
    timeGone({ startOn, dueOn, status: 'active' }, '2026-12-25')

  it('is how much of the planned time has passed', () => {
    expect(gone('2026-12-20', '2026-12-30')).toBe(50)
    expect(gone('2026-12-01', '2026-12-11')).toBe(100)
  })

  it('needs two dates, in order, and a start that has come', () => {
    expect(gone(null, '2026-12-30')).toBeNull()
    expect(gone('2026-12-20', null)).toBeNull()
    expect(gone('2026-12-25', '2026-12-25')).toBeNull()
    expect(gone('2027-01-01', '2027-02-01')).toBeNull()
  })
})

describe('sortProjects', () => {
  it('puts what is going on first, soonest due before undated', () => {
    const names = sortProjects([
      project({ name: 'Done', status: 'completed', dueOn: '2020-01-01' }),
      project({ name: 'Undated' }),
      project({ name: 'Planned', status: 'planned', dueOn: '2020-01-01' }),
      project({ name: 'Later', dueOn: '2027-03-01' }),
      project({ name: 'Soon', dueOn: '2027-01-01' }),
    ]).map(item => item.name)
    expect(names).toEqual(['Soon', 'Later', 'Undated', 'Planned', 'Done'])
  })
})

describe('workloadOf', () => {
  const person = (
    userId: string,
    participationStatus: TaskCollaborator['participationStatus'] = 'queued',
    removedAt: number | null = null,
  ) => ({ userId, participationStatus, removedAt }) as TaskCollaborator
  const task = (id: string, values: Partial<WorkspaceTask>) =>
    ({
      id,
      status: 'queued',
      parentTaskId: null,
      assignedTo: null,
      collaborators: [],
      ...values,
    }) as unknown as WorkspaceTask

  it('counts a shared task for each person, by their own part', () => {
    const load = workloadOf(
      [
        task('a', {
          assignedTo: 'sara',
          collaborators: [person('sara', 'completed'), person('omar')],
        }),
        task('b', { assignedTo: 'omar' }),
        task('c', { assignedTo: 'sara', status: 'completed' }),
      ],
      item => item.id === 'b',
    )
    expect(load).toEqual([
      { userId: 'omar', open: 2, done: 0, overdue: 1 },
      { userId: 'sara', open: 0, done: 2, overdue: 0 },
    ])
  })

  it('leaves out a task that has subtasks, and who was taken off', () => {
    expect(
      workloadOf(
        [
          task('parent', { assignedTo: 'omar' }),
          task('child', {
            parentTaskId: 'parent',
            collaborators: [person('sara'), person('omar', 'queued', 1)],
          }),
        ],
        () => false,
      ),
    ).toEqual([{ userId: 'sara', open: 1, done: 0, overdue: 0 }])
  })

  it('lists what nobody is on last, while some of it is open', () => {
    const open = workloadOf(
      [task('a', {}), task('b', {}), task('c', { assignedTo: 'sara' })],
      () => false,
    )
    expect(open.map(load => load.userId)).toEqual(['sara', null])
    expect(workloadOf([task('a', { status: 'skipped' })], () => false)).toEqual(
      [],
    )
  })
})

describe('projectRights', () => {
  const rights = (
    userId: string,
    allowed: WorkspacePermission[] = [],
    role: 'owner' | 'admin' | 'member' = 'member',
  ) =>
    projectRights({
      project: project(),
      members: [
        { projectId: 'p', userId: 'lead', role: null, isLead: true },
        { projectId: 'p', userId: 'sara', role: 'Design', isLead: false },
      ],
      userId,
      role,
      can: permission => allowed.includes(permission),
    })

  it('lets anybody on it add to it, and its lead change it', () => {
    expect(rights('sara')).toMatchObject({ manage: false, contribute: true })
    expect(rights('lead')).toMatchObject({ manage: true, contribute: true })
    expect(rights('omar')).toMatchObject({ manage: false, contribute: false })
  })

  it('lets whoever may edit Projects change any, but delete only their own', () => {
    expect(rights('omar', ['manage_goals'])).toMatchObject({
      manage: true,
      remove: false,
    })
    expect(rights('alice', ['manage_goals']).remove).toBe(true)
    expect(rights('omar', ['manage_goals', 'delete_others_work']).remove).toBe(
      true,
    )
    // Leading a project is not a reason to delete it.
    expect(rights('lead').remove).toBe(false)
  })

  it('leaves clients to those who invite people, and posts to Admins', () => {
    expect(rights('lead').inviteClients).toBe(false)
    expect(rights('omar', ['invite_members']).inviteClients).toBe(true)
    expect(rights('omar', [], 'admin').deletePosts).toBe(true)
    expect(rights('lead').deletePosts).toBe(false)
  })
})

describe('readClientProject', () => {
  const payload: ClientProjectPayload = {
    id: 'p',
    name: 'Website',
    description: null,
    client_name: 'Acme',
    status: 'active',
    health: 'on_track',
    start_on: null,
    due_on: null,
    completed_at: null,
    workspace_name: 'Studio',
    accent: 'ocean',
    access: ['tasks'],
    goals: [
      {
        id: 'g1',
        name: 'Design',
        status: 'active',
        target_date: null,
        total: 3,
        done: 1,
      },
      {
        id: 'g2',
        name: 'Build',
        status: 'active',
        target_date: null,
        total: 1,
        done: 0,
      },
    ],
    tasks: [
      {
        id: 'child',
        goal_id: 'g1',
        parent_task_id: 'top',
        title: 'Logo',
        status: 'paused',
        due_on: null,
        assignee: null,
      },
      {
        id: 'other',
        goal_id: 'g1',
        parent_task_id: null,
        title: 'Fonts',
        status: 'skipped',
        due_on: null,
        assignee: null,
      },
      {
        id: 'top',
        goal_id: 'g1',
        parent_task_id: null,
        title: 'Brand',
        status: 'blocked',
        due_on: null,
        assignee: null,
      },
    ],
    team: null,
    files: [],
  }

  it('puts subtasks under their task and says where each is, in plain words', () => {
    const read = readClientProject(payload)
    expect(
      read.goals[0].tasks.map(task => [task.title, task.state, task.under]),
    ).toEqual([
      ['Fonts', 'Done', false],
      ['Brand', 'Blocked', false],
      ['Logo', 'In progress', true],
    ])
    expect(read.goals[1].tasks).toEqual([])
    expect([read.done, read.total]).toEqual([1, 4])
  })

  it('tells what is kept from them from what is empty', () => {
    const read = readClientProject({ ...payload, tasks: null })
    expect(read.seesTasks).toBe(false)
    expect(read.team).toBeNull()
    expect(read.files).toEqual([])
  })
})
