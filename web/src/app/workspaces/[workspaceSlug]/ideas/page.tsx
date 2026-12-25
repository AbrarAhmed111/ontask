import { Suspense } from 'react'
import { IdeasClient } from '@/components/ideas/IdeasClient'

export default function WorkspaceIdeasPage() {
  return (
    <Suspense fallback={null}>
      <IdeasClient />
    </Suspense>
  )
}
