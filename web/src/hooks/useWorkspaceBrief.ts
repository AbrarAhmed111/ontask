import { useCallback, useEffect, useRef, useState } from 'react'
import { Brief, BriefFacts, readBrief, readBriefFacts } from '@/lib/ai/brief'
import { keep, recall } from '@/lib/cache/cacheStore'
import { createClient } from '@/lib/supabase/client'

export type BriefView = {
  brief: Brief
  facts: BriefFacts
  source: 'ai' | 'rules'
  generatedAt: string
}

type Shown = { key: string; view: BriefView }

type Row = {
  brief: unknown
  facts: unknown
  source: 'ai' | 'rules'
  generated_at: string | null
}

// Somebody else's request is writing it: look again.
const LOOK_AGAIN_MS = 3000
const LOOKS = 15

function read(row: Row | null): BriefView | null {
  const brief = readBrief(row?.brief)
  const facts = readBriefFacts(row?.facts)
  return row?.generated_at && brief && facts
    ? { brief, facts, source: row.source, generatedAt: row.generated_at }
    : null
}

// The summary of a period (api/workspace-brief), days on the workspace's clock.
// What is stored is shown at once; the server then says whether that is recent
// enough or writes a new one.
export function useWorkspaceBrief(
  workspaceId: string,
  start: string,
  end: string,
  enabled: boolean,
) {
  const key = `${workspaceId}|${start}|${end}`
  const [loaded, setShown] = useState<Shown | null>(null)
  const shown =
    loaded?.key === key ? loaded : (recall<Shown>(`brief|${key}`) ?? null)
  useEffect(() => {
    if (loaded) keep(`brief|${loaded.key}`, loaded, workspaceId)
  }, [loaded, workspaceId])
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  // The newest request; an answer to an older one is dropped.
  const current = useRef(0)
  const stop = useCallback(() => {
    current.current++
  }, [])

  const write = useCallback(
    async (refresh: boolean) => {
      const mine = ++current.current
      const isCurrent = () => current.current === mine
      setBusy(true)
      setFailed(false)
      let view: BriefView | null = null
      try {
        for (let look = 0; look < LOOKS && isCurrent(); look++) {
          const response = await fetch('/api/workspace-brief', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ workspaceId, start, end, refresh }),
          })
          const answer = await response.json()
          if (!answer.pending) {
            view = response.ok ? read(answer as Row) : null
            break
          }
          await new Promise(resolve => setTimeout(resolve, LOOK_AGAIN_MS))
        }
      } catch {
        // Said below.
      }
      if (!isCurrent()) return
      setBusy(false)
      if (view) setShown({ key, view })
      else setFailed(true)
    },
    [workspaceId, start, end, key],
  )

  useEffect(() => {
    if (!enabled || !workspaceId) return
    let cancelled = false
    void createClient()
      .from('workspace_briefs')
      .select('facts, brief, source, generated_at')
      .match({ workspace_id: workspaceId, start_on: start, end_on: end })
      .maybeSingle()
      .then(({ data }) => {
        const view = read(data as Row | null)
        if (cancelled || !view) return
        // Unless the server was faster.
        setShown(now => (now?.key === key ? now : { key, view }))
      })
    void write(false)
    return () => {
      cancelled = true
      stop()
    }
  }, [enabled, workspaceId, start, end, key, write, stop])

  return {
    view: shown?.key === key ? shown.view : null,
    busy,
    failed,
    refresh: () => void write(true),
  }
}
