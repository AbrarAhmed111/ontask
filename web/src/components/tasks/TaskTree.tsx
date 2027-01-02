import { Fragment, ReactNode, useEffect, useState } from 'react'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import type { TaskDragProps } from '@/components/tasks/TaskRow'
import type { TaskMoveOption } from '@/components/tasks/TaskMoveSelect'

// A card is a few dozen elements with its own timers and menus: a list of a
// thousand made the page unusable. The rest comes when asked for.
export const SHOWN_AT_ONCE = 50

type TaskTreeNode = { id: string; name: string; parentTaskId: string | null }

// Lays a task list out as a flat run of cards, or as parent cards holding
// subtasks when some tasks carry a `parentTaskId`, and owns drag-to-reorder
// between the root-level cards. It knows nothing about how a card looks or
// which data model the tasks come from — the guest list and the workspace
// list each pass their own renderers — so the layout and reorder behavior
// exists once.
//
// Whether hierarchy shows up is decided by the data, not by this component:
// workspace tasks only ever have a parent inside a Goal (see
// supabase/migrations/0021_workspace_goals.sql), so the workspace overview's
// list is always flat.
export function TaskTree<T extends TaskTreeNode>({
  tasks,
  allTasks = tasks,
  onReorder,
  renderTask,
  renderParent,
  atFirst = SHOWN_AT_ONCE,
}: {
  tasks: T[]
  // The whole list, when `tasks` is a filtered part of it: a parent's totals and
  // the places a task can move to don't depend on what is shown.
  allTasks?: T[]
  // How many are shown before the first "Show more".
  atFirst?: number
  // Omit to turn dragging off (a filtered or sorted list).
  onReorder?: (fromIndex: number, toIndex: number) => void
  renderTask: (
    task: T,
    context: {
      index: number
      moveOptions: TaskMoveOption[]
      drag?: TaskDragProps
    },
  ) => ReactNode
  renderParent: (
    parent: T,
    subtasks: T[],
    moveOptions: TaskMoveOption[],
    context: { index: number; allSubtasks: T[]; drag?: TaskDragProps },
  ) => ReactNode
}) {
  const [shown, setShown] = useState(atFirst)
  const rootTasks = tasks.filter(task => !task.parentTaskId)
  const hidden = Math.max(0, rootTasks.length - shown)
  // A link to a task further down has to find its card on the page.
  const focus = useAnyTaskFocus()
  const focused = focus && tasks.find(task => task.id === focus.id)
  const focusedPlace = focused
    ? rootTasks.findIndex(
        task => task.id === (focused.parentTaskId ?? focused.id),
      )
    : -1
  useEffect(() => {
    setShown(count => Math.max(count, focusedPlace + 1))
  }, [focusedPlace])
  const moveOptionsFor = (task: T): TaskMoveOption[] =>
    allTasks
      .filter(root => !root.parentTaskId && root.id !== task.id)
      .map(root => ({ id: root.id, name: root.name }))

  const dragFor = (index: number): TaskDragProps | undefined =>
    onReorder && {
      onDragStart: event => {
        event.dataTransfer.effectAllowed = 'move'
        event.dataTransfer.setData('text/task-index', String(index))
      },
      onDragOver: event => event.preventDefault(),
      onDrop: event => {
        event.preventDefault()
        onReorder(Number(event.dataTransfer.getData('text/task-index')), index)
      },
    }

  return (
    <div className="divide-y divide-line/70 overflow-clip rounded-xl border border-line bg-panel">
      {rootTasks.slice(0, shown).map((task, index) => {
        const subtasks = tasks.filter(t => t.parentTaskId === task.id)
        const moveOptions = moveOptionsFor(task)
        const drag = dragFor(index)
        return (
          <Fragment key={task.id}>
            {subtasks.length > 0
              ? renderParent(task, subtasks, moveOptions, {
                  index,
                  allSubtasks: allTasks.filter(t => t.parentTaskId === task.id),
                  drag,
                })
              : renderTask(task, { index, moveOptions, drag })}
          </Fragment>
        )
      })}
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setShown(count => count + SHOWN_AT_ONCE)}
          className="min-h-11 w-full px-3 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          Show {Math.min(hidden, SHOWN_AT_ONCE)} more of {hidden} not shown
        </button>
      )}
    </div>
  )
}
