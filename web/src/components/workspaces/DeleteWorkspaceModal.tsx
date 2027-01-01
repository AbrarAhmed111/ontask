import { FormEvent, useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'

// There is no way back from this, so the name has to be typed. The caller
// closes it once the workspace is gone.
export function DeleteWorkspaceModal({
  name,
  onDelete,
  onClose,
}: {
  name: string
  onDelete: () => Promise<{ success: boolean; error?: string }>
  onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirmed = typed.trim() === name.trim()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!confirmed || busy) return
    setBusy(true)
    setError(null)
    const result = await onDelete()
    setBusy(false)
    if (!result.success)
      setError(result.error ?? "Couldn't delete this workspace.")
  }

  return (
    <Modal
      eyebrow="Please confirm"
      title="Delete this workspace?"
      onClose={busy ? () => {} : onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <div className="flex items-start gap-3 rounded-xl border border-coral/20 bg-coral/5 p-3">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-coral" />
          <p className="text-xs leading-5 text-muted">
            Its tasks, Goals, projects, files, messages and reports are deleted
            for everybody in it, clients included. This can&apos;t be undone.
          </p>
        </div>
        <label className="block text-xs font-semibold text-muted">
          Type <span className="text-ink">{name}</span> to confirm
          <input
            value={typed}
            onChange={event => setTyped(event.target.value)}
            autoComplete="off"
            disabled={busy}
            className="mt-2 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!confirmed || busy}>
            {busy && <Loader2 size={13} className="animate-spin" />}
            Delete workspace
          </Button>
        </div>
      </form>
    </Modal>
  )
}
