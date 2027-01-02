import { useCallback } from 'react'
import { useRouter } from 'next/navigation'
import { navigationStarted } from '@/lib/navigation/pending'
import { openWithin } from '@/lib/navigation/withinWorkspace'

// router.push, for a button: shows at once that the page is on its way, as a
// link does.
export function useOpenPage() {
  const router = useRouter()
  return useCallback(
    (href: string) => {
      navigationStarted(href)
      if (!openWithin(href)) router.push(href)
    },
    [router],
  )
}
