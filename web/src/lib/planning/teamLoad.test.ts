import { expect, it } from 'vitest'
import { teamLoad } from '@/lib/planning/teamLoad'
import type { WorkspaceTask } from '@/types/workspace'

const task = (id: string, more: Partial<WorkspaceTask>) =>
  ({
    id,
    status: 'queued',
    plannedMinutes: null,
    workedSeconds: 0,
    assignedTo: null,
    dueOn: null,
    ...more,
  }) as WorkspaceTask

const part = (userId: string, participationStatus: 'queued' | 'completed') =>
  ({ userId, participationStatus, removedAt: null }) as NonNullable<
    WorkspaceTask['collaborators']
  >[number]

it('adds up what is left for each person, and shows who has room', () => {
  const loads = teamLoad(
    [
      task('a', {
        assignedTo: 'ann',
        plannedMinutes: 120,
        workedSeconds: 3600,
        dueOn: '2027-01-09',
      }),
      task('b', {
        assignedTo: 'ann',
        collaborators: [part('ann', 'queued'), part('bo', 'queued')],
        plannedMinutes: 60,
        dueOn: '2027-01-16',
      }),
      task('c', { assignedTo: 'bo', status: 'completed', plannedMinutes: 600 }),
      // Bo's own part is done; what is left is Ann's.
      task('d', {
        assignedTo: 'bo',
        collaborators: [part('ann', 'queued'), part('bo', 'completed')],
      }),
      task('e', { dueOn: '2027-01-17' }),
    ],
    ['ann', 'bo', 'cy'],
    '2027-01-10',
  )
  expect(
    loads.map(l => [
      l.userId,
      l.tasks.length,
      l.seconds,
      l.unplanned,
      l.overdue,
      l.soon,
    ]),
  ).toEqual([
    ['ann', 3, 3600 + 1800, 1, 1, 1],
    ['bo', 1, 1800, 0, 0, 1],
    ['cy', 0, 0, 0, 0, 0],
    [null, 1, 0, 1, 0, 0],
  ])
})
