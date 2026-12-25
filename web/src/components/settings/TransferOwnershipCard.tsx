'use client'

import { FormEvent, useState } from 'react'
import { KeyRound, Loader2 } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { ROLE_LABELS } from '@/lib/access'
import { showSuccessToast } from '@/lib/toast'
import type { Workspace, WorkspaceMember } from '@/types/workspace'

const nameOf = (member: WorkspaceMember) =>
  member.fullName || member.email || 'Member'

// For the Owner only. Typing the name is the confirmation: whoever has it next
// is the only one who can give it back.
export function TransferOwnershipCard({
  workspace,
  members,
  onTransfer,
}: {
  workspace: Workspace
  members: WorkspaceMember[]
  onTransfer: (userId: string) => Promise<{ success: boolean; error?: string }>
}) {
  const [userId, setUserId] = useState('')
  const [typed, setTyped] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const others = members.filter(member => member.role !== 'owner')
  const chosen = others.find(member => member.userId === userId)
  const confirmed = typed.trim() === workspace.name.trim()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!chosen || !confirmed || saving) return
    setSaving(true)
    setError(null)
    const result = await onTransfer(chosen.userId)
    setSaving(false)
    if (result.success)
      showSuccessToast(`${nameOf(chosen)} is now the Owner. You are an Admin.`)
    else setError(result.error ?? "Couldn't hand over this workspace.")
  }

  return (
    <SettingsCard
      icon={KeyRound}
      title="Hand over this workspace"
      className="!overflow-visible"
    >
      <div className="space-y-4 px-5 py-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <p className="text-xs leading-5 text-muted">
          They become the Owner and you become an Admin. Only the new Owner can
          undo this.
        </p>
        {others.length === 0 ? (
          <p className="text-xs font-semibold text-ink">
            There is nobody to hand it to yet. Invite somebody on the Members
            page first.
          </p>
        ) : (
          <form onSubmit={submit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="text-xs font-semibold text-muted">
                New Owner
                <SelectMenu
                  label="New Owner"
                  value={userId}
                  placeholder="Choose a person"
                  options={others.map(member => ({
                    value: member.userId,
                    label: nameOf(member),
                    description: member.jobTitle || ROLE_LABELS[member.role],
                  }))}
                  onChange={setUserId}
                  disabled={saving}
                  className="mt-2"
                />
              </div>
              <label className="block text-xs font-semibold text-muted">
                Type <span className="text-ink">{workspace.name}</span> to
                confirm
                <input
                  value={typed}
                  onChange={event => setTyped(event.target.value)}
                  autoComplete="off"
                  disabled={saving}
                  className="mt-2 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15"
                />
              </label>
            </div>
            <Button
              type="submit"
              variant="danger"
              disabled={!chosen || !confirmed || saving}
            >
              {saving && <Loader2 size={13} className="animate-spin" />}
              {chosen ? `Hand over to ${nameOf(chosen)}` : 'Hand over'}
            </Button>
          </form>
        )}
      </div>
    </SettingsCard>
  )
}
