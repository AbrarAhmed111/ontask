'use client'

import { FormEvent, useState } from 'react'
import { Loader2 } from 'lucide-react'
import { IDEA_TYPES, IdeaTypeIcon } from '@/components/ideas/IdeaBadges'
import { IdeaCreditsPicker } from '@/components/ideas/IdeaCreditsPicker'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { SelectMenu } from '@/components/ui/SelectMenu'
import type { IdeaFormInput } from '@/hooks/useWorkspaceIdeas'
import type { Idea, IdeaType, WorkspaceMember } from '@/types/workspace'

const INPUT =
  'mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15'
const LABEL = 'block text-xs font-semibold text-muted'

const TYPE_OPTIONS = (Object.keys(IDEA_TYPES) as IdeaType[]).map(type => ({
  value: type,
  label: IDEA_TYPES[type].label,
  icon: <IdeaTypeIcon type={type} />,
}))

export function IdeaFormModal({
  initial,
  members,
  onSubmit,
  onClose,
}: {
  initial?: Idea
  members: WorkspaceMember[]
  onSubmit: (input: IdeaFormInput) => Promise<boolean>
  onClose: () => void
}) {
  const [title, setTitle] = useState(initial?.title ?? '')
  const [description, setDescription] = useState(initial?.description ?? '')
  const [type, setType] = useState<IdeaType>(initial?.type ?? 'idea')
  const [creditedUserIds, setCreditedUserIds] = useState<string[]>(
    initial?.creditedUserIds ?? [],
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !title.trim()) return
    setSaving(true)
    setError('')
    const saved = await onSubmit({
      title: title.trim(),
      description: description.trim() || undefined,
      type,
      creditedUserIds,
    })
    setSaving(false)
    if (saved) onClose()
    else setError("Couldn't save the idea. Try again.")
  }

  return (
    <Modal
      eyebrow={initial ? 'Idea' : 'New idea'}
      title={initial ? 'Edit idea' : 'Add an idea'}
      onClose={onClose}
    >
      <form onSubmit={event => void save(event)} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <label className={LABEL}>
          Title
          <input
            required
            autoFocus
            value={title}
            onChange={event => setTitle(event.target.value)}
            placeholder="e.g. Let clients book a call from a reply"
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Description{' '}
          <span className="font-normal text-muted/80">(optional)</span>
          <textarea
            rows={4}
            value={description}
            onChange={event => setDescription(event.target.value)}
            placeholder="Details, reasons or links"
            className={`${INPUT} resize-y`}
          />
        </label>
        <div>
          <p className={`mb-2 ${LABEL}`}>Type</p>
          <SelectMenu
            label="Type"
            value={type}
            options={TYPE_OPTIONS}
            onChange={setType}
          />
        </div>
        <IdeaCreditsPicker
          members={members}
          creditedUserIds={creditedUserIds}
          onChange={setCreditedUserIds}
        />
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving || !title.trim()}>
            {saving && <Loader2 size={14} className="animate-spin" />}
            {initial ? 'Save changes' : 'Add idea'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
