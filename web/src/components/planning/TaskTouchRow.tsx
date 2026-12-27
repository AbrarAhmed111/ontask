'use client'

import { ReactNode, useState } from 'react'
import {
  ArrowRightLeft,
  Check,
  Maximize2,
  Pause,
  Pencil,
  Play,
} from 'lucide-react'
import { ActionSheet, SheetAction } from '@/components/ui/ActionSheet'
import { SwipeAction, SwipeRow } from '@/components/ui/SwipeRow'
import {
  BoardColumn,
  BoardContext,
  COLUMN_LABELS,
  moveFor,
  movesOnTouch,
  timerButton,
} from '@/lib/planning/board'
import type { WorkspaceTask } from '@/types/workspace'

// A task in a list on a phone: to the right it is finished, to the left are its
// timer and Edit, and held down it opens a menu. `children` is what is seen.
export function TaskTouchRow({
  task,
  context,
  onOpen,
  onToggleTimer,
  onMove,
  onEdit,
  extra = [],
  className,
  children,
}: {
  task: WorkspaceTask
  context: BoardContext
  onOpen: () => void
  onToggleTimer: (task: WorkspaceTask, to: 'start' | 'pause') => void
  // Says why when it can't be done.
  onMove: (column: BoardColumn) => void
  // Omitted for a task this person may not edit.
  onEdit?: () => void
  // More for the menu.
  extra?: SheetAction[]
  className?: string
  children: ReactNode
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const timer = timerButton(task, context)
  const withTimer = timer && {
    label: timer === 'pause' ? 'Pause' : 'Start',
    run: () => onToggleTimer(task, timer),
  }
  const TimerIcon = timer === 'pause' ? Pause : Play

  const actions: SwipeAction[] = []
  if (withTimer)
    actions.push({
      ...withTimer,
      icon: <TimerIcon size={20} fill="currentColor" />,
      tone: timer === 'pause' ? 'stop' : 'accent',
    })
  if (onEdit)
    actions.push({ label: 'Edit', icon: <Pencil size={20} />, run: onEdit })

  const menu = (): SheetAction[] => [
    { label: 'Open', icon: <Maximize2 size={19} />, run: onOpen },
    ...(withTimer
      ? [{ ...withTimer, icon: <TimerIcon size={19} fill="currentColor" /> }]
      : []),
    ...movesOnTouch(task, context).map(column => ({
      label: `Move to ${COLUMN_LABELS[column]}`,
      icon:
        column === 'done' ? <Check size={19} /> : <ArrowRightLeft size={19} />,
      run: () => onMove(column),
    })),
    ...extra,
    ...(onEdit
      ? [{ label: 'Edit', icon: <Pencil size={19} />, run: onEdit }]
      : []),
  ]

  return (
    <>
      <SwipeRow
        className={className}
        start={
          moveFor(task, 'done', context)
            ? {
                label: 'Finish',
                icon: <Check size={20} strokeWidth={3} />,
                run: () => onMove('done'),
              }
            : undefined
        }
        actions={actions}
        onHold={() => setMenuOpen(true)}
      >
        {children}
      </SwipeRow>
      {menuOpen && (
        <ActionSheet
          title={task.name}
          actions={menu()}
          onClose={() => setMenuOpen(false)}
        />
      )}
    </>
  )
}
