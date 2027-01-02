'use client'

import { createContext, useContext } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import type { useWorkspace } from '@/hooks/useWorkspace'
import type { useWorkspaceInvitations } from '@/hooks/useWorkspaceInvitations'
import type { useWorkspaceSlack } from '@/hooks/useWorkspaceSlack'
import type { Can } from '@/lib/access'
import type { SlackChannel } from '@/lib/integrations/slack/slackClient'
import type {
  SlackStatusData,
  WorkSession,
  Workspace,
  WorkspaceMember,
  WorkspaceTask,
  WorkspaceRole,
} from '@/types/workspace'

// Shared, layout-level workspace state (workspace/members/role/invitations/
// presence/slack) that every nested page (overview, members, settings) needs —
// fetched once in the layout so switching between them doesn't re-fetch it.
export type WorkspaceDetailContextValue = {
  workspaceId: string
  user: AuthUser
  workspace: Workspace | null
  members: WorkspaceMember[]
  role: WorkspaceRole | null
  isOwner: boolean
  // The Owner or an Admin: settings, integrations, other people's access.
  isAdmin: boolean
  // What this person may do here (lib/access.ts). Ask this, not the role, for
  // anything in the permissions list.
  can: Can
  // True for the user's Personal Workspace: private, owner-only, no members
  // or invitations, no assigning tasks to anyone else. Components that only
  // make sense with collaborators check this instead of guessing from the
  // member count (a shared workspace can also have just one member).
  isPersonal: boolean
  ready: boolean
  error: string | null
  updateWorkspace: ReturnType<typeof useWorkspace>['updateWorkspace']
  removeMember: ReturnType<typeof useWorkspace>['removeMember']
  updateMemberAvailability: ReturnType<
    typeof useWorkspace
  >['updateMemberAvailability']
  updateJobTitle: ReturnType<typeof useWorkspace>['updateJobTitle']
  updateMyName: ReturnType<typeof useWorkspace>['updateMyName']
  updateMyPhoto: ReturnType<typeof useWorkspace>['updateMyPhoto']
  setMemberAccess: ReturnType<typeof useWorkspace>['setMemberAccess']
  setMemberPermissions: ReturnType<typeof useWorkspace>['setMemberPermissions']
  transferOwnership: ReturnType<typeof useWorkspace>['transferOwnership']
  onlineUserIds: Set<string>
  workSessionsByUserId: Map<string, WorkSession>
  activeTasksByUserId: Map<string, WorkspaceTask>
  startWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  takeBreak: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  resumeWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  endWork: () => Promise<
    { success: true; session: WorkSession } | { success: false; error: string }
  >
  invitations: ReturnType<typeof useWorkspaceInvitations>['invitations']
  // Those to one project only; its page lists them.
  clientInvitations: ReturnType<
    typeof useWorkspaceInvitations
  >['clientInvitations']
  invitationsReady: boolean
  inviteByEmail: ReturnType<typeof useWorkspaceInvitations>['inviteByEmail']
  cancelInvitation: ReturnType<
    typeof useWorkspaceInvitations
  >['cancelInvitation']
  deleteInvitation: ReturnType<
    typeof useWorkspaceInvitations
  >['deleteInvitation']
  openInvite: () => void
  onLogout: () => void

  // Workspace-scoped Slack Integration
  slackStatus: SlackStatusData | null
  slackLoading: boolean
  slackError: string | null
  slackChannels: SlackChannel[]
  slackChannelsLoading: boolean
  refetchSlackStatus: ReturnType<typeof useWorkspaceSlack>['refetchSlackStatus']
  refetchSlackChannels: ReturnType<typeof useWorkspaceSlack>['refetchChannels']
  updateSlackStatus: ReturnType<typeof useWorkspaceSlack>['updateSlackStatus']
  saveSlackSettings: ReturnType<typeof useWorkspaceSlack>['saveSlackSettings']
  disconnectSlack: ReturnType<typeof useWorkspaceSlack>['disconnectSlack']
}

export const WorkspaceDetailContext =
  createContext<WorkspaceDetailContextValue | null>(null)

// For components that render both inside a workspace layout and, in principle,
// outside one — returns null instead of throwing.
export function useOptionalWorkspaceDetail() {
  return useContext(WorkspaceDetailContext)
}

const ANYTHING: Can = () => true

// `can` for a component that may also render outside a workspace layout, where
// nothing is known to hide.
export function useCan(): Can {
  return useContext(WorkspaceDetailContext)?.can ?? ANYTHING
}

export function useWorkspaceDetail() {
  const ctx = useContext(WorkspaceDetailContext)
  if (!ctx) {
    throw new Error(
      'useWorkspaceDetail must be used within the workspace detail layout',
    )
  }
  return ctx
}
