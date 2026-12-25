import { useEffect, useState } from 'react'
import { FoundRow, PaletteWorkspace, fitsTitle } from '@/lib/planning/palette'
import { createClient } from '@/lib/supabase/client'
import { WorkspaceRow, rowToWorkspace } from '@/lib/workspaces'

const TYPING_PAUSE_MS = 150
const RECENT_COUNT = 8
const FOUND_COUNT = 20

type Answer = { query: string; rows: FoundRow[]; failed: boolean }

// What Ctrl+K needs from the server while it is open: the workspaces the person
// belongs to, and what in them is called what they typed (with nothing typed,
// what changed last). Row-level security decides what can be found.
export function usePaletteSearch(userId: string, query: string) {
  const [workspaces, setWorkspaces] = useState<PaletteWorkspace[]>([])
  const [answer, setAnswer] = useState<Answer | null>(null)
  const asked = query.trim()

  useEffect(() => {
    let cancelled = false
    void createClient()
      .from('workspaces')
      // The inner join leaves out a workspace one is only invited to.
      .select('*, workspace_members!inner(user_id)')
      .eq('workspace_members.user_id', userId)
      .then(({ data }) => {
        if (!cancelled && data)
          setWorkspaces((data as WorkspaceRow[]).map(rowToWorkspace))
      })
    return () => {
      cancelled = true
    }
  }, [userId])

  useEffect(() => {
    let cancelled = false
    const timer = setTimeout(
      async () => {
        const { data, error } = await createClient().rpc(
          'search_my_workspaces',
          { p_query: asked, p_limit: asked ? FOUND_COUNT : RECENT_COUNT },
        )
        if (cancelled) return
        setAnswer({
          query: asked,
          rows: error ? [] : ((data ?? []) as FoundRow[]),
          failed: Boolean(error),
        })
      },
      asked ? TYPING_PAUSE_MS : 0,
    )
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [asked])

  return {
    workspaces,
    // Until the answer to this query is in, what fits it from the last one.
    rows: (answer?.rows ?? []).filter(row => fitsTitle(row.title, asked)),
    searching: answer?.query !== asked,
    failed: answer?.failed ?? false,
  }
}
