import { Suspense } from 'react'
import { ProjectsPageClient } from '@/components/projects/ProjectsPageClient'

export default function WorkspaceProjectsPage() {
  return (
    <Suspense fallback={null}>
      <ProjectsPageClient />
    </Suspense>
  )
}
