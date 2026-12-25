'use client'

import { FormEvent, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { PermissionList } from '@/components/members/PermissionList'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { memberMay, teamAllows } from '@/lib/access'
import type {
  PermissionExceptions,
  Workspace,
  WorkspaceMember,
  WorkspacePermission,
} from '@/types/workspace'

const ROLES = [
  { id: 'member', label: 'Member' },
  { id: 'admin', label: 'Admin' },
] as const

export type SaveAccess = (
  userId: string,
  access: { role?: 'admin' | 'member'; exceptions: PermissionExceptions },
) => Promise<{ success: boolean; error?: string }>

// One person's role, and where they differ from what Members may do. Nothing
// is saved until Save, so that they hear of it once.
export function AccessModal({
  member,
  workspace,
  canChangeRole,
  onSave,
  onClose,
}: {
  member: WorkspaceMember
  workspace: Workspace
  // The Owner's alone.
  canChangeRole: boolean
  onSave: SaveAccess
  onClose: () => void
}) {
  const [role, setRole] = useState<'admin' | 'member'>(
    member.role === 'admin' ? 'admin' : 'member',
  )
  const [exceptions, setExceptions] = useState<PermissionExceptions>(
    member.exceptions ?? {},
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const name = member.fullName || member.email || 'this member'
  const firstName = name.split(' ')[0]

  // Back to what the team has is no exception any more.
  const change = (permission: WorkspacePermission, allowed: boolean) =>
    setExceptions(({ [permission]: _previous, ...others }) =>
      allowed === teamAllows(workspace, permission)
        ? others
        : { ...others, [permission]: allowed },
    )

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    setSaving(true)
    setError(null)
    const result = await onSave(member.userId, {
      role: role === member.role ? undefined : role,
      exceptions: role === 'admin' ? {} : exceptions,
    })
    setSaving(false)
    if (result.success) onClose()
    else setError(result.error ?? "Couldn't save your changes.")
  }

  return (
    <Modal
      eyebrow="Members"
      title={`Access for ${name}`}
      onClose={saving ? () => {} : onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {canChangeRole && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs font-semibold text-ink">Role</span>
            <SegmentedControl
              label="Role"
              options={ROLES}
              value={role}
              onChange={setRole}
            />
          </div>
        )}
        {role === 'admin' ? (
          <p className="rounded-xl bg-paper/70 p-3 text-xs leading-5 text-muted">
            Admins can do everything here except make other Admins, remove them,
            or hand over the workspace.
            {Object.keys(exceptions).length > 0 &&
              ` What you changed for ${firstName} as a Member is cleared.`}
          </p>
        ) : (
          <section>
            <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-muted">
              What {firstName} can do
            </h3>
            <PermissionList
              allowed={permission =>
                memberMay(workspace, { role: 'member', exceptions }, permission)
              }
              onChange={change}
              noteFor={permission =>
                permission in exceptions ? `Changed for ${firstName}` : null
              }
            />
          </section>
        )}
        <div className="flex flex-wrap items-center justify-end gap-2">
          {role === 'member' && Object.keys(exceptions).length > 0 && (
            <button
              type="button"
              onClick={() => setExceptions({})}
              className="mr-auto text-xs font-semibold text-[var(--ws-accent,#375b4b)] underline-offset-2 hover:underline"
            >
              Reset to team settings
            </button>
          )}
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 size={13} className="animate-spin" />}
            Save
          </Button>
        </div>
      </form>
    </Modal>
  )
}
