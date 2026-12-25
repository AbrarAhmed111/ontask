'use client'

import { FormEvent, useState } from 'react'
import { LayoutTemplate } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { showSuccessToast } from '@/lib/toast'

// Saves a task, or a Goal with its tasks, as it is now, as a template for the
// whole workspace. Renders nothing where templates can't be kept.
export function SaveTemplateButton({
  name,
  source,
}: {
  // What the task or Goal is called: the template's name unless changed.
  name: string
  source: { taskId: string } | { goalId: string }
}) {
  const templates = useTaskPlanning()?.templates
  const [open, setOpen] = useState(false)
  if (!templates?.available) return null
  return (
    <>
      <button
        type="button"
        aria-label={`Save ${name} as a template`}
        title="Save as a template"
        onClick={() => setOpen(true)}
        className="shrink-0 rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
      >
        <LayoutTemplate size={15} />
      </button>
      {open && (
        <SaveTemplateDialog
          initialName={name}
          ofGoal={'goalId' in source}
          onSave={value => templates.saveTemplate(value, source)}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  )
}

function SaveTemplateDialog({
  initialName,
  ofGoal,
  onSave,
  onClose,
}: {
  initialName: string
  ofGoal: boolean
  // Null when it was saved, or why it was not.
  onSave: (name: string) => Promise<string | null>
  onClose: () => void
}) {
  const [name, setName] = useState(initialName.slice(0, 120))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !name.trim()) return
    setBusy(true)
    const problem = await onSave(name)
    setBusy(false)
    setError(problem)
    if (problem) return
    showSuccessToast('Template saved.')
    onClose()
  }
  return (
    <Modal
      eyebrow={ofGoal ? 'Goal template' : 'Task template'}
      title="Save as a template"
      onClose={onClose}
    >
      <form onSubmit={save} className="space-y-4">
        <label className="block text-xs font-semibold text-muted">
          Template name
          <input
            required
            autoFocus
            value={name}
            maxLength={120}
            onChange={event => setName(event.target.value)}
            className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <p className="text-xs leading-5 text-muted">
          {ofGoal ? 'Keeps the Goal with all its tasks: the' : 'Keeps the'}{' '}
          description, planned time, priority, labels and reminders. Due dates
          become a number of days after you use it. People, time worked and
          progress are left out.
        </p>
        {error && (
          <p role="alert" className="text-xs font-semibold text-coral">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-line pt-4">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy}>
            Save template
          </Button>
        </div>
      </form>
    </Modal>
  )
}
