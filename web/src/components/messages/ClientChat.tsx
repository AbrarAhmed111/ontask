'use client'

import { ReactNode, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { MessagesSquare } from 'lucide-react'
import { ChatProvider, useChatContext } from '@/components/messages/ChatContext'
import { ChatLauncher } from '@/components/messages/ChatLauncher'
import { ThemeScope } from '@/components/ui/PortalTheme'
import type { AuthUser } from '@/hooks/useAuth'
import { unreadConversations } from '@/lib/messages/messages'
import { createClient } from '@/lib/supabase/client'
import { getWorkspaceTheme, workspaceThemeVars } from '@/lib/workspaceThemes'

type ClientWorkspace = {
  workspace_id: string
  accent: string
}

// The chat of a client, around the pages of the project they follow. They are in
// no workspace: the database tells them which one it is, whom of it they may
// write to, and nothing else about it.
export function ClientChat({
  projectId,
  user,
  children,
}: {
  projectId: string
  user: AuthUser
  children: ReactNode
}) {
  const [workspace, setWorkspace] = useState<ClientWorkspace | null>(null)
  useEffect(() => {
    let cancelled = false
    void createClient()
      .rpc('client_chat_workspace', { p_project_id: projectId })
      .then(({ data }) => {
        const row = (data as ClientWorkspace[] | null)?.[0]
        if (!cancelled && row) setWorkspace(row)
      })
    return () => {
      cancelled = true
    }
  }, [projectId])
  const accent = workspace?.accent
  const vars = useMemo(
    () => workspaceThemeVars(getWorkspaceTheme(accent)),
    [accent],
  )

  return (
    <ChatProvider
      workspaceId={workspace?.workspace_id ?? ''}
      userId={user.id}
      userName={user.fullName || user.email || ''}
      isClient
      inboxPath={`/projects/${projectId}/messages`}
    >
      <ThemeScope vars={vars}>
        {children}
        <ChatLauncher />
      </ThemeScope>
    </ChatProvider>
  )
}

export function ClientInboxLink() {
  const chat = useChatContext()
  if (!chat?.workspaceId) return null
  const waiting = unreadConversations(chat.conversations)
  return (
    <Link
      href={chat.inboxPath}
      className="ml-auto inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
    >
      <MessagesSquare size={14} /> Messages
      {waiting > 0 && (
        <span className="grid h-4 min-w-4 place-items-center rounded-full bg-coral px-1 text-[10px] font-bold text-on-accent">
          {waiting}
          <span className="sr-only"> unread</span>
        </span>
      )}
    </Link>
  )
}
