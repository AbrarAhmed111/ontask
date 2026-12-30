'use client'

import { FocusEvent, FormEvent, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  GripVertical,
  ListChecks,
  ListPlus,
  Pencil,
  Repeat,
  RotateCcw,
  Trash2,
} from 'lucide-react'
import { useSortable } from '@dnd-kit/react/sortable'
import { ActionSheet, SheetAction } from '@/components/ui/ActionSheet'
import { SwipeRow } from '@/components/ui/SwipeRow'
import { DAILY_TODO_LIMIT, DailyTodo, carriedSince } from '@/lib/dailyTodos'

const TEXT_BUTTON =
  'inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition hover:bg-slate-100 sm:min-h-8'
const ICON =
  'grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink sm:h-8 sm:w-8'
// With a mouse, only on the row under it; always there for the keyboard and
// where nothing can hover.
const ON_HOVER =
  'sm:[@media(hover:hover)]:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100'

export function TodoRow({
  todo,
  index,
  count,
  today,
  quiet,
  onComplete,
  onRename,
  onRepeat,
  onDelete,
  onCreateTask,
  onMove,
}: {
  todo: DailyTodo
  index: number
  count: number
  today: string
  quiet: boolean
  onComplete?: (done: boolean) => void
  onRename: (title: string) => void
  onRepeat?: (repeats: boolean) => void
  onDelete: () => void
  onCreateTask: (title: string) => void
  onMove: (to: number) => void
}) {
  const { ref, handleRef, isDragging } = useSortable({
    id: todo.id,
    index,
    data: { label: todo.title },
  })
  const [draft, setDraft] = useState<string | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const title = useRef<HTMLButtonElement>(null)
  const isDone = todo.completedAt !== null
  // One task a todo: the one that will tick it off.
  const canCreateTask = !todo.taskId && !isDone
  const since = isDone ? null : carriedSince(todo, today)

  const repeatLabel = todo.repeats ? 'Stop repeating' : 'Repeat daily'
  const toggleRepeat = () => onRepeat?.(!todo.repeats)

  const edit = () => setDraft(todo.title)
  const complete = () => {
    if (!isDone) navigator.vibrate?.(10)
    onComplete?.(!isDone)
  }
  const save = () => {
    const next = draft?.trim()
    if (next && next !== todo.title) onRename(next)
    setDraft(null)
  }
  // By the keyboard, so the place in the list is kept.
  const leave = () => requestAnimationFrame(() => title.current?.focus())
  // Going on to the buttons below the field is not leaving it.
  const blur = (event: FocusEvent<HTMLFormElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget)) save()
  }
  const createTask = () => {
    const name = draft?.trim() || todo.title
    save()
    onCreateTask(name)
  }
  const submit = (event: FormEvent) => {
    event.preventDefault()
    save()
    leave()
  }

  const menu: SheetAction[] = [
    ...(onComplete
      ? [
          {
            label: isDone ? 'Not done yet' : 'Done',
            icon: isDone ? <RotateCcw size={19} /> : <Check size={19} />,
            run: complete,
          },
        ]
      : []),
    { label: 'Edit', icon: <Pencil size={19} />, run: edit },
    ...(onRepeat
      ? [{ label: repeatLabel, icon: <Repeat size={19} />, run: toggleRepeat }]
      : []),
    ...(canCreateTask
      ? [
          {
            label: 'Create task',
            icon: <ListPlus size={19} />,
            run: () => onCreateTask(todo.title),
          },
        ]
      : []),
    ...(index > 0
      ? [
          {
            label: 'Move up',
            icon: <ArrowUp size={19} />,
            run: () => onMove(index - 1),
          },
        ]
      : []),
    ...(index < count - 1
      ? [
          {
            label: 'Move down',
            icon: <ArrowDown size={19} />,
            run: () => onMove(index + 1),
          },
        ]
      : []),
    { label: 'Delete', icon: <Trash2 size={19} />, run: onDelete },
  ]

  return (
    <li
      ref={ref}
      className={`group rounded-xl motion-safe:animate-[slideInFade_180ms_ease-out] ${
        isDragging ? 'z-10 bg-surface shadow-lg ring-1 ring-line' : ''
      }`}
    >
      <SwipeRow
        className="rounded-xl"
        start={
          onComplete && draft === null
            ? {
                label: isDone ? 'Not done yet' : 'Done',
                icon: isDone ? (
                  <RotateCcw size={20} />
                ) : (
                  <Check size={20} strokeWidth={3} />
                ),
                run: complete,
              }
            : undefined
        }
        onHold={draft === null ? () => setMenuOpen(true) : undefined}
      >
        {/* On a phone the row covers what a swipe shows, so it needs a colour. */}
        <div
          className={`flex ${draft === null ? 'items-center' : 'items-start'} rounded-xl transition-colors sm:hover:bg-slate-50 ${
            quiet
              ? 'max-sm:bg-[color-mix(in_srgb,rgb(var(--c-slate-50))_50%,rgb(var(--c-panel)))]'
              : 'max-sm:bg-panel'
          }`}
        >
          {onComplete ? (
            <label className="relative grid h-11 w-11 shrink-0 cursor-pointer place-items-center sm:h-10 sm:w-10">
              <input
                type="checkbox"
                checked={isDone}
                onChange={complete}
                aria-label={todo.title}
                className="peer h-[22px] w-[22px] cursor-pointer appearance-none rounded-full border-[1.5px] border-slate-400 bg-surface transition duration-200 checked:border-[var(--ws-accent,#375b4b)] checked:bg-[var(--ws-accent,#375b4b)] hover:border-[var(--ws-accent,#375b4b)] active:scale-90 sm:h-5 sm:w-5"
              />
              <Check
                size={13}
                strokeWidth={3.5}
                aria-hidden
                className="pointer-events-none absolute scale-50 text-on-accent opacity-0 transition duration-200 peer-checked:scale-100 peer-checked:opacity-100"
              />
            </label>
          ) : (
            <span
              aria-hidden
              className="grid h-11 w-11 shrink-0 place-items-center sm:h-9 sm:w-10"
            >
              <span className="h-1.5 w-1.5 rounded-full bg-slate-400" />
            </span>
          )}

          {draft !== null ? (
            <form
              onSubmit={submit}
              onBlur={blur}
              onKeyDown={event => {
                if (event.key !== 'Escape') return
                event.stopPropagation()
                setDraft(null)
                leave()
              }}
              className="min-w-0 flex-1 pb-1.5 pr-1.5"
            >
              <input
                autoFocus
                aria-label={`Edit ${todo.title}`}
                value={draft}
                maxLength={DAILY_TODO_LIMIT}
                autoComplete="off"
                enterKeyHint="done"
                onChange={event => setDraft(event.target.value)}
                className={`h-11 w-full select-text rounded-lg border border-line bg-surface px-2.5 text-ink outline-none focus:border-[var(--ws-accent,#375b4b)] sm:h-10 ${quiet ? 'text-sm' : 'text-base sm:text-[15px]'}`}
              />
              {/* Pressing one keeps the field, which else is saved and gone. */}
              <div
                className="mt-1 flex flex-wrap items-center gap-1"
                onMouseDown={event => event.preventDefault()}
              >
                <button
                  type="submit"
                  className={`${TEXT_BUTTON} text-[var(--ws-accent,#375b4b)]`}
                >
                  <Check size={15} aria-hidden /> Save
                </button>
                {canCreateTask && (
                  <button
                    type="button"
                    onClick={createTask}
                    className={`${TEXT_BUTTON} text-ink`}
                  >
                    <ListPlus size={15} aria-hidden /> Create task
                  </button>
                )}
                {onRepeat && (
                  <button
                    type="button"
                    onClick={toggleRepeat}
                    className={`${TEXT_BUTTON} text-ink`}
                  >
                    <Repeat size={14} aria-hidden /> {repeatLabel}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onDelete}
                  className={`${TEXT_BUTTON} text-muted hover:text-coral`}
                >
                  <Trash2 size={14} aria-hidden /> Delete
                </button>
              </div>
            </form>
          ) : (
            <>
              <button
                ref={title}
                type="button"
                onClick={edit}
                title="Edit"
                aria-label={`Edit ${todo.title}`}
                className={`min-h-11 min-w-0 flex-1 cursor-text py-2 text-left leading-snug transition-colors duration-300 [overflow-wrap:anywhere] sm:min-h-10 ${
                  quiet ? 'text-sm' : 'text-base sm:text-[15px]'
                } ${isDone ? 'text-muted line-through decoration-muted/60' : 'text-ink'}`}
              >
                {todo.title}
              </button>
              {todo.repeats && (
                <span
                  title="Comes back every day"
                  className="inline-flex shrink-0 items-center gap-1 px-2 text-xs text-muted"
                >
                  <Repeat size={12} aria-hidden /> Daily
                </span>
              )}
              {todo.taskId && (
                <span
                  title="Finishing its task ticks this off"
                  className="inline-flex shrink-0 items-center gap-1 px-2 text-xs text-muted"
                >
                  <ListChecks size={13} aria-hidden /> Task
                </span>
              )}
              {since && (
                <span className="shrink-0 px-2 text-xs text-muted">
                  <span className="max-sm:sr-only">since </span>
                  {since}
                </span>
              )}
              {/* Always there, to show that a todo can be changed. The title
                  does the same and is what the keyboard and readers use. */}
              <button
                type="button"
                tabIndex={-1}
                aria-hidden
                title="Edit"
                onClick={edit}
                className={`${ICON} max-sm:w-9 max-sm:text-muted/60 sm:order-last`}
              >
                <Pencil size={15} aria-hidden />
              </button>
              {onRepeat && (
                <button
                  type="button"
                  aria-label={`${repeatLabel}: ${todo.title}`}
                  title={repeatLabel}
                  onClick={toggleRepeat}
                  className={`${ICON} max-sm:hidden ${ON_HOVER}`}
                >
                  <Repeat size={15} aria-hidden />
                </button>
              )}
              {canCreateTask && (
                <button
                  type="button"
                  aria-label={`Create a task from ${todo.title}`}
                  title="Create task"
                  onClick={() => onCreateTask(todo.title)}
                  className={`${ICON} max-sm:hidden ${ON_HOVER}`}
                >
                  <ListPlus size={16} aria-hidden />
                </button>
              )}
              <button
                type="button"
                aria-label={`Delete ${todo.title}`}
                title="Delete"
                onClick={onDelete}
                className={`${ICON} max-sm:hidden ${ON_HOVER}`}
              >
                <Trash2 size={15} aria-hidden />
              </button>
              <button
                ref={handleRef}
                type="button"
                aria-label={`Move ${todo.title}`}
                title="Drag to reorder"
                // Its touches are not the row's swipe or hold.
                onTouchStart={event => event.stopPropagation()}
                className={`${ICON} cursor-grab touch-none active:cursor-grabbing max-sm:text-muted/60 ${ON_HOVER}`}
              >
                <GripVertical size={16} aria-hidden />
              </button>
            </>
          )}
        </div>
      </SwipeRow>
      {menuOpen && (
        <ActionSheet
          title={todo.title}
          actions={menu}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </li>
  )
}
