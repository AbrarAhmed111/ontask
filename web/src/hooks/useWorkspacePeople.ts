import { useEffect, useState } from 'react'
import { fetchWorkspaceMembers } from '@/hooks/useWorkspace'
import { createClient } from '@/lib/supabase/client'
import { WorkspaceRow, rowToWorkspace } from '@/lib/workspaces'
import type { Workspace, WorkspaceMember } from '@/types/workspace'

export type WorkspacePeople = {
  workspace: Workspace
  members: WorkspaceMember[]
}

// The members of a workspace other than the open one, and its settings, for a
// dialog about one of its tasks. Read when the dialog opens; null until then.
export function useWorkspacePeople(
  workspaceId: string | null,
): WorkspacePeople | null {
  const [loaded, setLoaded] = useState<WorkspacePeople | null>(null)

  useEffect(() => {
    if (!workspaceId) return
    let cancelled = false
    void Promise.all([
      createClient()
        .from('workspaces')
        .select('*')
        .eq('id', workspaceId)
        .single(),
      fetchWorkspaceMembers(workspaceId),
    ]).then(([{ data }, members]) => {
      if (cancelled || !data || !members) return
      setLoaded({ workspace: rowToWorkspace(data as WorkspaceRow), members })
    })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  return loaded?.workspace.id === workspaceId ? loaded : null
}
