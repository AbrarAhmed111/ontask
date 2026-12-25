'use client'

import { useCallback, useEffect, useState } from 'react'
import type { AuthUser } from '@/hooks/useAuth'
import type { Outcome } from '@/hooks/useProjects'
import {
  ClientProject,
  ClientProjectPayload,
  ClientProjectSummary,
  ClientProjectSummaryRow,
  readClientProject,
  rowToClientProjectSummary,
} from '@/lib/projects/clientProject'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

// The projects shared with somebody as a client, for the hub.
export function useClientProjects(user: AuthUser | null) {
  const userId = user?.id
  const [projects, setProjects] = useState<ClientProjectSummary[]>([])
  const load = useCallback(async () => {
    if (!userId) return
    const { data, error } = await createClient().rpc('list_my_client_projects')
    // A database without projects yet has none to show.
    if (!error)
      setProjects(
        ((data ?? []) as ClientProjectSummaryRow[]).map(
          rowToClientProjectSummary,
        ),
      )
  }, [userId])
  useEffect(() => {
    void load()
    return onResync(() => void load())
  }, [load])
  return { projects, reload: load }
}

const REFRESH_MS = 60_000

// One of them. Its tasks and Goals are out of a client's sight, so nothing says
// when they change: it is read again every minute the page is looked at.
export function useClientProject(projectId: string, user: AuthUser | null) {
  const userId = user?.id
  // undefined: not answered yet. null: not theirs.
  const [project, setProject] = useState<ClientProject | null | undefined>()
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const load = async () => {
      const { data, error } = await createClient().rpc('get_client_project', {
        p_project_id: projectId,
      })
      if (cancelled) return
      setFailed(Boolean(error))
      if (!error)
        setProject(
          data ? readClientProject(data as ClientProjectPayload) : null,
        )
    }
    void load()
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, REFRESH_MS)
    const stopResync = onResync(() => void load())
    return () => {
      cancelled = true
      window.clearInterval(timer)
      stopResync()
    }
  }, [userId, projectId])

  const leave = async (): Promise<Outcome> => {
    const { data, error } = await createClient()
      .from('project_clients')
      .delete()
      .eq('project_id', projectId)
      .eq('user_id', userId)
      .select('user_id')
    return error || !data?.length
      ? { success: false, error: "Couldn't leave the project." }
      : { success: true }
  }

  return { project, failed, leave }
}
