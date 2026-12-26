import { Skeleton } from '@/components/ui/Skeleton'

// What is loading, in the shape it will have, so that nothing jumps when it
// comes. Announced once, not block by block.

const ROWS = ['w-24', 'w-32', 'w-20', 'w-28', 'w-24', 'w-16']

export function ConversationRowsSkeleton() {
  return (
    <div role="status" aria-busy="true" className="space-y-0.5">
      <span className="sr-only">Loading your conversations…</span>
      {ROWS.map((width, index) => (
        <div
          key={index}
          className="flex items-center gap-3 px-2.5 py-2"
          style={{ opacity: 1 - index * 0.14 }}
        >
          <Skeleton className="h-9 w-9 shrink-0 !rounded-full" />
          <div className="min-w-0 flex-1 space-y-2">
            <Skeleton className={`h-2.5 ${width}`} />
            <Skeleton className="h-2 w-4/5" />
          </div>
        </div>
      ))}
    </div>
  )
}

const MESSAGES = [
  ['w-20', 'w-3/5', 'w-2/5'],
  ['w-24', 'w-1/2'],
  ['w-16', 'w-2/3', 'w-1/3'],
  ['w-20', 'w-2/5'],
]

export function MessagesSkeleton({ compact = false }: { compact?: boolean }) {
  return (
    <div role="status" aria-busy="true" className="space-y-5 px-4 py-3">
      <span className="sr-only">Loading the messages…</span>
      {MESSAGES.map(([name, ...lines], index) => {
        // One's own are on the right, without a face.
        const isMine = index % 2 === 1
        return (
          <div key={index} className="flex gap-3">
            {!isMine && (
              <Skeleton
                className={`shrink-0 !rounded-full ${compact ? 'h-7 w-7' : 'h-8 w-8'}`}
              />
            )}
            <div
              className={`flex min-w-0 flex-1 flex-col gap-2 pt-0.5 ${isMine ? 'items-end' : ''}`}
            >
              {!isMine && <Skeleton className={`h-2.5 ${name}`} />}
              {lines.map(line => (
                <Skeleton key={line} className={`h-3 ${line}`} />
              ))}
            </div>
          </div>
        )
      })}
    </div>
  )
}

// The whole right side of the Inbox, before it is known who it is with.
export function ConversationSkeleton() {
  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <div className="flex items-center gap-3 border-b border-line px-4 py-3">
        <Skeleton className="h-9 w-9 shrink-0 !rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-2 w-20" />
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col justify-end overflow-hidden">
        <MessagesSkeleton />
      </div>
      <div className="border-t border-line p-2.5">
        <Skeleton className="h-[4.5rem] w-full rounded-xl" />
      </div>
    </div>
  )
}
