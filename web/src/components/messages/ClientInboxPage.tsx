'use client'

import Link from 'next/link'
import { ArrowLeft } from 'lucide-react'
import { WorkspacePageShell } from '@/components/layout/WorkspacePageShell'
import { ClientChat } from '@/components/messages/ClientChat'
import { InboxPage } from '@/components/messages/InboxPage'

export function ClientInboxPage({ projectId }: { projectId: string }) {
  return (
    <WorkspacePageShell>
      {({ user }) => (
        <ClientChat projectId={projectId} user={user}>
          <Link
            href={`/projects/${projectId}`}
            className="mb-4 inline-flex items-center gap-1.5 text-xs font-semibold text-muted transition hover:text-ink"
          >
            <ArrowLeft size={13} /> Back to the project
          </Link>
          <InboxPage className="h-[calc(100dvh-12rem)]" />
        </ClientChat>
      )}
    </WorkspacePageShell>
  )
}
