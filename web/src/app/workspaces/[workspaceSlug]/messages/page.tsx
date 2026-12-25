import { Suspense } from 'react'
import { MessagesPageClient } from '@/components/messages/MessagesPageClient'

export default function WorkspaceMessagesPage() {
  return (
    <Suspense fallback={null}>
      <MessagesPageClient />
    </Suspense>
  )
}
