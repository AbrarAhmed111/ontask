import { describe, expect, it } from 'vitest'
import type { WorkspaceTask } from '@/types/workspace'
import { changedSince, editableSnapshot } from './remoteChange'

function task(overrides: Partial<WorkspaceTask> = {}): WorkspaceTask {
  return {
    id: 't1',
    workspaceId: 'w1',
    parentTaskId: null,
    goalId: null,
    createdBy: 'u1',
    assignedTo: 'u1',
    name: 'Write spec',
    description: null,
    plannedMinutes: 60,
    workedSeconds: 0,
    status: 'pending',
    collaborators: [],
    progressLabel: undefined,
    progressPercentage: undefined,
    startedAt: null,
    completedAt: null,
    ...overrides,
  } as WorkspaceTask
}

describe('remote change detection', () => {
  it('is unchanged when nothing edited by someone else changed', () => {
    const base = editableSnapshot(task())
    expect(changedSince(base, task())).toBe(false)
  })

  it('ignores fields the edit form does not touch', () => {
    const base = editableSnapshot(task())
    expect(changedSince(base, task({ workedSeconds: 900, startedAt: 5 }))).toBe(
      false,
    )
  })

  it('detects a rename, a new description and a new planned time', () => {
    const base = editableSnapshot(task())
    expect(changedSince(base, task({ name: 'Write the spec' }))).toBe(true)
    expect(changedSince(base, task({ description: 'Notes' }))).toBe(true)
    expect(changedSince(base, task({ plannedMinutes: 90 }))).toBe(true)
  })

  it('detects an assignee change, ignoring removed collaborators', () => {
    const base = editableSnapshot(task())
    const added = task({
      collaborators: [
        {
          userId: 'u2',
          removedAt: null,
        },
      ] as WorkspaceTask['collaborators'],
    })
    expect(changedSince(base, added)).toBe(true)

    const removed = task({
      collaborators: [
        { userId: 'u2', removedAt: 123 },
      ] as WorkspaceTask['collaborators'],
    })
    expect(changedSince(base, removed)).toBe(false)
  })

  it('treats collaborator order as irrelevant', () => {
    const two = (ids: string[]) =>
      task({
        collaborators: ids.map(userId => ({
          userId,
          removedAt: null,
        })) as WorkspaceTask['collaborators'],
      })
    expect(editableSnapshot(two(['a', 'b']))).toBe(
      editableSnapshot(two(['b', 'a'])),
    )
  })
})
