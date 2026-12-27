'use client'

import {
  ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { DragDropProvider, DragOverlay, useDroppable } from '@dnd-kit/react'
import {
  BoardCard,
  BoardCardData,
  BoardCardPreview,
} from '@/components/planning/BoardCard'
import {
  keepInView,
  planningPlugins,
  planningSensors,
} from '@/components/planning/dragAndDrop'
import {
  BOARD_COLUMNS,
  BoardColumn,
  BoardMove,
  COLUMN_LABELS,
  moveFor,
} from '@/lib/planning/board'
import type { BoardContext } from '@/lib/planning/board'
import type {
  WorkspaceLabel,
  WorkspaceMember,
  WorkspaceTask,
} from '@/types/workspace'

export const COLUMN_DOTS: Record<BoardColumn, string> = {
  todo: 'bg-slate-400',
  progress: 'bg-amber-400',
  blocked: 'bg-coral',
  done: 'bg-emerald-500',
}

export const EMPTY_TEXT: Record<BoardColumn, string> = {
  todo: 'Nothing waiting.',
  progress: 'Nobody is on anything.',
  blocked: 'Nothing is stuck.',
  done: 'Finished tasks show up here.',
}

const refusal = (move: BoardMove | null | undefined): string | null =>
  move && 'refused' in move ? move.refused : null

function Column({
  column,
  count,
  move,
  action,
  children,
}: {
  column: BoardColumn
  count: number
  // What dropping the card being dragged here would do; undefined while
  // nothing is dragged, null over its own column.
  move: BoardMove | null | undefined
  action?: ReactNode
  children: ReactNode
}) {
  const refused = refusal(move)
  const { ref, isDropTarget } = useDroppable({
    id: column,
    data: { label: COLUMN_LABELS[column], refused },
  })
  const allowed = Boolean(move && 'action' in move)
  return (
    <section
      ref={ref}
      aria-label={`${COLUMN_LABELS[column]}, ${count} ${count === 1 ? 'task' : 'tasks'}`}
      className={`flex w-[82vw] max-w-[320px] shrink-0 snap-start flex-col rounded-2xl border bg-surface/40 p-2 transition-colors sm:w-[280px] lg:w-auto lg:max-w-none ${
        isDropTarget && allowed
          ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)]'
          : isDropTarget && refused
            ? 'border-coral/50'
            : allowed
              ? 'border-dashed border-sage'
              : 'border-line/70'
      } ${refused && !isDropTarget ? 'opacity-60' : ''}`}
    >
      <header className="flex min-h-[36px] items-center gap-2 px-1.5 pb-1">
        <span
          aria-hidden
          className={`h-2 w-2 shrink-0 rounded-full ${COLUMN_DOTS[column]}`}
        />
        <h3 className="text-xs font-bold text-ink">{COLUMN_LABELS[column]}</h3>
        <span className="font-mono text-[11px] text-muted">{count}</span>
        <div className="ml-auto">{action}</div>
      </header>
      <div className="flex min-h-[72px] flex-1 flex-col gap-2">
        {children}
        {count === 0 && (
          <p className="px-1.5 py-4 text-center text-[11px] text-muted">
            {EMPTY_TEXT[column]}
          </p>
        )}
      </div>
    </section>
  )
}

export type TaskBoardProps = Parameters<typeof TaskBoard>[0]

export function TaskBoard({
  columns,
  contextOf,
  members,
  labels,
  timeZone,
  isPersonal,
  liveSecondsOf,
  now,
  onMove,
  onOpen,
  onToggleTimer,
  doneAction,
}: {
  columns: Record<BoardColumn, BoardCardData[]>
  contextOf: (task: WorkspaceTask) => BoardContext
  members: WorkspaceMember[]
  labels: WorkspaceLabel[]
  timeZone: string
  isPersonal: boolean
  // Null for a task nobody is working on.
  liveSecondsOf: (task: WorkspaceTask) => number | null
  now: number
  onMove: (task: WorkspaceTask, column: BoardColumn) => void
  onOpen: (taskId: string) => void
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
  // For the swipe and the menu of a task on a phone (PhoneBoard).
  canEdit: (task: WorkspaceTask) => boolean
  onEdit: (task: WorkspaceTask) => void
  // "Clear completed", at the head of the Done column.
  doneAction?: ReactNode
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const [draggedId, setDraggedId] = useState<string | null>(null)
  const [overColumn, setOverColumn] = useState<BoardColumn | null>(null)
  const cards = useMemo(
    () =>
      new Map(
        BOARD_COLUMNS.flatMap(column => columns[column]).map(card => [
          card.task.id,
          card,
        ]),
      ),
    [columns],
  )
  // From the live list, so a card that changes while it is held is judged by
  // what it is now.
  const dragged = draggedId ? cards.get(draggedId) : undefined
  const moveTo = (column: BoardColumn) =>
    dragged ? moveFor(dragged.task, column, contextOf(dragged.task)) : undefined

  // A card dropped in another column is drawn anew there, so someone using the
  // keyboard would lose their place: put them back on its handle.
  const droppedId = useRef<string | null>(null)
  useEffect(() => {
    if (!droppedId.current || draggedId) return
    const handle = rowRef.current?.querySelector<HTMLElement>(
      `[data-handle="${droppedId.current}"]`,
    )
    droppedId.current = null
    if (document.activeElement === document.body)
      handle?.focus({ preventScroll: true })
  }, [columns, draggedId])

  // The cards are memoised, so what they call has to keep its identity.
  const handlers = useRef({ onOpen, onToggleTimer })
  useEffect(() => {
    handlers.current = { onOpen, onToggleTimer }
  })
  const open = useCallback((id: string) => handlers.current.onOpen(id), [])
  const toggleTimer = useCallback(
    (task: WorkspaceTask, to: 'start' | 'pause') =>
      handlers.current.onToggleTimer(task, to),
    [],
  )

  // One press of an arrow key moves one column, however wide they are.
  const [columnStep, setColumnStep] = useState(296)
  useEffect(() => {
    const row = rowRef.current
    if (!row) return
    const measure = () => {
      const [first, second] = Array.from(row.children) as HTMLElement[]
      if (first && second)
        setColumnStep(Math.round(second.offsetLeft - first.offsetLeft))
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(row)
    return () => observer.disconnect()
  }, [])
  const sensors = useMemo(
    () => planningSensors({ x: columnStep, y: 40 }),
    [columnStep],
  )

  const shared = { members, labels, timeZone, isPersonal, now }
  return (
    <DragDropProvider
      sensors={sensors}
      plugins={planningPlugins}
      onDragStart={({ operation }) =>
        setDraggedId(operation.source ? String(operation.source.id) : null)
      }
      onDragMove={keepInView}
      onDragOver={({ operation }) =>
        setOverColumn((operation.target?.id as BoardColumn | undefined) ?? null)
      }
      onDragEnd={({ operation, canceled }) => {
        setDraggedId(null)
        setOverColumn(null)
        const card = cards.get(String(operation.source?.id))
        const column = operation.target?.id as BoardColumn | undefined
        if (canceled || !card || !column) return
        droppedId.current = card.task.id
        onMove(card.task, column)
      }}
    >
      <div
        ref={rowRef}
        className="-mx-4 flex snap-x snap-mandatory scroll-px-4 gap-4 overflow-x-auto px-4 pb-3 sm:-mx-8 sm:scroll-px-8 sm:px-8 lg:mx-0 lg:grid lg:snap-none lg:grid-cols-4 lg:overflow-visible lg:px-0"
      >
        {BOARD_COLUMNS.map(column => (
          <Column
            key={column}
            column={column}
            count={columns[column].length}
            move={moveTo(column)}
            action={column === 'done' ? doneAction : undefined}
          >
            {columns[column].map(card => (
              <BoardCard
                key={card.task.id}
                card={card}
                {...shared}
                liveSeconds={liveSecondsOf(card.task)}
                onOpen={open}
                onToggleTimer={toggleTimer}
              />
            ))}
          </Column>
        ))}
      </div>
      <DragOverlay>
        {source => {
          const card = cards.get(String(source.id))
          return card ? (
            <BoardCardPreview
              card={card}
              {...shared}
              liveSeconds={liveSecondsOf(card.task)}
              refused={overColumn ? refusal(moveTo(overColumn)) : null}
            />
          ) : null
        }}
      </DragOverlay>
    </DragDropProvider>
  )
}
