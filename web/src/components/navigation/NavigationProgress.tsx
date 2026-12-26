'use client'

import { Suspense, useEffect, useSyncExternalStore } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { WorkspaceSkeleton } from '@/components/workspaces/WorkspaceSkeleton'
import {
  leavesPlace,
  linkOpenedBy,
  navigatingTo,
  navigationEnded,
  navigationStarted,
  subscribeToNavigation,
} from '@/lib/navigation/pending'

// While a page is on its way: a line along the top, and the outline of the page
// when nothing on the screen stays. Pages that are ready open before either
// shows. Mounted once, in the root layout.
export function NavigationProgress() {
  const pathname = usePathname() ?? ''
  const target = useSyncExternalStore(
    subscribeToNavigation,
    navigatingTo,
    () => null,
  )

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const href = linkOpenedBy(event)
      if (href) navigationStarted(href)
    }
    // Before the link's own handler, which may stop the event.
    document.addEventListener('click', onClick, true)
    // Back from another site, as the page was left.
    window.addEventListener('pageshow', navigationEnded)
    return () => {
      document.removeEventListener('click', onClick, true)
      window.removeEventListener('pageshow', navigationEnded)
    }
  }, [])

  return (
    <>
      <Suspense fallback={null}>
        <Arrival />
      </Suspense>
      {/* Drawn here and not by a loading.tsx: around a whole workspace that
          holds back the first content of every full load by 300 ms. */}
      {target && leavesPlace(pathname, target) && (
        <div className="navigation-outline fixed inset-0 z-[90] overflow-hidden bg-paper">
          <WorkspaceSkeleton path={target} />
        </div>
      )}
      {target && (
        <div
          role="progressbar"
          aria-label="Opening page"
          className="navigation-progress pointer-events-none fixed inset-x-0 top-0 z-[100] pt-[env(safe-area-inset-top)] print:hidden"
        >
          <div className="h-[3px] bg-[var(--ws-accent,#375b4b)]" />
        </div>
      )}
    </>
  )
}

function Arrival() {
  const address = `${usePathname()}?${useSearchParams()}`
  useEffect(() => navigationEnded(), [address])
  return null
}
