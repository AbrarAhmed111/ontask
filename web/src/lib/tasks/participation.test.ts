import { describe, expect, it } from 'vitest'
import {
  myPart,
  resolveTaskStatus,
  withMyPart,
} from '@/lib/tasks/participation'
import type {
  TaskCollaborator,
  WorkspaceTask,
  WorkspaceTaskStatus,
} from '@/types/workspace'

const NOW = 1_000_000

const part = (
  userId: string,
  participationStatus: WorkspaceTaskStatus,
  over: Partial<TaskCollaborator> = {},
): TaskCollaborator => ({
  id: `t:${userId}`,
  taskId: 't',
  workspaceId: 'w',
  userId,
  participationStatus,
  focusedSeconds: 0,
  startedAt: null,
  completedAt: null,
  removedAt: null,
  ...over,
})

const task = (
  collaborators: TaskCollaborator[],
  over: Partial<WorkspaceTask> = {},
): WorkspaceTask => ({
  id: 't',
  workspaceId: 'w',
  parentTaskId: null,
  goalId: null,
  createdBy: 'me',
  assignedTo: collaborators[0]?.userId ?? null,
  name: 'Task',
  plannedMinutes: null,
  workedSeconds: 60,
  status: resolveTaskStatus(collaborators),
  collaborators,
  startedAt: null,
  completedAt: null,
  ...over,
})

describe('resolveTaskStatus', () => {
  const cases: [WorkspaceTaskStatus[], WorkspaceTaskStatus][] = [
    [[], 'queued'],
    [['completed'], 'completed'],
    [['skipped', 'skipped'], 'skipped'],
    [['completed', 'skipped'], 'completed'],
    [['skipped', 'completed', 'skipped'], 'completed'],
    [['completed', 'queued'], 'queued'],
    [['skipped', 'paused'], 'paused'],
    [['paused', 'working'], 'working'],
    [['working', 'blocked'], 'blocked'],
  ]
  it.each(cases)('%j is %s', (parts, expected) => {
    expect(resolveTaskStatus(parts.map((p, i) => part(`u${i}`, p)))).toBe(
      expected,
    )
  })

  it('ignores someone who was taken off the task', () => {
    expect(
      resolveTaskStatus([
        part('a', 'completed'),
        part('b', 'queued', { removedAt: 5 }),
      ]),
    ).toBe('completed')
  })
})

describe('withMyPart', () => {
  it('finishes a task nobody was assigned to or had started', () => {
    const done = withMyPart(task([]), 'me', 'completed', NOW)
    expect(done).toMatchObject({ status: 'completed', completedAt: NOW })
    expect(myPart(done, 'me')).toMatchObject({
      participationStatus: 'completed',
      completedAt: NOW,
    })
  })

  it('finishes when the other person already skipped, and the reverse', () => {
    const skippedFirst = task([part('me', 'queued'), part('sara', 'skipped')])
    expect(withMyPart(skippedFirst, 'me', 'completed', NOW).status).toBe(
      'completed',
    )
    const finishedFirst = task([
      part('me', 'queued'),
      part('sara', 'completed'),
    ])
    expect(withMyPart(finishedFirst, 'me', 'skipped', NOW).status).toBe(
      'completed',
    )
  })

  it('keeps a shared task open until everyone is done', () => {
    const shared = task([part('me', 'queued'), part('sara', 'queued')])
    expect(withMyPart(shared, 'me', 'completed', NOW)).toMatchObject({
      status: 'queued',
      completedAt: null,
    })
  })

  it("stops only this person's timer and adds only their time", () => {
    const both = task(
      [
        part('me', 'working', { startedAt: NOW - 10_000 }),
        part('sara', 'working', { startedAt: NOW - 90_000 }),
      ],
      { startedAt: NOW - 90_000 },
    )
    expect(withMyPart(both, 'me', 'paused', NOW)).toMatchObject({
      status: 'working',
      workedSeconds: 70,
      startedAt: NOW - 90_000,
    })
  })

  it('counts from when this person starts', () => {
    expect(
      withMyPart(task([part('me', 'paused')]), 'me', 'working', NOW),
    ).toMatchObject({ status: 'working', startedAt: NOW, workedSeconds: 60 })
  })

  it('puts a finished task back in the queue, visible again', () => {
    const done = task([part('me', 'completed', { completedAt: 1 })], {
      completedAt: 1,
      completedClearedAt: 2,
    })
    expect(withMyPart(done, 'me', 'queued', NOW)).toMatchObject({
      status: 'queued',
      completedAt: null,
      completedClearedAt: null,
    })
  })
})
