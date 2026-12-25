'use client'

import { useMemo } from 'react'
import { CirclePlus } from 'lucide-react'
import { MyTaskRow } from '@/components/planning/MyTaskRow'
import {
  MyTasksSkeleton,
  MyTasksUnavailable,
} from '@/components/planning/MyWorkClient'
import { useMyTasks } from '@/components/planning/useMyTasks'
import { Button } from '@/components/ui/Button'
import { EmptyState } from '@/components/ui/EmptyState'
import { TaskPlanningProvider } from '@/components/workspaces/TaskPlanningContext'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { workspaceToday } from '@/lib/dailyUpdates'
import { fullDay } from '@/lib/planning/calendar'
import { MyTask, todayLists } from '@/lib/planning/myWork'

// What to do today, from every workspace the person belongs to. Like My Work,
// it lives in the Personal Workspace.
export function TodayClient() {
  const { isPersonal } = useWorkspaceDetail()
  return isPersonal ? <Today /> : null
}

function Today() {
  const mine = useMyTasks()
  const { items, minute, home } = mine
  const lists = useMemo(() => todayLists(items, minute), [items, minute])
  const today = workspaceToday(home?.timezone ?? 'UTC', new Date(minute))

  const list = (id: string, label: string, rows: MyTask[]) =>
    rows.length > 0 && (
      <section aria-labelledby={`today-${id}`}>
        <h3
          id={`today-${id}`}
          className={`mb-2 flex items-center gap-2 text-sm font-bold ${
            id === 'overdue' ? 'text-coral' : 'text-ink'
          }`}
        >
          {label}
          <span className="text-xs font-semibold tabular-nums text-muted">
            {rows.length}
          </span>
        </h3>
        <ul className="space-y-2">
          {rows.map(item => (
            <MyTaskRow
              key={item.task.id}
              item={item}
              userId={mine.userId}
              now={minute}
              liveSeconds={mine.liveSecondsOf(item.task)}
              onToggleTimer={mine.toggleTimer}
              onFinish={mine.finish}
              onEdit={mine.openEdit}
            />
          ))}
        </ul>
      </section>
    )
  const addToday = () => mine.openAdd({ dueOn: today, reminderOffsets: [0] })

  return (
    <TaskPlanningProvider
      workspaceId={home?.id ?? ''}
      userId={mine.userId}
      timeZone={home?.timezone ?? 'UTC'}
    >
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-baseline gap-x-3">
          <h2 className="text-lg font-bold tracking-tight text-ink">Today</h2>
          <p className="text-xs font-semibold text-muted">{fullDay(today)}</p>
        </div>
        {mine.available && (
          <Button onClick={addToday}>
            <CirclePlus size={14} /> Add task
          </Button>
        )}
      </div>
      {!mine.available ? (
        <MyTasksUnavailable />
      ) : !mine.ready ? (
        <MyTasksSkeleton />
      ) : (
        <div className="space-y-6">
          {lists.overdue.length + lists.today.length === 0 && (
            <EmptyState title="Nothing due today">
              {lists.unplanned.length > 0
                ? 'Pick something from the list below.'
                : 'Add a task, or enjoy the free time.'}
            </EmptyState>
          )}
          {list('overdue', 'Overdue', lists.overdue)}
          {list('due', 'Due today', lists.today)}
          {list('unplanned', 'Not planned yet', lists.unplanned)}
        </div>
      )}
      {mine.dialogs}
    </TaskPlanningProvider>
  )
}
