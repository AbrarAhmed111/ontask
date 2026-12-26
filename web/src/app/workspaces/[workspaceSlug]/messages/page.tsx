import { Suspense } from 'react'
import { InboxPage } from '@/components/messages/InboxPage'

export default function WorkspaceMessagesPage() {
  return (
    <Suspense fallback={null}>
      {/* What the header and the padding of a workspace page leave. */}
      <InboxPage className="h-[calc(100dvh-3rem-55px-env(safe-area-inset-top)-env(safe-area-inset-bottom))] sm:h-[calc(100dvh-9.1rem)]" />
    </Suspense>
  )
}
