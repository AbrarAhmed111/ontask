import { useEffect, useRef } from 'react'
import { PHONE_QUERY } from '@/hooks/useIsPhone'

type Watcher = { onclose: (() => void) | null; destroy: () => void }

// The Back button of an Android phone closes what is open instead of leaving
// the page. The browser gives it to the newest one. Not with entries in the
// history: taking one out again while a link opens would cancel the link.
//
// Only for touch: the browser counts Escape as Back too, which every dialog
// already answers itself.
export function useCloseOnBack(onClose: () => void) {
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  })
  useEffect(() => {
    const { CloseWatcher } = window as unknown as {
      CloseWatcher?: new () => Watcher
    }
    if (
      !CloseWatcher ||
      !window.matchMedia?.(`${PHONE_QUERY} and (pointer: coarse)`).matches
    )
      return
    let watcher: Watcher | null = null
    let timer: number | undefined
    const watch = () => {
      watcher = new CloseWatcher()
      watcher.onclose = () => {
        close.current()
        // Used up. What opened it may have decided to keep it.
        timer = window.setTimeout(watch)
      }
    }
    watch()
    return () => {
      window.clearTimeout(timer)
      watcher?.destroy()
    }
  }, [])
}
