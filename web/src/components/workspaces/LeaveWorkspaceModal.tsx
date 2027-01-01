import { ConfirmModal } from '@/components/ui/ConfirmModal'

// Asked on the Members page and in Settings.
export function LeaveWorkspaceModal({
  onConfirm,
  onClose,
}: {
  onConfirm: () => Promise<unknown>
  onClose: () => void
}) {
  return (
    <ConfirmModal
      title="Leave this workspace?"
      message="You'll lose access to its tasks and activity. Somebody there can invite you back later."
      confirmLabel="Leave workspace"
      onConfirm={onConfirm}
      onClose={onClose}
    />
  )
}
