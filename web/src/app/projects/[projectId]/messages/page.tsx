import { Suspense } from 'react'
import { ClientInboxPage } from '@/components/messages/ClientInboxPage'

// The conversations of a client. Next to their project and outside /workspaces,
// because a client is in none.
export default async function ProjectMessagesPage({
  params,
}: {
  params: Promise<{ projectId: string }>
}) {
  const { projectId } = await params
  return (
    <Suspense fallback={null}>
      <ClientInboxPage key={projectId} projectId={projectId} />
    </Suspense>
  )
}
