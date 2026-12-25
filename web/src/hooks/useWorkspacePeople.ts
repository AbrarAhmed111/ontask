import { useEffect, useState } from 'react'
import { WorkspaceMemberRow, rowToMember } from '@/hooks/useWorkspace'
import { createClient } from '@/lib/supabase/client'
import type { WorkspaceMember } from '@/types/workspace'

const NOBODY: WorkspaceMember[] = []

// The members of a workspace other than the open one, for a dialog about one of
// its tasks. Read when the dialog opens; null until they are in.
export function useWorkspacePeople(
  workspaceId: string | null,
): WorkspaceMember[] | null {
  const [loaded, setLoaded] = useState<{
    workspaceId: string
    members: WorkspaceMember[]
  } | null>(null)

  useEffect(() => {
    if (!workspaceId) return
    let cancelled = false
    void createClient()
      .from('workspace_members')
      .select('*, profiles(full_name, email, avatar_url)')
      .eq('workspace_id', workspaceId)
      .order('joined_at', { ascending: true })
      .then(({ data, error }) => {
        if (cancelled || error || !data) return
        setLoaded({
          workspaceId,
          members: (data as WorkspaceMemberRow[]).map(rowToMember),
        })
      })
    return () => {
      cancelled = true
    }
  }, [workspaceId])

  if (!workspaceId) return NOBODY
  return loaded?.workspaceId === workspaceId ? loaded.members : null
}
