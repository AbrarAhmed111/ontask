'use client'

import { useCallback, useEffect, useState } from 'react'
import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import { useOpenPage } from '@/hooks/useOpenPage'
import {
  WorkspaceSettingsSection,
  WorkspaceSettingsTab,
} from '@/components/workspaces/WorkspaceSettingsSection'
import { EditWorkspaceModal } from '@/components/workspaces/EditWorkspaceModal'
import { GoogleAccountCard } from '@/components/settings/GoogleAccountCard'
import { LabelsCard } from '@/components/settings/LabelsCard'
import { LeaveOrDeleteCard } from '@/components/settings/LeaveOrDeleteCard'
import { TeamPermissionsCard } from '@/components/settings/TeamPermissionsCard'
import { TransferOwnershipCard } from '@/components/settings/TransferOwnershipCard'
import { NotificationPreferencesCard } from '@/components/settings/NotificationPreferencesCard'
import { ChangeLogCard } from '@/components/settings/ChangeLogCard'
import { TrashCard } from '@/components/settings/TrashCard'
import { ThisDeviceCard } from '@/components/settings/ThisDeviceCard'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useTour } from '@/components/tour/TourProvider'
import { useGoogleStatus } from '@/hooks/useGoogle'
import { useSettings } from '@/hooks/useSettings'
import { deleteWorkspace } from '@/lib/deleteWorkspace'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import { TOURS, tourIdForWorkspace } from '@/lib/tour/definitions'
import { PERSONAL_WORKSPACE_PATH, workspacePath } from '@/lib/workspaces'

const SETTINGS_TABS: WorkspaceSettingsTab[] = [
  'workspace-settings',
  'team-settings',
  'reports-settings',
  'modules-settings',
  'events-settings',
  'integrations-settings',
  'notifications-settings',
  'preferences-settings',
  'guidance-settings',
]

function tabFromSearchParams(searchParams: {
  has: (key: string) => boolean
}): WorkspaceSettingsTab {
  return (
    SETTINGS_TABS.find(tab => searchParams.has(tab)) ?? 'workspace-settings'
  )
}

export function WorkspaceSettingsClient() {
  const router = useRouter()
  const openPage = useOpenPage()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const { requestReplay } = useTour()
  const {
    workspace,
    members,
    ready,
    role,
    isOwner,
    isAdmin,
    can,
    isPersonal,
    updateWorkspace,
    setMemberPermissions,
    transferOwnership,
    removeMember,
    user,
  } = useWorkspaceDetail()
  const { settings, ready: settingsReady, updateSettings } = useSettings()
  const [editing, setEditing] = useState(false)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [dailyReportsSaving, setDailyReportsSaving] = useState(false)
  const [aiSaving, setAiSaving] = useState(false)
  const [modulesSaving, setModulesSaving] = useState(false)
  const [eventsSaving, setEventsSaving] = useState(false)
  const google = useGoogleStatus()
  const activeTab = tabFromSearchParams(searchParams)

  const showTabInUrl = useCallback(
    (tab: WorkspaceSettingsTab) => {
      const next = new URLSearchParams(searchParams.toString())
      SETTINGS_TABS.forEach(key => next.delete(key))
      next.delete('google')
      const preserved = next.toString()
      const query = preserved ? `${preserved}&${tab}` : tab
      router.replace(query ? `${pathname}?${query}` : pathname, {
        scroll: false,
      })
    },
    [pathname, router, searchParams],
  )

  useEffect(() => {
    if (SETTINGS_TABS.some(tab => searchParams.has(tab))) return
    showTabInUrl('workspace-settings')
  }, [searchParams, showTabInUrl])

  // Back from Google.
  const connecting = searchParams.get('google')
  useEffect(() => {
    if (!connecting) return
    if (connecting === 'connected') showSuccessToast('Google connected.')
    if (connecting === 'failed')
      showErrorToast("Couldn't connect Google. Try again.")
    showTabInUrl('integrations-settings')
  }, [connecting, showTabInUrl])

  const handleTabChange = (tab: WorkspaceSettingsTab) => {
    showTabInUrl(tab)
  }

  const handleUpdateWorkspace: typeof updateWorkspace = async patch => {
    const result = await updateWorkspace(patch)
    if (result.success) {
      setSettingsError(null)
    } else {
      setSettingsError(result.error || 'Failed to save changes.')
    }
    return result
  }

  const handleDailyReportsChange = async (enabled: boolean) => {
    setDailyReportsSaving(true)
    const result = await handleUpdateWorkspace({ dailyReportsEnabled: enabled })
    setDailyReportsSaving(false)
    if (result.success) {
      showSuccessToast(
        enabled ? 'Daily Reports turned on.' : 'Daily Reports turned off.',
      )
    }
  }

  const handleAiChange = async (
    patch: Parameters<typeof updateWorkspace>[0],
  ) => {
    setAiSaving(true)
    const result = await handleUpdateWorkspace(patch)
    setAiSaving(false)
    if (!result.success) return
    const on = patch.aiEnabled ?? patch.weeklyReportEnabled
    showSuccessToast(
      `${patch.aiEnabled !== undefined ? 'AI features' : 'Weekly Report'} turned ${on ? 'on' : 'off'}.`,
    )
  }

  const handleDevelopmentChange = async (enabled: boolean) => {
    setModulesSaving(true)
    const result = await handleUpdateWorkspace({ developmentEnabled: enabled })
    setModulesSaving(false)
    if (result.success) {
      showSuccessToast(
        enabled ? 'Development turned on.' : 'Development turned off.',
      )
    }
  }

  const handleEventsChange = async (
    patch: Parameters<typeof updateWorkspace>[0],
  ) => {
    setEventsSaving(true)
    const result = await handleUpdateWorkspace(patch)
    setEventsSaving(false)
    if (result.success) showSuccessToast('Events settings saved.')
  }

  const handleLeave = async () => {
    const result = await removeMember(user.id)
    if (result.success) openPage('/workspaces')
    else showErrorToast(result.error || 'Failed to leave workspace.')
  }

  const handleDelete = async () => {
    if (!workspace) return { success: false, error: 'Not loaded.' }
    const result = await deleteWorkspace(workspace.id, user.id)
    if (result.success) {
      showSuccessToast(`${workspace.name} was deleted.`)
      openPage('/workspaces')
    }
    return result
  }

  // The tour points at the Overview, so replaying it means going there: the
  // request outlives this page and the Overview starts it once it has loaded.
  const tour = TOURS[tourIdForWorkspace(isPersonal ? 'personal' : 'shared')]
  const handleReplayTour = () => {
    if (!workspace) return
    requestReplay(tour.id)
    openPage(isPersonal ? PERSONAL_WORKSPACE_PATH : workspacePath(workspace))
  }

  // The Development tour runs on the Overview's Development section, which
  // shows sample data for it -- so it is offered even with the module off.
  const handleDevelopmentTour = () => {
    if (!workspace || isPersonal) return
    requestReplay('development')
    openPage(workspacePath(workspace))
  }

  return (
    <>
      <WorkspaceSettingsSection
        ready={ready}
        error={settingsError}
        workspace={workspace}
        isPersonal={isPersonal}
        canManage={isAdmin}
        preferences={{
          ready: settingsReady,
          soundEnabled: settings.soundEnabled,
          onSoundEnabledChange: soundEnabled =>
            updateSettings({ soundEnabled }),
        }}
        dailyReports={{
          saving: dailyReportsSaving,
          onChange: handleDailyReportsChange,
        }}
        ai={{
          saving: aiSaving,
          onChange: patch => void handleAiChange(patch),
        }}
        modules={{
          saving: modulesSaving,
          onDevelopmentChange: handleDevelopmentChange,
        }}
        events={{
          saving: eventsSaving,
          onChange: patch => void handleEventsChange(patch),
        }}
        google={
          google.status?.available && (
            <GoogleAccountCard
              connection={google.status.connection}
              returnTo={pathname}
              onDisconnect={google.disconnect}
            />
          )
        }
        notifications={
          <div className="space-y-5">
            <ThisDeviceCard userId={user.id} />
            <NotificationPreferencesCard
              userId={user.id}
              workspaceId={workspace?.id ?? ''}
              isPersonal={isPersonal}
            />
          </div>
        }
        labels={
          workspace && (
            <LabelsCard
              workspaceId={workspace.id}
              userId={user.id}
              isPersonal={isPersonal}
              canManage={can('manage_library')}
            />
          )
        }
        trash={workspace && <TrashCard workspaceId={workspace.id} />}
        leaveOrDelete={
          // Not before the server has said who this is here.
          workspace &&
          role &&
          !isPersonal && (
            <LeaveOrDeleteCard
              name={workspace.name}
              isOwner={isOwner}
              onLeave={handleLeave}
              onHandOver={() => showTabInUrl('team-settings')}
              onDelete={handleDelete}
            />
          )
        }
        teamAccess={
          workspace?.memberPermissions &&
          !isPersonal && (
            <div className="space-y-5">
              <TeamPermissionsCard
                workspace={workspace}
                canManage={isAdmin}
                myExceptions={
                  isAdmin
                    ? undefined
                    : members.find(member => member.userId === user.id)
                        ?.exceptions
                }
                onSave={setMemberPermissions}
              />
              {isAdmin && (
                <ChangeLogCard workspaceId={workspace.id} members={members} />
              )}
              {isOwner && (
                <TransferOwnershipCard
                  workspace={workspace}
                  members={members}
                  onTransfer={transferOwnership}
                />
              )}
            </div>
          )
        }
        guidance={{
          label: tour.label,
          onReplay: handleReplayTour,
          onDevelopmentTour: isPersonal ? undefined : handleDevelopmentTour,
        }}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        onEdit={() => {
          setSettingsError(null)
          setEditing(true)
        }}
      />

      {editing && isAdmin && workspace && (
        <EditWorkspaceModal
          workspace={workspace}
          isPersonal={isPersonal}
          onSave={handleUpdateWorkspace}
          onClose={() => setEditing(false)}
        />
      )}
    </>
  )
}
