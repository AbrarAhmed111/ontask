'use client'

import {
  ReactNode,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useState,
} from 'react'
import { useTaskTemplates } from '@/hooks/useTaskTemplates'
import { useTaskViews } from '@/hooks/useTaskViews'
import { useWorkspaceLabels } from '@/hooks/useWorkspaceLabels'
import {
  NO_FILTERS,
  TaskFilters,
  applyFilters,
  canReorder,
  isFiltering,
  matchesFilters,
} from '@/lib/tasks/taskFilters'
import type { WorkspaceLabel, WorkspaceTask } from '@/types/workspace'

type TaskPlanningValue = {
  userId: string | undefined
  timeZone: string
  labels: ReturnType<typeof useWorkspaceLabels>
  // The labels the listed tasks can be filtered by: the workspace's own, unless
  // the list spans several workspaces.
  labelsToFilter: WorkspaceLabel[]
  views: ReturnType<typeof useTaskViews>
  templates: ReturnType<typeof useTaskTemplates>
  filters: TaskFilters
  setFilters: (filters: TaskFilters) => void
  // Some tasks may be hidden.
  filtering: boolean
  // The list is whole and in its shared order, so dragging means something.
  reorderable: boolean
  apply: (tasks: WorkspaceTask[]) => WorkspaceTask[]
  // Whether a task meets the filters itself, not through a parent or subtask.
  matches: (task: WorkspaceTask) => boolean
}

const TaskPlanningContext = createContext<TaskPlanningValue | null>(null)

// The overview's labels, saved views and the filter in use. One filter covers
// the queue and every Goal, so all the page's task lists read it from here.
// It lasts as long as the page; keeping one is what a saved view is for.
export function TaskPlanningProvider({
  workspaceId,
  userId,
  timeZone,
  labelsToFilter,
  children,
}: {
  workspaceId: string
  userId: string | undefined
  timeZone: string
  labelsToFilter?: WorkspaceLabel[]
  children: ReactNode
}) {
  const labels = useWorkspaceLabels(workspaceId, userId)
  const filterable = labelsToFilter ?? labels.labels
  const views = useTaskViews(workspaceId, userId)
  const templates = useTaskTemplates(workspaceId, userId)
  // Kept with the workspace it was chosen in: its people and labels mean
  // nothing in another one.
  const [chosen, setChosen] = useState({ workspaceId, filters: NO_FILTERS })
  const filters =
    chosen.workspaceId === workspaceId ? chosen.filters : NO_FILTERS
  const setFilters = useCallback(
    (next: TaskFilters) => setChosen({ workspaceId, filters: next }),
    [workspaceId],
  )
  const labelIds = useMemo(
    () => new Set(filterable.map(label => label.id)),
    [filterable],
  )
  const context = () => ({ userId, timeZone, now: Date.now(), labelIds })

  return (
    <TaskPlanningContext.Provider
      value={{
        userId,
        timeZone,
        labels,
        labelsToFilter: filterable,
        views,
        templates,
        filters,
        setFilters,
        filtering: isFiltering(filters),
        reorderable: canReorder(filters),
        apply: tasks => applyFilters(tasks, filters, context()),
        matches: task => matchesFilters(task, filters, context()),
      }}
    >
      {children}
    </TaskPlanningContext.Provider>
  )
}

// Null outside the overview.
export function useTaskPlanning(): TaskPlanningValue | null {
  return useContext(TaskPlanningContext)
}
