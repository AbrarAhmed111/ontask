import { clearWorkspaceCache } from '@/lib/cache/cacheStore'
import {
  getCachedWorkspaceList,
  saveWorkspaceList,
} from '@/lib/cache/workspaceListCache'
import { forgetPages } from '@/lib/offline/lastUser'

const FAILED = "Couldn't delete this workspace. Try again."

// Deletes a shared workspace for everybody, then what this device kept of it,
// so that it is not shown again from there.
export async function deleteWorkspace(
  workspaceId: string,
  userId: string,
): Promise<{ success: true } | { success: false; error: string }> {
  try {
    const response = await fetch('/api/workspace-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ workspaceId }),
    })
    if (!response.ok) {
      const body = await response.json().catch(() => null)
      return { success: false, error: body?.error ?? FAILED }
    }
  } catch {
    return { success: false, error: FAILED }
  }
  try {
    const list = (await getCachedWorkspaceList(userId))?.data
    if (list)
      await saveWorkspaceList(userId, {
        ...list,
        workspaces: list.workspaces.filter(w => w.id !== workspaceId),
      })
    await clearWorkspaceCache(userId, workspaceId)
    await forgetPages()
  } catch {
    // Only a copy: the next load corrects it.
  }
  return { success: true }
}
