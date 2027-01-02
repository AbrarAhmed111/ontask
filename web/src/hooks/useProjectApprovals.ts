import { useEffect, useRef, useState } from 'react'
import type { Outcome } from '@/hooks/useProjects'
import { accessErrorMessage } from '@/lib/access'
import { keep, recall } from '@/lib/cache/cacheStore'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

export type Approval = {
  id: string
  title: string
  details: string | null
  status: 'pending' | 'approved' | 'changes_requested' | 'withdrawn'
  requestedBy: string | null
  requestedByName: string
  requestedAt: string
  answeredByName: string | null
  answerNote: string | null
  answeredAt: string | null
}

type Row = {
  id: string
  title: string
  details: string | null
  status: Approval['status']
  requested_by: string | null
  requested_by_name: string
  requested_at: string
  answered_by_name: string | null
  answer_note: string | null
  answered_at: string | null
}

const SHOWN = 100

const rowToApproval = (row: Row): Approval => ({
  id: row.id,
  title: row.title,
  details: row.details,
  status: row.status,
  requestedBy: row.requested_by,
  requestedByName: row.requested_by_name,
  requestedAt: row.requested_at,
  answeredByName: row.answered_by_name,
  answerNote: row.answer_note,
  answeredAt: row.answered_at,
})

// What the clients of a project were asked to agree to, newest first. For the
// team's page and the client's; the database decides who may do what.
export function useProjectApprovals(projectId: string, userId: string) {
  const name = `project-approvals|${userId}|${projectId}`
  const [approvals, setApprovals] = useState<Approval[] | null>(
    () => recall<Approval[]>(name) ?? null,
  )
  useEffect(() => {
    if (approvals) keep(name, approvals)
  }, [name, approvals])
  const [failed, setFailed] = useState(false)
  const reload = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    let cancelled = false
    let latest = 0
    const supabase = createClient()
    const load = async () => {
      const request = ++latest
      const { data, error } = await supabase
        .from('project_approvals')
        .select('*')
        .eq('project_id', projectId)
        .order('requested_at', { ascending: false })
        .limit(SHOWN)
      if (cancelled || request !== latest) return
      setFailed(Boolean(error))
      if (!error) setApprovals(((data ?? []) as Row[]).map(rowToApproval))
    }
    reload.current = load
    void load()
    const refresh = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const stopResync = onResync(() => refresh.run())
    const channel = supabase
      .channel(`project-approvals-${projectId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'project_approvals',
          filter: `project_id=eq.${projectId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`project-approvals-${projectId}`))
    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [projectId, userId])

  const run = async (
    name: string,
    args: Record<string, unknown>,
    fallback: string,
  ): Promise<Outcome> => {
    const { error } = await createClient().rpc(name, args)
    // Also after a refusal: somebody else may have answered first.
    await reload.current()
    if (!error) return { success: true }
    // These say themselves what is wrong.
    const isPlain = error.code === '22023' || error.code === '55000'
    return {
      success: false,
      error: isPlain ? error.message : accessErrorMessage(error, fallback),
    }
  }

  return {
    approvals,
    failed,
    request: (title: string, details: string) =>
      run(
        'request_approval',
        {
          p_id: crypto.randomUUID(),
          p_project_id: projectId,
          p_title: title,
          p_details: details || null,
        },
        "Couldn't ask for the approval.",
      ),
    answer: (id: string, approve: boolean, note: string) =>
      run(
        'answer_approval',
        { p_id: id, p_approve: approve, p_note: note || null },
        "Couldn't send your answer.",
      ),
    withdraw: (id: string) =>
      run('withdraw_approval', { p_id: id }, "Couldn't take it back."),
  }
}
