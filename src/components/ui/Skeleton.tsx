export function Skeleton({ className = '' }: { className?: string }) {
  return (
    <div
      aria-hidden
      className={`animate-pulse rounded-md bg-slate-200/70 ${className}`}
    />
  )
}

// Stand-in for a whole page while its data loads: a header row and two
// content cards in the same width as the real pages, so the layout doesn't
// jump when the content arrives. Announced once as busy, not per block.
export function PageSkeleton({ label = 'Loading' }: { label?: string }) {
  return (
    <div
      role="status"
      aria-busy="true"
      aria-live="polite"
      className="mx-auto w-[min(1120px,calc(100%-32px))] space-y-6 py-10"
    >
      <span className="sr-only">{label}…</span>
      <div className="flex items-center justify-between">
        <Skeleton className="h-9 w-40" />
        <Skeleton className="h-9 w-24 rounded-full" />
      </div>
      <Skeleton className="h-40 w-full rounded-2xl" />
      <div className="grid gap-4 md:grid-cols-2">
        <Skeleton className="h-56 w-full rounded-2xl" />
        <Skeleton className="h-56 w-full rounded-2xl" />
      </div>
    </div>
  )
}
