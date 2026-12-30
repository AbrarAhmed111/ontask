'use client'

import { useEffect, useState } from 'react'
import { workspaceToday } from '@/lib/dailyUpdates'

const CHECK_MS = 10_000

// The current day (YYYY-MM-DD) in a timezone. Changes at midnight there, and at
// once when a computer or phone that slept through it wakes up.
export function useToday(timeZone: string): string {
  const [now, setNow] = useState(() => Date.now())
  const day = workspaceToday(timeZone, new Date(now))
  useEffect(() => {
    const check = () => {
      if (workspaceToday(timeZone) !== day) setNow(Date.now())
    }
    check()
    const id = window.setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [timeZone, day])
  return day
}
