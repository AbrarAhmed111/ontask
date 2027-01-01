'use client'

import { FormEvent, useState } from 'react'
import { Loader2, Lock } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { PreferenceToggle } from '@/components/ui/PreferenceToggle'
import type { Outcome, ProjectValues } from '@/hooks/useProjects'
import type { Project } from '@/types/workspace'

const INPUT =
  'mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15'
const LABEL = 'block text-xs font-semibold text-muted'

// Makes a project, or changes what one is called, when it runs and who sees it.
export function ProjectFormModal({
  project,
  onSave,
  onClose,
}: {
  project?: Project
  onSave: (values: ProjectValues) => Promise<Outcome>
  onClose: () => void
}) {
  const [name, setName] = useState(project?.name ?? '')
  const [description, setDescription] = useState(project?.description ?? '')
  const [clientName, setClientName] = useState(project?.clientName ?? '')
  const [startOn, setStartOn] = useState(project?.startOn ?? '')
  const [dueOn, setDueOn] = useState(project?.dueOn ?? '')
  const [isPrivate, setIsPrivate] = useState(project?.isPrivate ?? false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (saving || !name.trim()) return
    if (startOn && dueOn && dueOn < startOn) {
      setError('The due date is before the start date.')
      return
    }
    setSaving(true)
    setError('')
    const result = await onSave({
      name: name.trim(),
      description: description.trim() || null,
      clientName: clientName.trim() || null,
      status: project?.status ?? 'active',
      startOn: startOn || null,
      dueOn: dueOn || null,
      isPrivate,
    })
    setSaving(false)
    if (result.success) onClose()
    else setError(result.error)
  }

  return (
    <Modal
      eyebrow={project ? 'Project' : 'New project'}
      title={project ? 'Edit project' : 'Create a project'}
      onClose={onClose}
    >
      <form onSubmit={event => void save(event)} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <label className={LABEL}>
          Project name
          <input
            required
            autoFocus
            maxLength={120}
            value={name}
            onChange={event => setName(event.target.value)}
            placeholder="e.g. Acme website relaunch"
            className={INPUT}
          />
        </label>
        <label className={LABEL}>
          Description
          <textarea
            value={description}
            maxLength={4000}
            onChange={event => setDescription(event.target.value)}
            placeholder="What it is about, and what counts as done (optional)"
            rows={3}
            className={`${INPUT} resize-none`}
          />
        </label>
        <label className={LABEL}>
          Client
          <input
            value={clientName}
            maxLength={80}
            onChange={event => setClientName(event.target.value)}
            placeholder="Who it is for (optional)"
            className={INPUT}
          />
        </label>
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={LABEL}>
            Starts
            <input
              type="date"
              value={startOn}
              onChange={event => setStartOn(event.target.value)}
              className={INPUT}
            />
          </label>
          <label className={LABEL}>
            Due
            <input
              type="date"
              value={dueOn}
              onChange={event => setDueOn(event.target.value)}
              className={INPUT}
            />
          </label>
        </div>
        <PreferenceToggle
          icon={Lock}
          title="Hide this project"
          description="Only its people, the Owner and Admins see the project page, its updates and files. Its Goals and tasks are not hidden: everybody in the workspace still sees them."
          checked={isPrivate}
          onChange={setIsPrivate}
        />
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={saving}>
            {saving && <Loader2 size={14} className="animate-spin" />}
            {project ? 'Save changes' : 'Create project'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
