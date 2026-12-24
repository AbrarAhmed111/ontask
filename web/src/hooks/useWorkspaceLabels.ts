'use client'

import { useCallback, useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { SNAPSHOTS } from '@/lib/cache/workspaceSnapshots'
import { onResync } from '@/lib/realtime/onResync'
import {
  labelNameProblem,
  nextLabelColor,
  sortLabels,
} from '@/lib/tasks/labels'
import type { LabelColor, WorkspaceLabel } from '@/types/workspace'

type LabelRow = {
  id: string
  workspace_id: string
  name: string
  color: LabelColor
  created_by: string | null
  created_at: string
}

function rowToLabel(row: LabelRow): WorkspaceLabel {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    name: row.name,
    color: row.color,
    createdBy: row.created_by,
    createdAt: row.created_at,
  }
}

export type LabelResult =
  { ok: true; label: WorkspaceLabel } | { ok: false; error: string }

const NO_LABELS: WorkspaceLabel[] = []
// Postgres: two people created the same name at once.
const DUPLICATE = '23505'

// A workspace's labels, live. Any member may create one; only the owner may
// rename, recolour or delete one (the database enforces it).
export function useWorkspaceLabels(
  workspaceId: string,
  userId: string | undefined,
) {
  const snapshot = useWorkspaceSnapshot<WorkspaceLabel[]>({
    userId,
    workspaceId,
    descriptor: SNAPSHOTS.labels,
    initial: NO_LABELS,
  })
  const { data: labels, setData: setLabels, confirm } = snapshot
  const fetchKey = userId && workspaceId ? `${userId}|${workspaceId}` : null
  const { ready, error, succeeded, failed } = useFetchStatus(
    snapshot,
    fetchKey,
    {
      load: "Couldn't load labels.",
      refresh:
        "Couldn't refresh labels — you may be seeing an out-of-date list.",
    },
  )

  useEffect(() => {
    if (!fetchKey) return
    let cancelled = false
    const supabase = createClient()
    const fetchLabels = () => {
      void supabase
        .from('workspace_labels')
        .select('*')
        .eq('workspace_id', workspaceId)
        .then(({ data, error: fetchError }) => {
          if (cancelled) return
          if (fetchError) {
            failed()
            return
          }
          confirm(sortLabels(((data ?? []) as LabelRow[]).map(rowToLabel)))
          succeeded()
        })
    }
    fetchLabels()
    const stopResync = onResync(fetchLabels)
    const channel = supabase
      .channel(`workspace-labels-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_labels',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        fetchLabels,
      )
      // Not counted in the "Reconnecting…" health check: before the migration
      // is applied this subscription is refused, and that must not hold the
      // notice open. The page's other channels notice a dropped connection.
      .subscribe()
    return () => {
      cancelled = true
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [workspaceId, fetchKey, confirm, succeeded, failed])

  const createLabel = useCallback(
    async (rawName: string): Promise<LabelResult> => {
      const problem = labelNameProblem(rawName, labels)
      if (problem) return { ok: false, error: problem }
      if (!userId) return { ok: false, error: "Couldn't create the label." }
      const { data, error: insertError } = await createClient()
        .from('workspace_labels')
        .insert({
          workspace_id: workspaceId,
          name: rawName.trim(),
          color: nextLabelColor(labels),
          created_by: userId,
        })
        .select()
        .single()
      if (insertError || !data)
        return {
          ok: false,
          error:
            insertError?.code === DUPLICATE
              ? 'Someone just created that label.'
              : "Couldn't create the label.",
        }
      const label = rowToLabel(data as LabelRow)
      setLabels(current =>
        sortLabels([...current.filter(l => l.id !== label.id), label]),
      )
      return { ok: true, label }
    },
    [labels, setLabels, userId, workspaceId],
  )

  // Returns what went wrong, or null.
  const updateLabel = async (
    id: string,
    patch: { name?: string; color?: LabelColor },
  ): Promise<string | null> => {
    if (patch.name !== undefined) {
      const problem = labelNameProblem(patch.name, labels, id)
      if (problem) return problem
    }
    const { data, error: updateError } = await createClient()
      .from('workspace_labels')
      .update({
        ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
        ...(patch.color !== undefined ? { color: patch.color } : {}),
      })
      .eq('id', id)
      .select()
      .single()
    if (updateError || !data)
      return updateError?.code === DUPLICATE
        ? 'There is already a label with that name.'
        : "Couldn't save the label."
    const label = rowToLabel(data as LabelRow)
    setLabels(current =>
      sortLabels(current.map(l => (l.id === label.id ? label : l))),
    )
    return null
  }

  const deleteLabel = async (id: string): Promise<string | null> => {
    const { data, error: deleteError } = await createClient()
      .from('workspace_labels')
      .delete()
      .eq('id', id)
      .select('id')
    // A delete the policy refuses is not an error, just no rows.
    if (deleteError || !data?.length) return "Couldn't delete the label."
    setLabels(current => current.filter(l => l.id !== id))
    return null
  }

  return {
    labels,
    ready,
    error,
    // False until the server (or this device's copy) has answered once, and for
    // good while the labels migration is not applied.
    available: snapshot.origin !== 'empty',
    createLabel,
    updateLabel,
    deleteLabel,
  }
}
