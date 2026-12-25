import { describe, expect, it } from 'vitest'
import {
  TimerActor,
  canControlTimer,
  canEmergencyStop,
  canReopenTask,
  timerLockReason,
} from '@/lib/tasks/timerPermissions'
import type { WorkspaceTask } from '@/types/workspace'

type TimerTask = Pick<WorkspaceTask, 'assignedTo' | 'status'>

const task = (
  assignedTo: string | null,
  status: WorkspaceTask['status'] = 'queued',
): TimerTask => ({ assignedTo, status })

const member = (userId: string): TimerActor => ({
  userId,
  isPersonal: false,
  isAdmin: false,
})
const admin = (userId: string): TimerActor => ({
  userId,
  isPersonal: false,
  isAdmin: true,
})
const personal = (userId: string): TimerActor => ({
  userId,
  isPersonal: true,
  isAdmin: true,
})

describe('canControlTimer', () => {
  it('lets the current assignee control the timer', () => {
    expect(canControlTimer(task('alice'), member('alice'))).toBe(true)
  })

  it('does not let another member control it', () => {
    expect(canControlTimer(task('alice'), member('bob'))).toBe(false)
  })

  it('does not let an admin control someone else’s timer', () => {
    expect(canControlTimer(task('alice'), admin('olivia'))).toBe(false)
  })

  it('gives any member control of an unassigned task', () => {
    expect(canControlTimer(task(null), member('alice'))).toBe(true)
    expect(canControlTimer(task(null), admin('olivia'))).toBe(true)
  })

  it('moves control to the new assignee the moment the task is reassigned', () => {
    const before = task('alice', 'working')
    const after = { ...before, assignedTo: 'bob' }
    expect(canControlTimer(before, member('alice'))).toBe(true)
    expect(canControlTimer(before, member('bob'))).toBe(false)
    expect(canControlTimer(after, member('alice'))).toBe(false)
    expect(canControlTimer(after, member('bob'))).toBe(true)
  })

  it('denies everything without a signed-in user', () => {
    const anonymous = { userId: undefined, isPersonal: true, isAdmin: false }
    expect(canControlTimer(task('alice'), anonymous)).toBe(false)
    expect(canControlTimer(task(null), anonymous)).toBe(false)
  })

  it('treats the sole member of a personal workspace as the assignee', () => {
    expect(canControlTimer(task(null), personal('me'))).toBe(true)
    expect(canControlTimer(task('me'), personal('me'))).toBe(true)
  })
})

describe('canEmergencyStop', () => {
  it('lets the Owner or an Admin stop another member’s running timer', () => {
    expect(canEmergencyStop(task('alice', 'working'), admin('olivia'))).toBe(
      true,
    )
  })

  it('is not needed on unassigned tasks because any member (admins included) can pause directly', () => {
    expect(canEmergencyStop(task(null, 'working'), admin('olivia'))).toBe(false)
  })

  it('does not apply when the timer is not running', () => {
    for (const status of [
      'queued',
      'paused',
      'completed',
      'skipped',
    ] as const) {
      expect(canEmergencyStop(task('alice', status), admin('olivia'))).toBe(
        false,
      )
    }
  })

  it('is not offered to ordinary members', () => {
    expect(canEmergencyStop(task('alice', 'working'), member('bob'))).toBe(
      false,
    )
  })

  it('is not offered to an admin who is the assignee — they just pause', () => {
    expect(canEmergencyStop(task('olivia', 'working'), admin('olivia'))).toBe(
      false,
    )
  })

  it('is never needed in a personal workspace', () => {
    expect(canEmergencyStop(task(null, 'working'), personal('me'))).toBe(false)
  })

  it('never doubles as permission to start someone else’s timer', () => {
    const running = task('alice', 'working')
    expect(canEmergencyStop(running, admin('olivia'))).toBe(true)
    expect(canControlTimer(running, admin('olivia'))).toBe(false)
  })
})

describe('timerLockReason', () => {
  it('has no reason when the actor controls the timer', () => {
    expect(timerLockReason(task('alice'), member('alice'))).toBeNull()
    expect(timerLockReason(task(null), personal('me'))).toBeNull()
    expect(timerLockReason(task(null), member('alice'))).toBeNull()
  })

  it('names the assignee rule when someone else holds the timer', () => {
    expect(timerLockReason(task('alice'), member('bob'))).toMatch(
      /only the assigned member/i,
    )
  })
})

describe('canReopenTask', () => {
  const shared = (
    status: WorkspaceTask['status'],
    own: WorkspaceTask['status'],
  ) => ({
    ...task('alice', status),
    collaborators: [
      { userId: 'alice', participationStatus: own, removedAt: null },
      { userId: 'bob', participationStatus: 'working', removedAt: null },
    ] as WorkspaceTask['collaborators'],
  })

  it('reopens a finished task for the people on it', () => {
    expect(canReopenTask(task('alice', 'completed'), member('alice'))).toBe(
      true,
    )
    expect(canReopenTask(task('alice', 'completed'), member('bob'))).toBe(false)
    expect(canReopenTask(task('alice', 'paused'), member('alice'))).toBe(false)
  })

  it('reopens a part that is done while the task goes on', () => {
    expect(canReopenTask(shared('working', 'completed'), member('alice'))).toBe(
      true,
    )
    expect(canReopenTask(shared('working', 'paused'), member('alice'))).toBe(
      false,
    )
    expect(canReopenTask(shared('working', 'completed'), member('bob'))).toBe(
      false,
    )
  })
})
