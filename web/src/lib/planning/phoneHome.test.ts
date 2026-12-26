import { describe, expect, it } from 'vitest'
import { phoneHome } from '@/lib/planning/phoneHome'
import type { WorkspaceTask, WorkspaceTaskStatus } from '@/types/workspace'

const task = (
  id: string,
  status: WorkspaceTaskStatus,
  extra: Partial<WorkspaceTask> = {},
) =>
  ({
    id,
    status,
    goalId: null,
    parentTaskId: null,
    assignedTo: 'me',
    collaborators: [],
    dueOn: null,
    dueTime: null,
    ...extra,
  }) as unknown as WorkspaceTask
const part = (userId: string, participationStatus: WorkspaceTaskStatus) => ({
  userId,
  participationStatus,
  removedAt: null,
})
const ids = (tasks: WorkspaceTask[]) => tasks.map(t => t.id)

describe('phoneHome', () => {
  it('puts what is running first, then started, then what is due first', () => {
    const home = phoneHome(
      [
        task('later', 'queued', { dueOn: '2026-12-30' }),
        task('undated', 'queued'),
        task('soon', 'queued', { dueOn: '2026-12-27' }),
        task('started', 'paused'),
        task('running', 'working'),
        task('done', 'completed'),
        task('theirs', 'queued', { assignedTo: 'sara' }),
      ],
      [],
      'me',
      false,
    )
    expect(ids(home.running)).toEqual(['running'])
    expect(ids(home.mine)).toEqual(['started', 'soon', 'later', 'undated'])
  })

  it("goes by this person's own part of a shared task", () => {
    const home = phoneHome(
      [
        task('shared', 'working', {
          collaborators: [part('me', 'queued'), part('sara', 'working')],
        } as Partial<WorkspaceTask>),
        task('my-part-done', 'working', {
          collaborators: [part('me', 'completed'), part('ben', 'working')],
        } as Partial<WorkspaceTask>),
      ],
      [],
      'me',
      false,
    )
    expect(ids(home.running)).toEqual([])
    expect(ids(home.mine)).toEqual(['shared'])
    expect(home.others.map(o => [o.userId, o.task.id])).toEqual([
      ['sara', 'shared'],
      ['ben', 'my-part-done'],
    ])
  })

  it('leaves out containers, closed goals and, from the list, blocked tasks', () => {
    const home = phoneHome(
      [
        task('parent', 'queued'),
        task('child', 'queued', { parentTaskId: 'parent' }),
        task('archived', 'queued', { goalId: 'old' }),
        task('stuck', 'blocked'),
      ],
      [{ id: 'old', status: 'archived' }],
      'me',
      false,
    )
    expect(ids(home.mine)).toEqual(['child'])
    expect(ids(home.blocked)).toEqual(['stuck'])
  })

  it('takes every task of a Personal Workspace as own', () => {
    const home = phoneHome(
      [task('unassigned', 'queued', { assignedTo: null })],
      [],
      'me',
      true,
    )
    expect(ids(home.mine)).toEqual(['unassigned'])
    expect(home.others).toEqual([])
  })
})
