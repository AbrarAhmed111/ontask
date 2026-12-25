'use client'

import { useState } from 'react'
import { ShieldCheck } from 'lucide-react'
import { PermissionList } from '@/components/members/PermissionList'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { PERMISSIONS, teamAllows } from '@/lib/access'
import { showErrorToast } from '@/lib/toast'
import type {
  PermissionExceptions,
  Workspace,
  WorkspacePermission,
} from '@/types/workspace'

// What every Member may do, unless something was changed for them on the
// Members page. Saved switch by switch.
export function TeamPermissionsCard({
  workspace,
  canManage,
  myExceptions = {},
  onSave,
}: {
  workspace: Workspace
  canManage: boolean
  // Where the person looking differs from the team, if they are a Member.
  myExceptions?: PermissionExceptions
  onSave: (
    permissions: WorkspacePermission[],
  ) => Promise<{ success: boolean; error?: string }>
}) {
  const [saving, setSaving] = useState(false)

  const change = async (permission: WorkspacePermission, allowed: boolean) => {
    setSaving(true)
    const result = await onSave(
      PERMISSIONS.map(({ key }) => key).filter(key =>
        key === permission ? allowed : teamAllows(workspace, key),
      ),
    )
    setSaving(false)
    if (!result.success)
      showErrorToast(result.error ?? "Couldn't save your changes.")
  }

  return (
    <SettingsCard icon={ShieldCheck} title="What Members can do">
      <div className="px-5 pb-4 pt-2">
        <PermissionList
          allowed={permission => teamAllows(workspace, permission)}
          onChange={
            canManage && !saving
              ? (permission, allowed) => void change(permission, allowed)
              : undefined
          }
          noteFor={permission => {
            const mine = myExceptions[permission]
            return mine === undefined ? null : `For you: ${mine ? 'on' : 'off'}`
          }}
        />
        <p className="mt-2 text-[10px] leading-4 text-muted">
          {canManage
            ? 'The Owner and Admins can always do all of this. To make an exception for one person, open Access on the Members page.'
            : 'The Owner or an Admin can change this. Creating tasks, working on your own, notes, blockers, ideas and daily updates are always allowed.'}
        </p>
      </div>
    </SettingsCard>
  )
}
