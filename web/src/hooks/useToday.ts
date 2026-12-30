'use client'

import { useEffect, useState } from 'react'
import { MIDNIGHT, todoDay } from '@/lib/dailyTodos'

const CHECK_MS = 10_000

// The current day (YYYY-MM-DD) in a timezone, for days that start at `start`
// ("HH:MM"). Changes at that time there, and at
// once when a computer or phone that slept through it wakes up.
export function useToday(timeZone: string, start = MIDNIGHT): string {
  const [now, setNow] = useState(() => Date.now())
  const day = todoDay(timeZone, start, new Date(now))
  useEffect(() => {
    const check = () => {
      if (todoDay(timeZone, start) !== day) setNow(Date.now())
    }
    check()
    const id = window.setInterval(check, CHECK_MS)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.clearInterval(id)
      document.removeEventListener('visibilitychange', check)
    }
  }, [timeZone, start, day])
  return day
}
