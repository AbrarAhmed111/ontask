'use client'

import { useState } from 'react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { WorkspaceMembersSection } from '@/components/workspaces/WorkspaceMembersSection'
import { WorkspaceActivitySection } from '@/components/workspaces/WorkspaceActivitySection'
import { MemberAvailabilityModal } from '@/components/workspaces/MemberAvailabilityModal'
import { AccessModal } from '@/components/members/AccessModal'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useWorkspaceActivity } from '@/hooks/useWorkspaceActivity'
import { useLatestLiveComments } from '@/hooks/useLatestLiveComments'
import { canManageMember } from '@/lib/access'
import { WorkspaceMember } from '@/types/workspace'

type PendingAction =
  { type: 'remove'; member: WorkspaceMember } | { type: 'leave' }

export function WorkspaceMembersClient() {
  const openPage = useOpenPage()
  const {
    workspaceId,
    workspace,
    user,
    members,
    ready,
    role,
    isOwner,
    can,
    isPersonal,
    onlineUserIds,
    removeMember,
    invitations,
    invitationsReady,
    cancelInvitation,
    deleteInvitation,
    openInvite,
    updateMemberAvailability,
    updateJobTitle,
    setMemberAccess,
    workSessionsByUserId,
    activeTasksByUserId,
  } = useWorkspaceDetail()
  const {
    events: activityEvents,
    ready: activityReady,
    error: activityError,
  } = useWorkspaceActivity(workspaceId, user)
  const latestComments = useLatestLiveComments(
    workspaceId,
    !isPersonal && ready,
  )
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(null)
  const [editingAvailability, setEditingAvailability] =
    useState<WorkspaceMember | null>(null)
  // By id, so that the dialog follows the member as they are now.
  const [accessUserId, setAccessUserId] = useState<string | null>(null)
  const accessMember = members.find(
    member =>
      member.userId === accessUserId &&
      canManageMember({ userId: user.id, role }, member),
  )
  const hasTeamAccess = Boolean(workspace?.memberPermissions)
  const [memberActionError, setMemberActionError] = useState<string | null>(
    null,
  )

  const openMemberAction = (action: PendingAction) => {
    setMemberActionError(null)
    setPendingAction(action)
  }

  const confirmRemove = async () => {
    if (pendingAction?.type !== 'remove') return
    const result = await removeMember(pendingAction.member.userId)
    setPendingAction(null)
    if (result.success) {
      setMemberActionError(null)
      showSuccessToast(
        `${pendingAction.member.fullName || pendingAction.member.email || 'Member'} removed from the workspace.`,
      )
    } else {
      const message = result.error || 'Failed to remove member.'
      setMemberActionError(message)
      showErrorToast(message)
    }
  }

  const confirmLeave = async () => {
    const result = await removeMember(user.id)
    setPendingAction(null)
    if (result.success) {
      openPage('/workspaces')
      return
    }
    const message = result.error || 'Failed to leave workspace.'
    setMemberActionError(message)
    showErrorToast(message)
  }

  const handleCancelInvitation = async (id: string) => {
    const result = await cancelInvitation(id)
    if (result.success) {
      showSuccessToast('Invitation cancelled.')
    } else {
      showErrorToast(result.error || 'Failed to cancel invitation.')
    }
  }

  const handleDeleteInvitation = async (id: string) => {
    const result = await deleteInvitation(id)
    if (result.success) {
      showSuccessToast('Invitation record deleted.')
    } else {
      showErrorToast(result.error || 'Failed to delete invitation record.')
    }
  }

  const handleUpdateAvailability: typeof updateMemberAvailability = async (
    memberId,
    patch,
  ) => {
    const result = await updateMemberAvailability(memberId, patch)
    if (result.success) {
      showSuccessToast('Availability updated.')
    } else {
      showErrorToast(result.error || 'Failed to update availability.')
    }
    return result
  }

  const saveJobTitle = async (member: WorkspaceMember, title: string) => {
    const result = await updateJobTitle(member.id, title)
    if (!result.success) showErrorToast(result.error)
    return result
  }

  const saveAccess: typeof setMemberAccess = async (userId, access) => {
    const result = await setMemberAccess(userId, access)
    if (result.success) showSuccessToast('Access saved.')
    return result
  }

  // A personal workspace has no members page (the layout also redirects away
  // from it) — never render member/invitation controls for one.
  if (isPersonal) return null

  return (
    <>
      <div className="space-y-8">
        <WorkspaceMembersSection
          ready={ready}
          error={memberActionError}
          members={members}
          currentUserId={user.id}
          onlineUserIds={onlineUserIds}
          workSessionsByUserId={workSessionsByUserId}
          activeTasksByUserId={activeTasksByUserId}
          role={role}
          canInvite={can('invite_members')}
          onMessage={member =>
            openPage(
              `/workspaces/${workspace?.slug}/messages?with=${member.userId}`,
            )
          }
          onSaveJobTitle={hasTeamAccess ? saveJobTitle : undefined}
          onEditAccess={
            hasTeamAccess ? member => setAccessUserId(member.userId) : undefined
          }
          onRemoveMember={member =>
            openMemberAction({ type: 'remove', member })
          }
          onEditAvailability={setEditingAvailability}
          invitationsReady={invitationsReady}
          invitations={invitations}
          onInvite={openInvite}
          onCancelInvitation={handleCancelInvitation}
          onDeleteInvitation={handleDeleteInvitation}
          onLeave={() => openMemberAction({ type: 'leave' })}
          latestComments={latestComments}
        />

        <WorkspaceActivitySection
          ready={ready && activityReady}
          error={activityError}
          events={activityEvents}
          members={members}
        />
      </div>

      {accessMember && workspace && (
        <AccessModal
          key={accessMember.userId}
          member={accessMember}
          workspace={workspace}
          canChangeRole={isOwner}
          onSave={saveAccess}
          onClose={() => setAccessUserId(null)}
        />
      )}

      {editingAvailability && (
        <MemberAvailabilityModal
          member={editingAvailability}
          onSave={handleUpdateAvailability}
          onClose={() => setEditingAvailability(null)}
        />
      )}

      {pendingAction?.type === 'remove' && (
        <ConfirmModal
          title="Remove this member?"
          message={`${pendingAction.member.fullName || pendingAction.member.email || 'This member'} will lose access to this workspace immediately.`}
          confirmLabel="Remove member"
          onConfirm={confirmRemove}
          onClose={() => setPendingAction(null)}
        />
      )}
      {pendingAction?.type === 'leave' && (
        <ConfirmModal
          title="Leave this workspace?"
          message="You'll lose access to its tasks and activity. Somebody there can invite you back later."
          confirmLabel="Leave workspace"
          onConfirm={confirmLeave}
          onClose={() => setPendingAction(null)}
        />
      )}
    </>
  )
}
