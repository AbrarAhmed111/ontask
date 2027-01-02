import { priorityRank } from '@/lib/development/tracking'
import { BOARD_COLUMNS, columnOf } from '@/lib/planning/board'
import { compareDue } from '@/lib/tasks/planning'
import type { WorkspaceTask } from '@/types/workspace'

// The columns of the list of tasks, and putting it in the order of one.
export type TableColumn = 'name' | 'priority' | 'due' | 'people' | 'status'
export type TableSort = { column: TableColumn; isReversed: boolean }

// A first press puts the most pressing on top, a second turns it round and a
// third goes back to the order of the page.
export function nextSort(
  sort: TableSort | null,
  column: TableColumn,
): TableSort | null {
  if (sort?.column !== column) return { column, isReversed: false }
  return sort.isReversed ? null : { column, isReversed: true }
}

export function sortTable(
  tasks: readonly WorkspaceTask[],
  sort: TableSort | null,
  // The names of who is on a task, or '' when nobody is.
  peopleOf: (task: WorkspaceTask) => string,
): WorkspaceTask[] {
  if (!sort) return [...tasks]
  // What has no value stays at the end, whichever way round.
  const isEmpty = (task: WorkspaceTask) =>
    sort.column === 'due'
      ? !task.dueOn
      : sort.column === 'priority'
        ? !task.priority
        : sort.column === 'people' && !peopleOf(task)
  const compare = (a: WorkspaceTask, b: WorkspaceTask) => {
    switch (sort.column) {
      case 'name':
        return a.name.localeCompare(b.name)
      case 'priority':
        return priorityRank(b.priority) - priorityRank(a.priority)
      case 'due':
        return compareDue(a, b)
      case 'people':
        return peopleOf(a).localeCompare(peopleOf(b))
      case 'status':
        return (
          BOARD_COLUMNS.indexOf(columnOf(a)) -
          BOARD_COLUMNS.indexOf(columnOf(b))
        )
    }
  }
  return [...tasks].sort(
    (a, b) =>
      Number(isEmpty(a)) - Number(isEmpty(b)) ||
      (isEmpty(a) ? 0 : compare(a, b) * (sort.isReversed ? -1 : 1)),
  )
}
