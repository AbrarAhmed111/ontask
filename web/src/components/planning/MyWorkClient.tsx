'use client'

import { ReactNode, useMemo } from 'react'
import { CirclePlus, DatabaseZap } from 'lucide-react'
import { DayTabs } from '@/components/planning/DayTabs'
import { MyTaskRow, WorkspaceName } from '@/components/planning/MyTaskRow'
import { useMyTasks } from '@/components/planning/useMyTasks'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { SegmentedControl } from '@/components/ui/SegmentedControl'
import { Skeleton } from '@/components/ui/Skeleton'
import { TaskFilterBar } from '@/components/workspaces/TaskFilterBar'
import {
  TaskPlanningProvider,
  useTaskPlanning,
} from '@/components/workspaces/TaskPlanningContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { useUrlChoice } from '@/hooks/useUrlChoice'
import {
  MyWorkGrouping,
  filterMyWork,
  groupMyWork,
  labelsOfMyWork,
} from '@/lib/planning/myWork'
import { NO_FILTERS } from '@/lib/tasks/taskFilters'

const GROUPINGS = [
  { id: 'due', label: 'Due date' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'priority', label: 'Priority' },
] as const

export function MyTasksUnavailable() {
  return (
    <EmptyState icon={DatabaseZap} title="Not ready yet" size="lg">
      This page needs a database update that has not been applied.
    </EmptyState>
  )
}

export function MyTasksSkeleton() {
  return (
    <div className="space-y-3">
      {[0, 1, 2, 3].map(row => (
        <Skeleton key={row} className="h-20 rounded-xl" />
      ))}
    </div>
  )
}

// Every open task the person is on, in all their workspaces. It lives in the
// Personal Workspace; a shared workspace sends the reader to its overview.
// Reads the URL, so it needs a Suspense boundary above it.
export function MyWorkClient() {
  const { isPersonal } = useWorkspaceDetail()
  return isPersonal ? <MyWork /> : null
}

function MyWork() {
  const mine = useMyTasks()
  const labels = useMemo(() => labelsOfMyWork(mine.items), [mine.items])
  return (
    <TaskPlanningProvider
      workspaceId={mine.home?.id ?? ''}
      userId={mine.userId}
      timeZone={mine.home?.timezone ?? 'UTC'}
      labelsToFilter={labels}
    >
      <MyWorkLists mine={mine} />
      {mine.dialogs}
    </TaskPlanningProvider>
  )
}

function MyWorkLists({ mine }: { mine: ReturnType<typeof useMyTasks> }) {
  const { items, minute, userId } = mine
  const [by, setBy] = useUrlChoice<MyWorkGrouping>('by', [
    'due',
    'workspace',
    'priority',
  ])
  const planning = useTaskPlanning()
  const filters = planning?.filters ?? NO_FILTERS
  const groups = useMemo(
    () => groupMyWork(filterMyWork(items, filters, userId, minute), by, minute),
    [items, filters, userId, minute, by],
  )

  const addButton = (
    <Button onClick={() => mine.openAdd()}>
      <CirclePlus size={14} /> Add task
    </Button>
  )
  let lists: ReactNode
  if (!mine.available) lists = <MyTasksUnavailable />
  else if (!mine.ready) lists = <MyTasksSkeleton />
  else if (items.length === 0)
    lists = (
      <EmptyState title="Nothing on your list" size="lg" action={addButton}>
        Tasks you are on show up here, from every workspace you belong to.
      </EmptyState>
    )
  else if (groups.length === 0)
    lists = (
      <EmptyState
        title="No tasks match these filters"
        action={
          <Button
            variant="secondary"
            onClick={() => planning?.setFilters(NO_FILTERS)}
          >
            Clear filters
          </Button>
        }
      />
    )
  else
    lists = (
      <div className="space-y-6">
        {groups.map(group => (
          <section key={group.key} aria-labelledby={`my-work-${group.key}`}>
            <h3
              id={`my-work-${group.key}`}
              className={`mb-2 flex items-center gap-2 text-sm font-bold ${
                group.key === 'overdue' ? 'text-coral' : 'text-ink'
              }`}
            >
              {group.workspace ? (
                <WorkspaceName workspace={group.workspace} />
              ) : (
                group.label
              )}
              <span className="text-xs font-semibold tabular-nums text-muted">
                {group.items.length}
              </span>
            </h3>
            <ul className="space-y-2">
              {group.items.map(item => (
                <MyTaskRow
                  key={item.task.id}
                  item={item}
                  userId={userId}
                  now={minute}
                  liveSeconds={mine.liveSecondsOf(item.task)}
                  showWorkspace={by !== 'workspace'}
                  onToggleTimer={mine.toggleTimer}
                  onFinish={mine.finish}
                  onMove={mine.move}
                  onEdit={mine.openEdit}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    )

  return (
    <>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="phone-title text-lg font-bold tracking-tight text-ink">
            All my tasks
          </h2>
          <DayTabs current="my-work" />
          <SegmentedControl
            label="Group by"
            options={GROUPINGS}
            value={by}
            onChange={setBy}
          />
        </div>
        {mine.available && addButton}
      </div>
      {mine.available && mine.ready && items.length > 0 && (
        <TaskFilterBar
          members={[]}
          isPersonal
          canManageViews
          sortable={false}
        />
      )}
      {lists}
    </>
  )
}
