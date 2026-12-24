'use client'

import { useState } from 'react'
import { AlertTriangle, Loader2 } from 'lucide-react'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'

// `onConfirm` may be async: while it runs, both buttons are disabled and the
// confirm button shows a spinner, so a second click can't fire the action
// twice (removing a member, disconnecting an integration...). The caller
// closes the dialog when it is done, as before.
export function ConfirmModal({
  title,
  message,
  confirmLabel,
  onConfirm,
  onClose,
}: {
  title: string
  message: string
  confirmLabel: string
  onConfirm: () => void | Promise<unknown>
  onClose: () => void
}) {
  const [busy, setBusy] = useState(false)
  const confirm = async () => {
    if (busy) return
    setBusy(true)
    try {
      await onConfirm()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Modal
      eyebrow="Please confirm"
      title={title}
      onClose={busy ? () => {} : onClose}
    >
      <div className="flex items-start gap-3 rounded-xl border border-coral/20 bg-coral/5 p-3">
        <AlertTriangle size={18} className="mt-0.5 shrink-0 text-coral" />
        <p className="text-xs leading-5 text-muted">{message}</p>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onClose} disabled={busy}>
          Cancel
        </Button>
        <Button
          type="button"
          variant="danger"
          onClick={() => void confirm()}
          disabled={busy}
        >
          {busy && <Loader2 size={13} className="animate-spin" />}
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  )
}
