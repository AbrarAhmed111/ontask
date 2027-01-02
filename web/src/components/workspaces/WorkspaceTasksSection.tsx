import { ReactNode, useState } from 'react'
import { ChevronRight, CirclePlus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Disclosure } from '@/components/ui/Disclosure'
import { Skeleton } from '@/components/ui/Skeleton'
import { useTour } from '@/components/tour/TourProvider'
import { useAnyTaskFocus } from '@/components/workspaces/FocusedTaskContext'
import { WorkspaceTaskList } from '@/components/workspaces/WorkspaceTaskList'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { useKeptOpen } from '@/hooks/useKeptOpen'
import { tourAnchor } from '@/lib/tourAnchors'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import type { AuthUser } from '@/hooks/useAuth'

// As many lines as a list shows at first.
const AT_FIRST = 6

export function WorkspaceTasksSection({
  ready,
  error,
  isPersonal = false,
  tasks,
  members,
  user,
  queueTasks,
  completedTasks,
  filterBar,
  hiddenByFilters = 0,
  getLiveSeconds,
  onAddTask,
  onStart,
  onPause,
  onEmergencyStop,
  onFinish,
  onReopen,
  onEdit,
  onUpdate,
  onDelete,
  onClearCompleted,
  onReassign,
  onReorder,
  onAddSubtask,
  onDeleteParent,
  onMoveTo,
}: {
  ready: boolean
  error?: string | null
  // A personal workspace has no other members: no Members stat, and work in
  // progress is always yours.
  isPersonal?: boolean
  tasks: WorkspaceTask[]
  members: WorkspaceMember[]
  user: AuthUser | null
  queueTasks: WorkspaceTask[]
  completedTasks: WorkspaceTask[]
  // Search, filters, sort and saved views, above the queue.
  filterBar?: ReactNode
  // How many open tasks the filters are hiding.
  hiddenByFilters?: number
  getLiveSeconds: (task: WorkspaceTask) => number
  onAddTask: () => void
  onStart: (id: string) => void
  onPause: (task: WorkspaceTask) => void
  onEmergencyStop?: (task: WorkspaceTask) => void
  onFinish: (task: WorkspaceTask) => void
  onReopen?: (task: WorkspaceTask) => void
  onEdit: (task: WorkspaceTask) => void
  onUpdate: (id: string, update: Partial<WorkspaceTask>) => void
  onDelete: (id: string) => void
  onClearCompleted?: () => void
  onReassign: (id: string, userId: string | string[] | null) => void
  // Omitted while the list is filtered or sorted: dragging is off then.
  onReorder?: (fromIndex: number, toIndex: number) => void
  onAddSubtask?: (parentId: string) => void
  onDeleteParent?: (task: WorkspaceTask) => void
  onMoveTo?: (taskId: string, parentId: string | null) => void
}) {
  // A team works from its board and its Goals, so there this starts as one
  // line; in a Personal Workspace it is the work itself.
  const [kept, setKept] = useKeptOpen(
    isPersonal ? 'personal-tasks' : 'loose-tasks',
    isPersonal,
  )
  const [showsCompleted, setShowsCompleted] = useState(false)
  // A link to a task in here has to find it on the page.
  const focus = useAnyTaskFocus()
  const isLinked = focus !== null && tasks.some(task => task.id === focus.id)
  const { run } = useTour()
  const isOpen = kept || isLinked || run !== null
  const roots = (list: WorkspaceTask[]) =>
    list.filter(task => !task.parentTaskId).length

  const list = (shown: WorkspaceTask[]) => (
    <WorkspaceTaskList
      tasks={shown}
      atFirst={AT_FIRST}
      members={members}
      user={user}
      getWorkedSeconds={getLiveSeconds}
      onStart={onStart}
      onPause={onPause}
      onEmergencyStop={onEmergencyStop}
      onFinish={onFinish}
      onReopen={onReopen}
      onEdit={onEdit}
      onUpdate={onUpdate}
      onDelete={onDelete}
      onReassign={onReassign}
      onReorder={shown === queueTasks ? onReorder : undefined}
      onAddSubtask={onAddSubtask}
      onDeleteParent={onDeleteParent}
      onMoveTo={onMoveTo}
    />
  )

  return (
    <div {...tourAnchor('today-tasks')}>
      {ready && error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}
      <Disclosure
        title={isPersonal ? 'Tasks' : 'Tasks outside Goals'}
        count={
          ready
            ? `${roots(queueTasks)}${hiddenByFilters > 0 ? ` of ${queueTasks.length + hiddenByFilters}` : ''}`
            : undefined
        }
        isOpen={isOpen}
        onToggle={setKept}
      >
        {ready && filterBar}
        {!ready ? (
          <div className="space-y-2">
            {[0, 1, 2].map(row => (
              <Skeleton key={row} className="h-12 rounded-xl" />
            ))}
          </div>
        ) : queueTasks.length === 0 ? (
          <EmptyState
            size="sm"
            action={
              tasks.length === 0 ? (
                <Button onClick={onAddTask}>
                  <CirclePlus size={15} /> Add task
                </Button>
              ) : undefined
            }
          >
            {hiddenByFilters > 0
              ? 'No open tasks match these filters.'
              : tasks.length === 0
                ? isPersonal
                  ? 'No tasks yet. Add one to start planning your day.'
                  : 'No tasks yet. Add one to start planning together.'
                : 'Everything here is done.'}
          </EmptyState>
        ) : (
          list(queueTasks)
        )}

        {ready && completedTasks.length > 0 && (
          <div className="mt-3">
            <div className="flex min-h-9 items-center justify-between gap-3">
              <button
                type="button"
                aria-expanded={showsCompleted}
                onClick={() => setShowsCompleted(current => !current)}
                className="flex min-h-9 items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
              >
                <ChevronRight
                  size={14}
                  aria-hidden
                  className={`transition-transform ${showsCompleted ? 'rotate-90' : ''}`}
                />
                Completed{' '}
                <span className="font-normal tabular-nums">
                  {roots(completedTasks)}
                </span>
              </button>
              {showsCompleted && onClearCompleted && (
                <ClearCompletedButton
                  count={completedTasks.length}
                  onClear={onClearCompleted}
                />
              )}
            </div>
            {showsCompleted && (
              <div className="mt-2">{list(completedTasks)}</div>
            )}
          </div>
        )}
      </Disclosure>
    </div>
  )
}
