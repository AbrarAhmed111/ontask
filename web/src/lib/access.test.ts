import { describe, expect, it } from 'vitest'
import {
  ACCESS_LOST,
  PERMISSIONS,
  accessErrorMessage,
  assignRule,
  canDeleteTask,
  canEditTask,
  canManageMember,
  countExceptions,
  memberMay,
  whatIMay,
} from '@/lib/access'
import type { WorkspacePermission, WorkspaceRole } from '@/types/workspace'

const ALL = PERMISSIONS.map(p => p.key)
const FIRST: WorkspacePermission[] = [
  'manage_goals',
  'assign_others',
  'edit_others_tasks',
]

const settings = (allowed: WorkspacePermission[]) => ({
  memberPermissions: allowed.filter(p => p !== 'create_events'),
  eventsMembersCanCreate: allowed.includes('create_events'),
})
const may = (...allowed: WorkspacePermission[]) => {
  return (permission: WorkspacePermission) => allowed.includes(permission)
}

describe('memberMay', () => {
  it.each(['owner', 'admin'] as const)(
    'lets the %s do everything, whatever the team setting or a leftover exception says',
    role => {
      for (const permission of ALL)
        expect(
          memberMay(
            settings([]),
            { role, exceptions: { [permission]: false } },
            permission,
          ),
        ).toBe(true)
    },
  )

  it.each(ALL)('%s: a Member follows the team, unless excepted', permission => {
    const off = settings([])
    const on = settings([permission])
    const ask = (
      team: typeof on,
      exceptions?: Partial<Record<WorkspacePermission, boolean>>,
    ) => memberMay(team, { role: 'member', exceptions }, permission)
    expect(ask(on)).toBe(true)
    expect(ask(off)).toBe(false)
    expect(ask(on, { [permission]: false })).toBe(false)
    expect(ask(off, { [permission]: true })).toBe(true)
    // Another permission's exception, or another setting, is not this one's.
    const other = ALL.find(p => p !== permission) as WorkspacePermission
    expect(ask(off, { [other]: true })).toBe(false)
    expect(
      memberMay(
        settings(ALL.filter(p => p !== permission)),
        { role: 'member' },
        permission,
      ),
    ).toBe(false)
  })

  it('without the migration, allows what a Member could always do', () => {
    const before = { memberPermissions: null, eventsMembersCanCreate: false }
    expect(ALL.filter(p => memberMay(before, { role: 'member' }, p))).toEqual(
      FIRST,
    )
  })
})

describe('whatIMay', () => {
  const team = settings(['manage_goals'])

  it('counts as a Member until the server has confirmed the role', () => {
    const me = { role: 'admin' as const }
    expect(whatIMay(team, me, 'admin')('invite_members')).toBe(true)
    expect(whatIMay(team, me, null)('invite_members')).toBe(false)
    expect(whatIMay(team, me, null)('manage_goals')).toBe(true)
  })

  it('assumes the first settings while nothing is loaded', () => {
    const can = whatIMay(null, undefined, null)
    expect(ALL.filter(can)).toEqual(FIRST)
  })
})

describe('canManageMember', () => {
  const roles: WorkspaceRole[] = ['owner', 'admin', 'member']
  it.each([
    ['owner', ['admin', 'member']],
    ['admin', ['member']],
    ['member', []],
  ] as const)('%s manages %j', (role, managed) => {
    expect(
      roles.filter(target =>
        canManageMember({ userId: 'me', role }, { userId: 'x', role: target }),
      ),
    ).toEqual(managed)
  })

  it('never lets anybody manage themselves, or before the role is known', () => {
    const admin = { userId: 'me', role: 'admin' as const }
    expect(canManageMember(admin, { userId: 'me', role: 'member' })).toBe(false)
    expect(
      canManageMember(
        { ...admin, role: null },
        { userId: 'x', role: 'member' },
      ),
    ).toBe(false)
  })
})

describe('tasks', () => {
  const task = (
    createdBy: string,
    assignedTo: string | null,
    collaborators: { userId: string; removedAt: string | null }[] = [],
  ) =>
    ({ createdBy, assignedTo, collaborators }) as Parameters<
      typeof canEditTask
    >[0]
  const on = (userId: string, removedAt: string | null = null) => ({
    userId,
    removedAt,
  })

  it('without the permission, edits what they made, are on, or nobody is on', () => {
    const edits = (t: ReturnType<typeof task>) => canEditTask(t, 'me', may())
    expect(edits(task('me', 'sam'))).toBe(true)
    expect(edits(task('sam', 'me'))).toBe(true)
    expect(edits(task('sam', 'sam', [on('sam'), on('me')]))).toBe(true)
    expect(edits(task('sam', null))).toBe(true)
    expect(edits(task('sam', 'sam'))).toBe(false)
    // Somebody who was taken off it is no longer on it.
    expect(edits(task('sam', 'sam', [on('sam'), on('me', 'then')]))).toBe(false)
    expect(edits(task('sam', null, [on('ana')]))).toBe(false)
    expect(edits(task('sam', null, [on('ana', 'then')]))).toBe(true)
    expect(
      canEditTask(task('sam', 'sam'), 'me', may('edit_others_tasks')),
    ).toBe(true)
    expect(
      canEditTask(task('sam', 'sam'), 'me', may('delete_others_work')),
    ).toBe(false)
  })

  it('without the permission, deletes what they made or is theirs', () => {
    const deletes = (t: ReturnType<typeof task>) =>
      canDeleteTask(t, 'me', may('edit_others_tasks'))
    expect(deletes(task('me', 'sam'))).toBe(true)
    expect(deletes(task('sam', 'me'))).toBe(true)
    expect(deletes(task('sam', null))).toBe(false)
    expect(deletes(task('sam', 'sam', [on('me')]))).toBe(false)
    expect(
      canDeleteTask(task('sam', 'sam'), 'me', may('delete_others_work')),
    ).toBe(true)
  })

  it('without the permission, assigns nobody but themselves', () => {
    expect(['me', 'sam'].filter(assignRule('me', may()))).toEqual(['me'])
    expect(
      ['me', 'sam'].filter(assignRule('me', may('assign_others'))),
    ).toEqual(['me', 'sam'])
  })
})

it('counts a person’s exceptions', () => {
  expect(countExceptions({})).toBe(0)
  expect(
    countExceptions({
      exceptions: { manage_goals: false, invite_members: true },
    }),
  ).toBe(2)
})

describe('accessErrorMessage', () => {
  it.each([
    'not allowed',
    'not allowed to change this task',
    'not authorized',
    'only the Owner can make or change an Admin',
    'only the workspace owner or an admin can emergency-stop a timer',
    'new row violates row-level security policy for table "goals"',
  ])('says the right is gone for: %s', message => {
    expect(accessErrorMessage({ code: '42501', message }, 'Failed.')).toBe(
      ACCESS_LOST,
    )
  })

  it('keeps the caller’s message for anything else', () => {
    expect(accessErrorMessage(null, 'Failed.')).toBe('Failed.')
    expect(
      accessErrorMessage({ code: '22023', message: 'not allowed' }, 'Failed.'),
    ).toBe('Failed.')
    expect(
      accessErrorMessage(
        { code: '42501', message: 'permission denied for table x' },
        'Failed.',
      ),
    ).toBe('Failed.')
  })
})
