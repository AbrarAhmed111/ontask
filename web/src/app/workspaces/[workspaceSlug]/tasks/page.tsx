import { Suspense } from 'react'
import { TasksPageClient } from '@/components/planning/TasksPageClient'
import { WorkspaceOverviewProviders } from '@/components/workspaces/WorkspaceOverviewProviders'

// Every task of the workspace, on a board or a calendar. Its cards read the same things the
// overview's do (blockers, note counts, labels and filters, a link's "show me
// this task"), so it mounts the same providers.
export default function WorkspaceTasksPage() {
  return (
    <WorkspaceOverviewProviders>
      <Suspense fallback={null}>
        <TasksPageClient />
      </Suspense>
    </WorkspaceOverviewProviders>
  )
}
