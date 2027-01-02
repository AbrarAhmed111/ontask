'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import {
  Insight,
  ReportRange,
  WorkspaceReport,
  parseWorkspaceReport,
} from '@/lib/reports/report'
import { keep, recall } from '@/lib/cache/cacheStore'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'

// One report (get_workspace_activity_report) for a range. A range that is
// still running (it includes now) is re-read every minute, so the numbers keep
// up with timers that are going; any range is re-read when realtime may have
// missed something (see onResync). An answer for a range that is no longer the
// one on screen is dropped.
export function useWorkspaceReport(
  workspaceId: string,
  range: ReportRange,
  enabled: boolean,
) {
  const key = `${workspaceId}|${range.start}|${range.end}|${range.timeZone}`
  const [report, setReport] = useState<WorkspaceReport | null>(
    () => recall<WorkspaceReport>(`report|${key}`) ?? null,
  )
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const currentKey = useRef(key)
  currentKey.current = key

  const load = useCallback(
    async (quiet = false) => {
      if (!enabled || !workspaceId) return
      const requested = key
      if (!quiet) setLoading(true)
      const { data, error: rpcError } = await createClient().rpc(
        'get_workspace_activity_report',
        {
          p_workspace_id: workspaceId,
          p_start: range.start,
          p_end: range.end,
          p_timezone: range.timeZone,
        },
      )
      if (currentKey.current !== requested) return
      setLoading(false)
      if (rpcError) {
        setError("Couldn't load the report. Try again in a moment.")
        return
      }
      setError(null)
      const next = parseWorkspaceReport(data)
      keep(`report|${requested}`, next, workspaceId)
      setReport(next)
    },
    [enabled, workspaceId, key, range.start, range.end, range.timeZone],
  )

  useEffect(() => {
    const before = recall<WorkspaceReport>(`report|${key}`)
    setReport(before ?? null)
    void load(Boolean(before))
  }, [load, key])

  const running = new Date(range.end).getTime() > Date.now()
  useEffect(() => {
    if (!running || !enabled) return
    const id = window.setInterval(() => void load(true), 60_000)
    return () => window.clearInterval(id)
  }, [running, enabled, load])

  // Activity and time logged anywhere in the workspace re-reads the report once
  // per burst, so the numbers move as work happens. The minute timer above still
  // covers running timers, whose time is only written when they stop.
  useEffect(() => {
    if (!enabled || !workspaceId) return
    const supabase = createClient()
    const refresh = coalesce(() => void load(true), REALTIME_COALESCE_MS)
    const channel = supabase
      .channel(`workspace-report-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'task_events',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'work_sessions',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`workspace-report-${workspaceId}`))
    const stopResync = onResync(() => refresh.run())
    return () => {
      stopResync()
      refresh.cancel()
      void supabase.removeChannel(channel)
    }
  }, [enabled, workspaceId, load])

  return {
    report,
    loading: loading || (enabled && !report && !error),
    error,
    reload: load,
  }
}

// The AI one-liners for the same range (api/workspace-insights). Cached on the
// server, so opening the page is cheap; `refresh` asks for new ones.
export function useWorkspaceInsights(
  workspaceId: string,
  range: ReportRange,
  phrase: string,
  enabled: boolean,
) {
  const key = `${workspaceId}|${range.period}|${range.start}|${range.end}`
  const [insights, setInsights] = useState<Insight[] | null>(
    () => recall<Insight[]>(`insights|${key}`) ?? null,
  )
  const [source, setSource] = useState<'ai' | 'rules' | null>(null)
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const currentKey = useRef(key)
  currentKey.current = key

  const fetchInsights = useCallback(
    async (refresh: boolean) => {
      if (!enabled || !workspaceId) return
      const requested = key
      setLoading(true)
      setFailed(false)
      try {
        const response = await fetch('/api/workspace-insights', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            workspaceId,
            period: range.period,
            start: range.start,
            end: range.end,
            timezone: range.timeZone,
            phrase,
            refresh,
          }),
        })
        const data = await response.json().catch(() => null)
        if (currentKey.current !== requested) return
        if (!response.ok || !Array.isArray(data?.insights)) {
          setFailed(true)
          return
        }
        keep(`insights|${requested}`, data.insights, workspaceId)
        setInsights(data.insights as Insight[])
        setSource(data.source === 'ai' ? 'ai' : 'rules')
      } catch {
        if (currentKey.current === requested) setFailed(true)
      } finally {
        if (currentKey.current === requested) setLoading(false)
      }
    },
    [
      enabled,
      workspaceId,
      key,
      range.period,
      range.start,
      range.end,
      range.timeZone,
      phrase,
    ],
  )

  useEffect(() => {
    setInsights(recall<Insight[]>(`insights|${key}`) ?? null)
    void fetchInsights(false)
  }, [fetchInsights, key])

  return {
    insights,
    source,
    loading,
    failed,
    refresh: () => void fetchInsights(true),
  }
}
