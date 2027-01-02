'use client'

import { DragEvent, ReactNode } from 'react'
import { Check, GripVertical, Pencil } from 'lucide-react'
import { ArmedDeleteButton } from '@/components/tasks/ArmedDeleteButton'
import { formatPlanned, formatTime } from '@/lib/time'

export type TaskDragProps = {
  onDragStart: (event: DragEvent<HTMLElement>) => void
  onDragOver: (event: DragEvent<HTMLElement>) => void
  onDrop: (event: DragEvent<HTMLElement>) => void
}

// How a task reads at a glance.
export type TaskTone = 'running' | 'idle' | 'done'

// The status of a task in words. One that waits its turn has none in a list:
// that is most of them, so the word would say nothing.
export function TaskStatusPill({
  label,
  tone,
  blocked = false,
}: {
  label: string
  tone: TaskTone
  blocked?: boolean
}) {
  const color = blocked
    ? 'bg-coral/10 text-coral'
    : tone === 'idle'
      ? 'bg-slate-100 text-muted'
      : 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
  return (
    <span
      className={`shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-detail font-semibold ${color}`}
    >
      {label}
    </span>
  )
}

// What only shows while the pointer or the focus is on the row. Always there
// where nothing can hover.
const ON_HOVER =
  'opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100'

// A task in a list, on one line: the circle finishes it, its name opens it, and
// what can be done with it at once shows when it is pointed at. On a phone how
// it is planned goes on a second line.
export function TaskRow({
  id,
  title,
  tone,
  blocked = false,
  statusLabel,
  onToggle,
  toggleLabel,
  onOpen,
  badge,
  meta,
  note,
  workedSeconds,
  plannedMinutes,
  people,
  action,
  isActionKept = false,
  drag,
  className = '',
  onEdit,
  onDelete,
  children,
}: {
  // Lets something outside the row (a notification's deep link) find it.
  id?: string
  title: string
  tone: TaskTone
  blocked?: boolean
  // Left out while there is nothing to say.
  statusLabel?: string
  // Finishes the task, or opens it again. Omitted for who may not.
  onToggle?: () => void
  toggleLabel?: string
  onOpen: () => void
  badge?: ReactNode
  meta?: ReactNode
  // How many notes it has.
  note?: ReactNode
  workedSeconds: number
  plannedMinutes?: number | null
  people?: ReactNode
  // Starting and pausing.
  action?: ReactNode
  // Shown without pointing at the row: a timer that runs has to be easy to stop.
  isActionKept?: boolean
  drag?: TaskDragProps
  className?: string
  onEdit?: () => void
  onDelete?: () => void
  // Dialogs of the row.
  children?: ReactNode
}) {
  const done = tone === 'done'
  const hasTime = workedSeconds > 0 || tone === 'running'
  const circle = (
    <span
      className={`grid h-[18px] w-[18px] place-items-center rounded-full border-[1.5px] transition ${
        done
          ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent,#375b4b)] text-on-accent'
          : tone === 'running'
            ? 'border-[var(--ws-accent,#375b4b)] text-[var(--ws-accent,#375b4b)]'
            : 'border-muted/50 text-transparent group-hover/check:border-[var(--ws-accent,#375b4b)] group-hover/check:text-[var(--ws-accent,#375b4b)]'
      }`}
    >
      {tone === 'running' ? (
        <span className="h-2 w-2 rounded-full bg-current" />
      ) : (
        <Check size={11} strokeWidth={3} />
      )}
    </span>
  )
  return (
    <article
      id={id}
      draggable={Boolean(drag)}
      onDragStart={drag?.onDragStart}
      onDragOver={drag?.onDragOver}
      onDrop={drag?.onDrop}
      className={`group relative flex min-h-12 items-center gap-1.5 py-1.5 pl-2 pr-3 transition-colors hover:bg-slate-50 max-sm:min-h-14 ${className}`}
    >
      {drag && (
        <button
          type="button"
          aria-label={`Reorder ${title}`}
          title="Drag to reorder"
          className={`-ml-1 grid h-8 w-5 shrink-0 cursor-grab touch-none place-items-center rounded text-muted hover:text-ink active:cursor-grabbing max-sm:hidden ${ON_HOVER} focus:opacity-100`}
        >
          <GripVertical size={14} />
        </button>
      )}
      {onToggle ? (
        <button
          type="button"
          aria-label={toggleLabel}
          title={toggleLabel}
          onClick={onToggle}
          className="group/check grid h-8 w-8 shrink-0 place-items-center rounded-full max-sm:h-11 max-sm:w-11"
        >
          {circle}
        </button>
      ) : (
        <span className="grid h-8 w-8 shrink-0 place-items-center max-sm:h-11 max-sm:w-11">
          {circle}
        </span>
      )}
      <div className="flex min-w-0 flex-1 items-center gap-2.5 max-sm:flex-wrap max-sm:gap-x-2 max-sm:gap-y-1">
        <h3 className="min-w-0 max-sm:w-full">
          <button
            type="button"
            title={title}
            onClick={onOpen}
            className={`block min-h-8 w-full truncate text-left text-sm font-semibold hover:underline max-sm:min-h-0 max-sm:text-[15px] ${done ? 'text-muted line-through' : 'text-ink'}`}
          >
            {title}
          </button>
        </h3>
        {statusLabel && (
          <TaskStatusPill label={statusLabel} tone={tone} blocked={blocked} />
        )}
        {badge}
        <div className="min-w-0 shrink empty:hidden">{meta}</div>
        {note}
      </div>
      {hasTime && (
        <span className="shrink-0 whitespace-nowrap text-xs tabular-nums text-muted">
          <span className="sr-only">Time worked: </span>
          {formatTime(workedSeconds, tone !== 'running')}
          {plannedMinutes ? ` / ${formatPlanned(plannedMinutes)}` : ''}
        </span>
      )}
      <div className={`flex shrink-0 items-center ${ON_HOVER} max-sm:hidden`}>
        {onEdit && (
          <button
            type="button"
            aria-label={`Edit ${title}`}
            title="Edit"
            onClick={onEdit}
            className="grid h-8 w-8 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
          >
            <Pencil size={14} />
          </button>
        )}
        {onDelete && <ArmedDeleteButton title={title} onDelete={onDelete} />}
      </div>
      {action && (
        <div className={`shrink-0 ${isActionKept ? '' : ON_HOVER}`}>
          {action}
        </div>
      )}
      <div className="ml-1 shrink-0 empty:hidden">{people}</div>
      {children}
    </article>
  )
}
