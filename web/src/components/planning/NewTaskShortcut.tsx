'use client'

import { useEffect, useRef } from 'react'
import { useOpenPage } from '@/hooks/useOpenPage'
import { isPageShortcut } from '@/lib/pageShortcut'

// "C" on any page of a workspace opens the form for a new task. Mount it once.
export function NewTaskShortcut({ base }: { base: string }) {
  const openPage = useOpenPage()
  const open = useRef(openPage)
  useEffect(() => {
    open.current = openPage
  })
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() !== 'c' || event.shiftKey) return
      if (!isPageShortcut(event)) return
      event.preventDefault()
      open.current(`${base}/tasks?new`)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [base])
  return null
}
