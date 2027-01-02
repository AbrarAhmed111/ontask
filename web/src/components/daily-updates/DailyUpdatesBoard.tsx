import { ReactNode } from 'react'
import { ChevronLeft, ChevronRight, ClipboardList } from 'lucide-react'
import { DailyUpdateCard } from '@/components/daily-updates/DailyUpdateCard'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { PageHeader } from '@/components/ui/PageHeader'
import { Skeleton } from '@/components/ui/Skeleton'
import { MemberDay, formatDay, summarizeDay } from '@/lib/dailyUpdates'
import type { WorkspaceMember } from '@/types/workspace'

// The page's header: the day (with a way to move between days), and who has
// reported. The count is a plain "5 of 7 members reported" -- deliberately no
// percentage, score or ranking: Not Reported only means no update was submitted
// for this date.
function BoardHeader({
  day,
  isToday,
  isYesterday,
  summary,
  onPrevious,
  onNext,
  onToday,
}: {
  day: string
  isToday: boolean
  isYesterday?: boolean
  summary: ReturnType<typeof summarizeDay> | null
  onPrevious: () => void
  onNext: () => void
  onToday: () => void
}) {
  return (
    <PageHeader
      icon={ClipboardList}
      title="Daily Updates"
      description={
        <span aria-live="polite">
          <span className="font-semibold text-ink">
            {isYesterday && 'Yesterday, '}
            {formatDay(day)}
          </span>
          {' · '}
          {summary ? (
            <>
              {summary.reported} of {summary.total}{' '}
              {summary.total === 1 ? 'member' : 'members'} reported
              {summary.notReported > 0 && (
                <> · {summary.notReported} Not Reported</>
              )}
            </>
          ) : (
            'Loading'
          )}
        </span>
      }
    >
      <div className="flex items-center gap-1.5">
        {!isToday && (
          <Button variant="secondary" onClick={onToday}>
            Today
          </Button>
        )}
        <button
          type="button"
          aria-label="Previous day"
          onClick={onPrevious}
          className="rounded-lg border border-line bg-surface/60 p-1.5 text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink"
        >
          <ChevronLeft size={16} />
        </button>
        <button
          type="button"
          aria-label="Next day"
          onClick={onNext}
          disabled={isToday}
          className="rounded-lg border border-line bg-surface/60 p-1.5 text-muted transition hover:border-[var(--ws-accent,#375b4b)] hover:text-ink disabled:opacity-40 disabled:hover:border-line disabled:hover:text-muted"
        >
          <ChevronRight size={16} />
        </button>
      </div>
    </PageHeader>
  )
}

function CardSkeleton() {
  return (
    <div className="rounded-2xl border border-line bg-panel p-5 shadow-sm">
      <div className="flex items-center gap-3">
        <Skeleton className="h-9 w-9 rounded-full" />
        <div className="space-y-2">
          <Skeleton className="h-3 w-32" />
          <Skeleton className="h-2.5 w-20" />
        </div>
      </div>
      <Skeleton className="mt-5 h-3 w-2/3" />
      <Skeleton className="mt-2 h-3 w-1/2" />
    </div>
  )
}

// A day of Daily Updates: the header and one card for EVERY member, whether or
// not they have reported. Presentational -- the data, and what happens on your
// own card, come from the page.
export function DailyUpdatesBoard({
  ready,
  error,
  day,
  isToday,
  isYesterday,
  entries,
  members,
  workspaceSlug,
  currentUserId,
  renderOwnCard,
  onPrevious,
  onNext,
  onToday,
}: {
  ready: boolean
  error: string | null
  day: string
  isToday: boolean
  isYesterday?: boolean
  entries: readonly MemberDay[]
  members: readonly WorkspaceMember[]
  workspaceSlug: string
  currentUserId: string
  // Your own card, which owns the form; null to render it like anyone's.
  renderOwnCard: (entry: MemberDay) => ReactNode | null
  onPrevious: () => void
  onNext: () => void
  onToday: () => void
}) {
  const summary = ready ? summarizeDay(entries) : null
  return (
    <div>
      <BoardHeader
        day={day}
        isToday={isToday}
        isYesterday={isYesterday}
        summary={summary}
        onPrevious={onPrevious}
        onNext={onNext}
        onToday={onToday}
      />

      {error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}

      {!ready ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <CardSkeleton />
          <CardSkeleton />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState icon={ClipboardList} title="No members yet">
          Daily Updates list everyone in the workspace. Invite someone to get
          started.
        </EmptyState>
      ) : (
        <>
          {summary && summary.reported === 0 && (
            <p className="mb-4 text-xs text-muted">
              {isToday
                ? 'Nobody has submitted an update yet today.'
                : isYesterday
                  ? 'Nobody submitted an update for yesterday.'
                  : 'Nobody submitted an update for this date.'}
            </p>
          )}
          <div className="grid items-start gap-4 lg:grid-cols-2">
            {entries.map(entry => {
              const isCurrentUser = entry.member.userId === currentUserId
              const own = isCurrentUser ? renderOwnCard(entry) : null
              return (
                own ?? (
                  <DailyUpdateCard
                    key={entry.member.userId}
                    entry={entry}
                    members={members}
                    workspaceSlug={workspaceSlug}
                    isCurrentUser={isCurrentUser}
                  />
                )
              )
            })}
          </div>
        </>
      )}
    </div>
  )
}
