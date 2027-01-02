'use client'

import { ReactNode } from 'react'
import { Pencil } from 'lucide-react'
import { ArmedDeleteButton } from '@/components/tasks/ArmedDeleteButton'
import { ProgressLabel } from '@/components/tasks/ProgressLabel'
import { TaskStatusPill, TaskTone } from '@/components/tasks/TaskRow'
import { ProgressBar } from '@/components/ui/ProgressBar'
import { formatPlanned, formatTime } from '@/lib/time'

// A part of an open task, under a heading of its own.
export function PanelSection({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title}>
      <div className="mb-2 flex min-h-8 items-center justify-between gap-3">
        <h3 className="text-sm font-bold text-ink">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  )
}

// What an open task shows, whoever opened it: its state and time, what can be
// done with it, then what it says. The main actions stay at the bottom while
// the rest scrolls.
export function TaskPanelBody({
  id,
  title,
  tone,
  blocked,
  statusLabel,
  badge,
  focusLabel,
  workedSeconds,
  plannedMinutes,
  progressLabel,
  progressPercentage,
  headerActions,
  onEdit,
  onDelete,
  mainActions,
  children,
}: {
  id?: string
  title: string
  tone: TaskTone
  blocked: boolean
  statusLabel: string
  badge?: ReactNode
  focusLabel: string
  workedSeconds: number
  plannedMinutes?: number | null
  progressLabel?: string
  progressPercentage?: number
  // Beside the edit button.
  headerActions?: ReactNode
  // Omitted for a task this person may not edit, or delete.
  onEdit?: () => void
  onDelete?: () => void
  mainActions?: ReactNode
  children: ReactNode
}) {
  const share =
    plannedMinutes && plannedMinutes > 0
      ? Math.min(100, (workedSeconds / (plannedMinutes * 60)) * 100)
      : null
  return (
    <div id={id} className="space-y-6">
      <div>
        <div className="flex flex-wrap items-center gap-2">
          <TaskStatusPill label={statusLabel} tone={tone} blocked={blocked} />
          {badge}
          <div className="ml-auto flex items-center max-sm:[&_button]:min-h-11 max-sm:[&_button]:min-w-11 max-sm:[&_button]:justify-center">
            {headerActions}
            {onEdit && (
              <button
                type="button"
                aria-label={`Edit ${title}`}
                title="Edit everything"
                onClick={onEdit}
                className="grid h-9 w-9 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <Pencil size={15} />
              </button>
            )}
            {/* No dialog follows, so it asks for a second click. */}
            {onDelete && (
              <ArmedDeleteButton title={title} onDelete={onDelete} />
            )}
          </div>
        </div>
        {(workedSeconds > 0 || tone === 'running' || share !== null) && (
          <div className="mt-3">
            <p className="flex items-baseline justify-between gap-3 text-xs text-muted">
              {focusLabel}
              <span>
                <strong className="text-base font-bold tabular-nums text-ink">
                  {formatTime(workedSeconds)}
                </strong>
                {plannedMinutes ? ` of ${formatPlanned(plannedMinutes)}` : ''}
              </span>
            </p>
            {share !== null && (
              <ProgressBar value={share} className="mt-2 h-1.5" />
            )}
          </div>
        )}
        {progressLabel && (
          <div className="mt-3">
            <ProgressLabel
              name={progressLabel}
              progress={progressPercentage || 0}
            />
          </div>
        )}
      </div>
      {children}
      <div className="sticky bottom-0 z-10 after:absolute after:inset-x-0 after:top-full after:h-5 after:bg-panel -mx-1 -mb-1 flex gap-2.5 border-t border-line/70 bg-panel px-1 pb-1 pt-3 empty:hidden sm:justify-end max-sm:[&>button]:min-h-[52px] max-sm:[&>button]:flex-1 max-sm:[&>button]:rounded-2xl max-sm:[&>button]:text-base max-sm:[&>button]:font-bold">
        {mainActions}
      </div>
    </div>
  )
}
