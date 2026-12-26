'use client'

import { usePathname } from 'next/navigation'
import { PageSkeleton, Skeleton } from '@/components/ui/Skeleton'

// A page of /workspaces before anything is known about it: the bars of a
// workspace where they will be, or the hub's single column.
// `path`: when it is not the page that is open.
export function WorkspaceSkeleton({ path }: { path?: string }) {
  const pathname = usePathname() ?? ''
  const inWorkspace = (path ?? pathname).startsWith('/workspaces/')
  return (
    <main className="min-h-screen bg-page">
      <div className="border-b border-line bg-paper pt-[env(safe-area-inset-top)] max-sm:border-line/60">
        <div className="flex h-12 items-center justify-between px-4 sm:h-20 sm:px-6">
          <Skeleton className="h-6 w-36 sm:h-8 sm:w-56" />
          <Skeleton className="h-8 w-8 rounded-full" />
        </div>
      </div>
      <div className="flex">
        {inWorkspace && (
          <div className="hidden min-h-[calc(100vh-5rem)] w-[68px] shrink-0 border-r border-line/70 sm:block" />
        )}
        <div className="min-w-0 flex-1">
          <PageSkeleton />
        </div>
      </div>
    </main>
  )
}
