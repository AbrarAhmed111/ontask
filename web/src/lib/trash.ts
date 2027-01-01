import { createClient } from '@/lib/supabase/client'
import { resyncNow } from '@/lib/realtime/onResync'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

// Brings back a deleted goal, project, task or idea, with everything in it.
export async function restoreFromTrash(itemId: string): Promise<boolean> {
  const { data, error } = await createClient().rpc('restore_from_trash', {
    p_item_id: itemId,
  })
  if (error) {
    showErrorToast(
      error.code === 'P0002'
        ? "This isn't in the trash any more."
        : "Couldn't bring it back. Try again from Settings.",
    )
    return false
  }
  const { title } = data as { title: string }
  showSuccessToast(`"${title}" is back.`)
  // Lists read again: what came back arrives in several tables at once.
  resyncNow()
  return true
}

export const showDeletedToast = (message: string, itemId: string) =>
  showSuccessToast(message, {
    id: `deleted-${itemId}`,
    action: { label: 'Undo', run: () => void restoreFromTrash(itemId) },
  })
