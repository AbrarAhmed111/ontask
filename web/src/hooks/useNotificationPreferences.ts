'use client'

import { useCallback, useEffect, useState } from 'react'
import { keep, recall } from '@/lib/cache/cacheStore'
import { createClient } from '@/lib/supabase/client'
import {
  NotificationPreferenceKey,
  NotificationPreferences,
  rowsToPreferences,
} from '@/lib/notificationPreferences'

// The signed-in user's notification preferences, read from and saved to the
// database (they follow the person across devices, unlike the completion
// sound). A change is shown at once and rolled back if saving fails.
export function useNotificationPreferences(userId: string | undefined) {
  const name = `notification-preferences|${userId}`
  const [preferences, setPreferences] = useState<NotificationPreferences>(
    () => recall<NotificationPreferences>(name) ?? {},
  )
  const [ready, setReady] = useState(() => Boolean(recall(name)))
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!userId) return
    let cancelled = false
    setReady(Boolean(recall(name)))
    const supabase = createClient()
    void supabase
      .from('user_notification_preferences')
      .select('preference_key, enabled')
      .eq('user_id', userId)
      .then(({ data, error: fetchError }) => {
        if (cancelled) return
        if (fetchError) setError("Couldn't load your notification settings.")
        else {
          const next = rowsToPreferences(data ?? [])
          keep(name, next)
          setPreferences(next)
        }
        setReady(true)
      })
    return () => {
      cancelled = true
    }
  }, [userId, name])

  const setPreference = useCallback(
    async (key: NotificationPreferenceKey, enabled: boolean) => {
      if (!userId) return false
      let previous: boolean | undefined
      setPreferences(current => {
        previous = current[key]
        return { ...current, [key]: enabled }
      })
      setError(null)
      const supabase = createClient()
      const { error: saveError } = await supabase
        .from('user_notification_preferences')
        .upsert(
          { user_id: userId, preference_key: key, enabled },
          { onConflict: 'user_id,preference_key' },
        )
      if (saveError) {
        setPreferences(current => ({ ...current, [key]: previous }))
        setError("Couldn't save that setting.")
        return false
      }
      keep(name, {
        ...recall<NotificationPreferences>(name),
        [key]: enabled,
      })
      return true
    },
    [userId, name],
  )

  return { preferences, ready, error, setPreference }
}
