import { ReactNode, useState } from 'react'
import { ChevronDown, CirclePlus } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { WorkspaceTaskList } from '@/components/workspaces/WorkspaceTaskList'
import { ClearCompletedButton } from '@/components/tasks/ClearCompletedButton'
import { tourAnchor } from '@/lib/tourAnchors'
import { WorkspaceMember, WorkspaceTask } from '@/types/workspace'
import type { AuthUser } from '@/hooks/useAuth'

function TaskRowSkeleton() {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-line bg-panel px-4 py-4 sm:px-5">
      <Skeleton className="h-8 w-8 shrink-0 rounded-full" />
      <div className="min-w-0 flex-1">
        <Skeleton className="h-3.5 w-1/3" />
        <Skeleton className="mt-2 h-2.5 w-1/4" />
      </div>
      <Skeleton className="h-7 w-16 shrink-0 rounded-lg" />
    </div>
  )
}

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
  onDelete: (id: string) => void
  onClearCompleted?: () => void
  onReassign: (id: string, userId: string | string[] | null) => void
  // Omitted while the list is filtered or sorted: dragging is off then.
  onReorder?: (fromIndex: number, toIndex: number) => void
  onAddSubtask?: (parentId: string) => void
  onDeleteParent?: (task: WorkspaceTask) => void
  onMoveTo?: (taskId: string, parentId: string | null) => void
}) {
  const [showsCompleted, setShowsCompleted] = useState(false)

  return (
    <div>
      {ready && error && <ErrorBanner className="mb-6">{error}</ErrorBanner>}

      <div {...tourAnchor('today-tasks')}>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-sm font-bold tracking-tight text-ink">
            {isPersonal ? 'Tasks' : 'Tasks outside Goals'}{' '}
            {ready && (
              <span className="font-mono text-xs font-normal text-muted">
                {queueTasks.filter(task => !task.parentTaskId).length}
                {hiddenByFilters > 0 &&
                  ` of ${queueTasks.length + hiddenByFilters}`}
              </span>
            )}
          </h2>
          <Button onClick={onAddTask}>
            <CirclePlus size={15} /> Add task
          </Button>
        </div>
        {ready && filterBar}
        {!ready ? (
          <div className="space-y-3">
            <TaskRowSkeleton />
            <TaskRowSkeleton />
            <TaskRowSkeleton />
          </div>
        ) : queueTasks.length === 0 ? (
          <EmptyState>
            {hiddenByFilters > 0
              ? 'No queued tasks match these filters.'
              : tasks.length === 0
                ? isPersonal
                  ? 'No tasks yet — add one to start planning your day.'
                  : 'No tasks yet — add one to start planning together.'
                : 'No queued tasks right now.'}
          </EmptyState>
        ) : (
          <div className="space-y-2 rounded-2xl border border-line bg-panel p-3">
            <WorkspaceTaskList
              tasks={queueTasks}
              // What is next is at the top of the page already.
              atFirst={6}
              members={members}
              user={user}
              getWorkedSeconds={getLiveSeconds}
              onStart={onStart}
              onPause={onPause}
              onEmergencyStop={onEmergencyStop}
              onFinish={onFinish}
              onReopen={onReopen}
              onEdit={onEdit}
              onDelete={onDelete}
              onReassign={onReassign}
              onReorder={onReorder}
              onAddSubtask={onAddSubtask}
              onDeleteParent={onDeleteParent}
              onMoveTo={onMoveTo}
            />
          </div>
        )}
      </div>

      {ready && completedTasks.length > 0 && (
        <div className="mt-8">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-sm font-bold tracking-tight text-ink">
              <button
                type="button"
                aria-expanded={showsCompleted}
                onClick={() => setShowsCompleted(current => !current)}
                className="flex min-h-8 items-center gap-1.5"
              >
                <ChevronDown
                  size={15}
                  aria-hidden
                  className={`text-muted transition ${showsCompleted ? '' : '-rotate-90'}`}
                />
                Completed{' '}
                <span className="font-mono text-xs font-normal text-muted">
                  {completedTasks.filter(task => !task.parentTaskId).length}
                </span>
              </button>
            </h2>
            {showsCompleted && onClearCompleted && (
              <ClearCompletedButton
                count={completedTasks.length}
                onClear={onClearCompleted}
              />
            )}
          </div>
          {showsCompleted && (
            <WorkspaceTaskList
              tasks={completedTasks}
              members={members}
              user={user}
              getWorkedSeconds={getLiveSeconds}
              onStart={onStart}
              onPause={onPause}
              onEmergencyStop={onEmergencyStop}
              onFinish={onFinish}
              onReopen={onReopen}
              onEdit={onEdit}
              onDelete={onDelete}
              onReassign={onReassign}
              onReorder={() => {}}
              onAddSubtask={onAddSubtask}
              onDeleteParent={onDeleteParent}
              onMoveTo={onMoveTo}
            />
          )}
        </div>
      )}
    </div>
  )
}
