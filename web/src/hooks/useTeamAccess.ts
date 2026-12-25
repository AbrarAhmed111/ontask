import { createClient } from '@/lib/supabase/client'
import { accessErrorMessage } from '@/lib/access'
import type { WorkspaceDetail } from '@/lib/cache/workspaceSnapshots'
import type {
  PermissionExceptions,
  Workspace,
  WorkspacePermission,
} from '@/types/workspace'

type Saved = { success: true } | { success: false; error: string }

// Changing roles, permissions and who owns the workspace. All of it goes
// through database functions, which check the caller
// (supabase/migrations/20261226130000_team_access.sql). Everybody who has the
// workspace open hears of it through its member and workspace rows; the copy
// here is changed at once so the page does not wait for that.
export function useTeamAccess({
  workspace,
  setDetail,
}: {
  workspace: Workspace | null
  setDetail: (update: (current: WorkspaceDetail) => WorkspaceDetail) => void
}) {
  const call = async (
    name: string,
    args: Record<string, unknown>,
    apply: (current: WorkspaceDetail) => WorkspaceDetail,
  ): Promise<Saved> => {
    if (!workspace) return { success: false, error: 'Not loaded.' }
    const { error } = await createClient().rpc(name, {
      p_workspace_id: workspace.id,
      ...args,
    })
    if (error)
      return {
        success: false,
        error: accessErrorMessage(error, "Couldn't save your changes."),
      }
    setDetail(apply)
    return { success: true }
  }

  // `role` only when it changes: it is the Owner's to give.
  const setMemberAccess = (
    userId: string,
    access: { role?: 'admin' | 'member'; exceptions: PermissionExceptions },
  ) =>
    call(
      'set_workspace_member_access',
      {
        p_user_id: userId,
        p_role: access.role ?? null,
        p_exceptions: access.exceptions,
      },
      current => ({
        ...current,
        members: current.members.map(member => {
          if (member.userId !== userId) return member
          const role = access.role ?? member.role
          return {
            ...member,
            role,
            exceptions: role === 'admin' ? {} : access.exceptions,
          }
        }),
      }),
    )

  const setMemberPermissions = (permissions: WorkspacePermission[]) =>
    call(
      'set_workspace_member_permissions',
      { p_permissions: permissions },
      current => ({
        ...current,
        workspace: current.workspace && {
          ...current.workspace,
          memberPermissions: permissions.filter(p => p !== 'create_events'),
          eventsMembersCanCreate: permissions.includes('create_events'),
        },
      }),
    )

  const transferOwnership = (userId: string) =>
    call('transfer_workspace_ownership', { p_user_id: userId }, current => ({
      workspace: current.workspace && {
        ...current.workspace,
        ownerId: userId,
      },
      members: current.members.map(member =>
        member.userId === userId
          ? { ...member, role: 'owner', exceptions: {} }
          : member.role === 'owner'
            ? { ...member, role: 'admin' }
            : member,
      ),
    }))

  return { setMemberAccess, setMemberPermissions, transferOwnership }
}
