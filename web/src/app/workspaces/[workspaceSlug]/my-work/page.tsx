import { Suspense } from 'react'
import { MyWorkClient } from '@/components/planning/MyWorkClient'

// Every open task the person is on, across every workspace. Only the Personal
// Workspace has it.
export default function MyWorkPage() {
  return (
    <Suspense fallback={null}>
      <MyWorkClient />
    </Suspense>
  )
}
