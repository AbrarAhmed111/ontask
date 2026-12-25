import { ReactNode } from 'react'
import { percentOf } from '@/lib/projects/projects'
import type { GoalStatus } from '@/types/workspace'

// How far a project is, for the team and for a client. Both show the same
// numbers; a client gets fewer of them.

export function ProgressLine({
  label,
  percent,
  // How much of the planned time has gone, marked on the line.
  timeGone = null,
  className = 'h-2.5',
}: {
  label: string
  percent: number
  timeGone?: number | null
  className?: string
}) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuenow={percent}
      aria-valuemin={0}
      aria-valuemax={100}
      className={`relative rounded-full bg-slate-100 ${className}`}
    >
      <div
        className="h-full rounded-full bg-[var(--ws-accent,#375b4b)] transition-[width] duration-500 ease-out"
        style={{ width: `${percent}%` }}
      />
      {timeGone !== null && (
        <span
          aria-hidden
          title={`${timeGone}% of the time has gone`}
          className="absolute -bottom-1 -top-1 w-0.5 rounded-full bg-ink/60"
          style={{ left: `min(${timeGone}%, calc(100% - 2px))` }}
        />
      )}
    </div>
  )
}

export function StatTile({
  label,
  value,
  alert = false,
}: {
  label: string
  value: ReactNode
  alert?: boolean
}) {
  return (
    <div className="rounded-xl border border-line bg-surface/60 px-4 py-3">
      <p className="text-[9px] font-semibold uppercase tracking-[0.1em] text-muted">
        {label}
      </p>
      <p
        className={`mt-1 text-lg font-extrabold tracking-tight ${alert ? 'text-coral' : 'text-ink'}`}
      >
        {value}
      </p>
    </div>
  )
}

export function GoalLine({
  name,
  status,
  total,
  done,
  detail,
  action,
}: {
  name: ReactNode
  status: GoalStatus
  total: number
  done: number
  // What else is worth saying: a date, what is overdue.
  detail?: ReactNode
  action?: ReactNode
}) {
  const percent = status === 'completed' ? 100 : percentOf(done, total)
  return (
    <li className="py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">
          {name}
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-muted">
          {status === 'completed'
            ? 'Completed'
            : total === 0
              ? 'No tasks yet'
              : `${done} of ${total}`}
        </span>
        {action}
      </div>
      <ProgressLine
        label="Goal progress"
        percent={percent}
        className="mt-2 h-1.5"
      />
      {detail && <p className="mt-1.5 text-[11px] text-muted">{detail}</p>}
    </li>
  )
}
