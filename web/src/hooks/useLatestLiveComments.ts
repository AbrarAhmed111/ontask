'use client'

import { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'

export type LatestLiveComment = { text: string; createdAt: string }

const WINDOW_MS = 3 * 60 * 60 * 1000

// Each member's most recent AI commentary line (workspace_live_comments) from
// the last few hours, kept live -- shown under their status on the Members
// page ("Wow, Abrar just wrapped up ..."). Empty in a personal workspace, or
// before the table exists.
export function useLatestLiveComments(workspaceId: string, enabled: boolean) {
  const [bySubject, setBySubject] = useState<Map<string, LatestLiveComment>>(
    () => new Map(),
  )

  useEffect(() => {
    if (!enabled || !workspaceId) {
      setBySubject(new Map())
      return
    }
    let cancelled = false
    const supabase = createClient()
    const remember = (
      rows: {
        subject_id?: string | null
        text?: string | null
        status?: string
        created_at?: string
      }[],
    ) =>
      setBySubject(current => {
        const next = new Map(current)
        for (const row of rows) {
          if (row.status !== 'ready' || !row.text || !row.subject_id) continue
          const createdAt = row.created_at ?? new Date().toISOString()
          const existing = next.get(row.subject_id)
          if (!existing || existing.createdAt <= createdAt) {
            next.set(row.subject_id, { text: row.text, createdAt })
          }
        }
        return next
      })

    const fetchComments = () => {
      void supabase
        .from('workspace_live_comments')
        .select('subject_id, text, status, created_at')
        .eq('workspace_id', workspaceId)
        .eq('status', 'ready')
        .gte('created_at', new Date(Date.now() - WINDOW_MS).toISOString())
        .order('created_at', { ascending: true })
        .limit(200)
        .then(({ data, error }) => {
          if (!cancelled && !error) remember(data ?? [])
        })
    }

    fetchComments()
    const stopResync = onResync(() => fetchComments())

    const channel = supabase
      .channel(`latest-live-comments-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_live_comments',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        payload => {
          if (!cancelled) remember([payload.new as never])
        },
      )
      .subscribe(trackChannelStatus(`latest-live-comments-${workspaceId}`))
    return () => {
      cancelled = true
      stopResync()
      supabase.removeChannel(channel)
    }
  }, [workspaceId, enabled])

  return bySubject
}
