import type {
  Workspace,
  WorkspaceMember,
  WorkspacePermission,
  WorkspaceRole,
  WorkspaceTask,
} from '@/types/workspace'

// Who may do what in a workspace. The database decides
// (supabase/migrations/20261226130000_team_access.sql, workspace_permission_for
// and the guards beside it); this repeats its rules so that a button hides when
// the database would refuse. Keep the two in step: access.test.ts runs through
// every role and permission.
//
// The Owner and Admins may do everything in the list. For a Member the
// workspace has a setting per permission, and one person can have an exception.

export type Can = (permission: WorkspacePermission) => boolean

export const PERMISSIONS: {
  key: WorkspacePermission
  label: string
  // What it covers, or what is left without it.
  hint: string
}[] = [
  {
    key: 'invite_members',
    label: 'Invite people',
    hint: 'Send and cancel invitations for new Members, and for clients of a project.',
  },
  {
    key: 'manage_goals',
    label: 'Create and edit Projects and Goals',
    hint: 'Without it they can still open them and add tasks. A project’s lead can always change that project.',
  },
  {
    key: 'assign_others',
    label: 'Assign work to other people',
    hint: 'Without it they can still take a task, or take themselves off one.',
  },
  {
    key: 'edit_others_tasks',
    label: 'Edit other people’s tasks',
    hint: 'Without it they can still edit tasks they made, are on, or that nobody is on.',
  },
  {
    key: 'delete_others_work',
    label: 'Delete other people’s work',
    hint: 'Tasks, ideas, files and Goals. Their own they can always delete.',
  },
  {
    key: 'manage_library',
    label: 'Manage labels, templates and shared views',
    hint: 'Without it they can still add them, and change their own templates and views.',
  },
  {
    key: 'create_events',
    label: 'Create team events',
    hint: 'Without it they can still create events for themselves.',
  },
]

// What every workspace starts with: what a Member could always do.
const FIRST_SETTINGS: WorkspacePermission[] = [
  'manage_goals',
  'assign_others',
  'edit_others_tasks',
]

export const ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
}

export const isAdminRole = (role: WorkspaceRole | null | undefined) =>
  role === 'owner' || role === 'admin'

type TeamSettings = Pick<
  Workspace,
  'memberPermissions' | 'eventsMembersCanCreate'
>

// The team's setting: what a Member without an exception may do.
export function teamAllows(
  workspace: TeamSettings,
  permission: WorkspacePermission,
): boolean {
  if (permission === 'create_events') return workspace.eventsMembersCanCreate
  return (workspace.memberPermissions ?? FIRST_SETTINGS).includes(permission)
}

export function memberMay(
  workspace: TeamSettings,
  member: Pick<WorkspaceMember, 'role' | 'exceptions'>,
  permission: WorkspacePermission,
): boolean {
  if (isAdminRole(member.role)) return true
  return member.exceptions?.[permission] ?? teamAllows(workspace, permission)
}

// What the signed-in person may do here. `role` is null until the server has
// confirmed the member list; until then they count as a Member, so nothing only
// an Admin may do shows up and goes away again.
export function whatIMay(
  workspace: TeamSettings | null,
  me: Pick<WorkspaceMember, 'role' | 'exceptions'> | undefined,
  role: WorkspaceRole | null,
): Can {
  if (!workspace || !me)
    return permission => FIRST_SETTINGS.includes(permission)
  const known = role ? me : { ...me, role: 'member' as const }
  return permission => memberMay(workspace, known, permission)
}

export const countExceptions = (member: Pick<WorkspaceMember, 'exceptions'>) =>
  Object.keys(member.exceptions ?? {}).length

// Change somebody's access, remove them, or correct their job title: the Owner
// for everyone else, an Admin for Members. Never for yourself.
export function canManageMember(
  actor: { userId: string | undefined; role: WorkspaceRole | null },
  target: Pick<WorkspaceMember, 'userId' | 'role'>,
): boolean {
  if (target.userId === actor.userId || target.role === 'owner') return false
  return (
    actor.role === 'owner' ||
    (actor.role === 'admin' && target.role === 'member')
  )
}

type TaskPeople = Pick<
  WorkspaceTask,
  'createdBy' | 'assignedTo' | 'collaborators'
>

const peopleOn = (task: Omit<TaskPeople, 'createdBy'>): string[] => {
  const people = (task.collaborators ?? [])
    .filter(collaborator => collaborator.removedAt === null)
    .map(collaborator => collaborator.userId)
  if (task.assignedTo && !people.includes(task.assignedTo))
    people.push(task.assignedTo)
  return people
}

// A task you made, are on, or that nobody is on is yours to change.
export function canEditTask(
  task: TaskPeople,
  userId: string | undefined,
  can: Can,
): boolean {
  if (can('edit_others_tasks') || task.createdBy === userId) return true
  const people = peopleOn(task)
  return people.length === 0 || (!!userId && people.includes(userId))
}

export function canDeleteTask(
  task: TaskPeople,
  userId: string | undefined,
  can: Can,
): boolean {
  return (
    can('delete_others_work') ||
    task.createdBy === userId ||
    (!!userId && task.assignedTo === userId)
  )
}

// Whom this person may put on a task or take off it. Without the permission,
// only themselves.
export type MayAssign = (userId: string) => boolean

export const assignRule =
  (userId: string | undefined, can: Can): MayAssign =>
  person =>
    person === userId || can('assign_others')

// Why a change was refused, when it was refused because of what this person may
// do: a right can be taken away while a page is open. Everything else keeps the
// caller's own message.
export const ACCESS_LOST = 'You no longer have permission to do this.'

export function accessErrorMessage(
  error: { code?: string; message?: string } | null | undefined,
  fallback: string,
): string {
  const refused =
    error?.code === '42501' &&
    /^(not allowed|not authorized|only the (workspace )?owner|new row violates row-level)/i.test(
      error.message ?? '',
    )
  return refused ? ACCESS_LOST : fallback
}
