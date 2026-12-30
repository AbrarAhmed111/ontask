import { useCallback, useEffect } from 'react'
import { useFetchStatus } from '@/hooks/useFetchStatus'
import { useWorkspaceSnapshot } from '@/hooks/useWorkspaceSnapshot'
import { field, isShape } from '@/lib/cache/validate'
import type { SnapshotDescriptor } from '@/lib/cache/workspaceSnapshots'
import { MIDNIGHT } from '@/lib/dailyTodos'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

type DayStart = {
  time: string
  // False only while its migration has not been applied.
  available: boolean
}

const AT_MIDNIGHT: DayStart = { time: MIDNIGHT, available: false }
// Kept on the device, so the installed app opens on the right day.
const DAY_START: SnapshotDescriptor<DayStart> = {
  entity: 'daily-todo-day-start',
  validate: isShape<DayStart>({ time: field.string, available: field.boolean }),
}
const MESSAGES = { load: 'load', refresh: 'refresh' }
// What Postgres and PostgREST say about a table that is not there.
const MISSING = ['42P01', 'PGRST205']

// When the signed-in person's Daily Todo starts a new day ("HH:MM").
// `settled` once that is known, or can't be found out.
export function useDayStart(userId: string | undefined) {
  const snapshot = useWorkspaceSnapshot<DayStart>({
    userId,
    scope: 'mine',
    descriptor: DAY_START,
    initial: AT_MIDNIGHT,
  })
  const { data, setData, confirm } = snapshot
  const { ready, error, succeeded, failed } = useFetchStatus(
    snapshot,
    userId ?? null,
    MESSAGES,
  )

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    const supabase = createClient()
    let latest = 0
    const fetchStart = async () => {
      const request = ++latest
      const { data: row, error: fetchError } = await supabase
        .from('daily_todo_settings')
        .select('day_starts_at')
        .eq('user_id', userId)
        .maybeSingle()
      if (cancelled || request !== latest) return
      if (fetchError && !MISSING.includes(fetchError.code)) return failed()
      confirm({
        time: row?.day_starts_at?.slice(0, 5) ?? MIDNIGHT,
        available: !fetchError,
      })
      succeeded()
    }
    void fetchStart()
    const stopResync = onResync(() => void fetchStart())
    const channel = supabase
      .channel(`daily-todo-settings-${userId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'daily_todo_settings',
          filter: `user_id=eq.${userId}`,
        },
        () => void fetchStart(),
      )
      .subscribe()
    return () => {
      cancelled = true
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, confirm, succeeded, failed])

  const setTime = useCallback(
    (time: string) => setData(current => ({ ...current, time })),
    [setData],
  )
  return { ...data, settled: ready || error !== null, setTime }
}
