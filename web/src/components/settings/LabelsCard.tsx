'use client'

import { FormEvent, useState } from 'react'
import { Plus, Tag, Trash2 } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { useWorkspaceLabels } from '@/hooks/useWorkspaceLabels'
import {
  LABEL_COLORS,
  LABEL_COLOR_NAMES,
  LABEL_NAME_MAX,
  labelChipClass,
  labelDotClass,
} from '@/lib/tasks/labels'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import type { LabelColor, WorkspaceLabel } from '@/types/workspace'

const INPUT_CLASS =
  'min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none transition placeholder:text-muted/70 focus:border-sage focus:ring-4 focus:ring-sage/15'

// The workspace's task labels. Everyone can add one; renaming, recolouring and
// deleting change other people's tasks, so those take a permission.
export function LabelsCard({
  workspaceId,
  userId,
  isPersonal,
  canManage,
}: {
  workspaceId: string
  userId: string
  isPersonal: boolean
  canManage: boolean
}) {
  const {
    labels,
    ready,
    error,
    available,
    createLabel,
    updateLabel,
    deleteLabel,
  } = useWorkspaceLabels(workspaceId, userId)
  const [name, setName] = useState('')
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState<WorkspaceLabel | null>(null)

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !name.trim()) return
    setSaving(true)
    const result = await createLabel(name)
    setSaving(false)
    if (result.ok) setName('')
    else showErrorToast(result.error)
  }
  const handleDelete = async () => {
    if (!deleting) return
    const problem = await deleteLabel(deleting.id)
    setDeleting(null)
    if (problem) showErrorToast(problem)
    else showSuccessToast('Label deleted.')
  }

  return (
    // The colour menus open past the card's edge.
    <SettingsCard icon={Tag} title="Task labels" className="!overflow-visible">
      <div className="space-y-3 px-5 py-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        {ready && available && (
          <>
            {labels.length === 0 && (
              <p className="text-xs text-muted">
                No labels yet. Add one here, or while adding a task.
              </p>
            )}
            <ul className="space-y-2">
              {labels.map(label =>
                canManage ? (
                  <LabelRow
                    // A rename by someone else starts the row afresh.
                    key={`${label.id}:${label.name}`}
                    label={label}
                    onUpdate={patch => updateLabel(label.id, patch)}
                    onDelete={() => setDeleting(label)}
                  />
                ) : (
                  <li
                    key={label.id}
                    className={`mr-1.5 inline-block max-w-full truncate rounded-full px-2.5 py-1 text-detail font-bold ${labelChipClass(label.color)}`}
                  >
                    {label.name}
                  </li>
                ),
              )}
            </ul>
            <form onSubmit={handleCreate} className="flex gap-2">
              <input
                aria-label="New label"
                value={name}
                maxLength={LABEL_NAME_MAX}
                onChange={event => setName(event.target.value)}
                placeholder="New label"
                className={INPUT_CLASS}
              />
              <button
                type="submit"
                disabled={saving || !name.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line px-3 py-1.5 text-detail font-bold text-ink transition hover:border-sage disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus size={12} /> Add label
              </button>
            </form>
            {!isPersonal && (
              <p className="text-detail text-muted">
                {canManage
                  ? 'Anyone in the workspace can add labels. Changing or deleting one changes it on every task.'
                  : 'Anyone can add labels. Changing or deleting them is up to an Admin.'}
              </p>
            )}
          </>
        )}
      </div>
      {deleting && (
        <ConfirmModal
          title="Delete this label?"
          message={`“${deleting.name}” will be taken off every task that has it. The tasks themselves stay.`}
          confirmLabel="Delete label"
          onConfirm={handleDelete}
          onClose={() => setDeleting(null)}
        />
      )}
    </SettingsCard>
  )
}

function LabelRow({
  label,
  onUpdate,
  onDelete,
}: {
  label: WorkspaceLabel
  // Resolves to what went wrong, or null.
  onUpdate: (patch: {
    name?: string
    color?: LabelColor
  }) => Promise<string | null>
  onDelete: () => void
}) {
  const [name, setName] = useState(label.name)

  const rename = async () => {
    if (name.trim() === label.name) {
      setName(label.name)
      return
    }
    const problem = await onUpdate({ name })
    if (!problem) return
    showErrorToast(problem)
    setName(label.name)
  }
  const recolor = async (color: LabelColor) => {
    const problem = await onUpdate({ color })
    if (problem) showErrorToast(problem)
  }

  return (
    <li className="flex items-center gap-2">
      <input
        aria-label={`Name of ${label.name}`}
        value={name}
        maxLength={LABEL_NAME_MAX}
        onChange={event => setName(event.target.value)}
        onBlur={() => void rename()}
        onKeyDown={event => {
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
        className={INPUT_CLASS}
      />
      <SelectMenu<LabelColor>
        label={`Colour of ${label.name}`}
        size="sm"
        value={label.color}
        options={LABEL_COLORS.map(color => ({
          value: color,
          label: LABEL_COLOR_NAMES[color],
          icon: (
            <span
              aria-hidden
              className={`h-2.5 w-2.5 rounded-full ${labelDotClass(color)}`}
            />
          ),
        }))}
        onChange={color => void recolor(color)}
        className="w-28 shrink-0"
      />
      <button
        type="button"
        onClick={onDelete}
        aria-label={`Delete ${label.name}`}
        className="shrink-0 rounded-md p-1.5 text-muted transition hover:bg-coral/10 hover:text-coral"
      >
        <Trash2 size={13} />
      </button>
    </li>
  )
}
