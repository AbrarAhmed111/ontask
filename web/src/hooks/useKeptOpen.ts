import { useCallback, useEffect, useState } from 'react'

const PREFIX = 'ontask:open:'

// Whether a part of a page is open, as this person left it on this device.
// Starts as `initial` and takes the kept value once the page is in the browser,
// so the server and the first paint agree.
export function useKeptOpen(key: string, initial: boolean) {
  const [open, setOpen] = useState(initial)
  useEffect(() => {
    try {
      const kept = localStorage.getItem(PREFIX + key)
      if (kept !== null) setOpen(kept === '1')
    } catch {
      // Storage can be off: the page then opens as it came.
    }
  }, [key])
  const change = useCallback(
    (next: boolean) => {
      setOpen(next)
      try {
        localStorage.setItem(PREFIX + key, next ? '1' : '0')
      } catch {
        // Not kept, which only means it opens as usual next time.
      }
    },
    [key],
  )
  return [open, change] as const
}
