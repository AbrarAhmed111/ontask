'use client'

import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import type { AuthUser } from '@/hooks/useAuth'
import {
  ClientAccess,
  InvitationStatus,
  WorkspaceInvitation,
} from '@/types/workspace'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { accessErrorMessage } from '@/lib/access'
import { deleteRow } from '@/lib/supabase/deleteRow'

type InvitationRow = {
  id: string
  workspace_id: string
  invited_by: string
  invited_email: string
  invited_user_id: string | null
  // Absent until the team access migration is applied.
  role?: 'admin' | 'member' | 'client'
  // Absent until the projects migration is applied.
  project_id?: string | null
  client_access?: ClientAccess[] | null
  message: string | null
  status: InvitationStatus
  rejection_reason: string | null
  created_at: string
  responded_at: string | null
  expires_at: string
}

function rowToInvitation(row: InvitationRow): WorkspaceInvitation {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    workspaceName: null,
    invitedBy: row.invited_by,
    inviterName: null,
    invitedEmail: row.invited_email,
    invitedUserId: row.invited_user_id,
    role: row.role ?? 'member',
    projectId: row.project_id ?? null,
    clientAccess: row.client_access ?? [],
    message: row.message,
    status: row.status,
    rejectionReason: row.rejection_reason,
    createdAt: row.created_at,
    respondedAt: row.responded_at,
    expiresAt: row.expires_at,
  }
}

// Invitations sent FOR a given workspace: who's been invited, and what became
// of it. `invitations` are those to the workspace itself; `clientInvitations`
// are to one project only. Row-level security shows a Member who may not invite people only the
// pending ones.
export function useWorkspaceInvitations(
  workspaceId: string,
  user: AuthUser | null,
) {
  const userId = user?.id
  const [sent, setInvitations] = useState<WorkspaceInvitation[]>([])
  const [invitations, clientInvitations] = useMemo(
    () => [
      sent.filter(invitation => invitation.role !== 'client'),
      sent.filter(invitation => invitation.role === 'client'),
    ],
    [sent],
  )
  const [ready, setReady] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!userId || !workspaceId) {
      setReady(true)
      return
    }
    let cancelled = false
    setReady(false)
    const supabase = createClient()
    const load = () => {
      supabase
        .from('workspace_invitations')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('created_at', { ascending: false })
        .then(({ data, error: fetchError }) => {
          if (cancelled) return
          if (fetchError) {
            setError("Couldn't load invitations.")
            setReady(true)
            return
          }
          setError(null)
          setInvitations(((data ?? []) as InvitationRow[]).map(rowToInvitation))
          setReady(true)
        })
    }
    load()

    // Accepted, rejected or cancelled by the invitee while this page is open.
    const refresh = coalesce(load, REALTIME_COALESCE_MS)
    const channel = supabase
      .channel(`workspace-invitations-${workspaceId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'workspace_invitations',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        () => refresh.run(),
      )
      // One that was turned down or cancelled is out of sight for a Member, and
      // so is the change that made it so. The activity says it happened.
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'task_events',
          filter: `workspace_id=eq.${workspaceId}`,
        },
        payload => {
          const type = (payload.new as { event_type?: string }).event_type
          if (type?.startsWith('invitation_')) refresh.run()
        },
      )
      .subscribe(trackChannelStatus(`workspace-invitations-${workspaceId}`))
    const stopResync = onResync(() => refresh.run())

    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [userId, workspaceId])

  // `client` makes it an invitation to that project instead of the workspace.
  const inviteByEmail = async (
    email: string,
    message: string,
    role: 'admin' | 'member' = 'member',
    client?: { projectId: string; access: ClientAccess[] },
  ) => {
    if (!userId) return { success: false as const, error: 'Not signed in.' }
    const normalized = email.trim().toLowerCase()
    if (
      sent.some(
        inv =>
          inv.status === 'pending' &&
          (inv.projectId ?? null) === (client?.projectId ?? null) &&
          inv.invitedEmail.toLowerCase() === normalized,
      )
    ) {
      return {
        success: false as const,
        error: 'There is already a pending invitation for this email.',
      }
    }
    const supabase = createClient()
    const { data, error: insertError } = await supabase
      .from('workspace_invitations')
      .insert({
        workspace_id: workspaceId,
        invited_by: userId,
        invited_email: normalized,
        message: message.trim() || null,
        ...(role === 'admin' && { role }),
        ...(client && {
          role: 'client',
          project_id: client.projectId,
          client_access: client.access,
        }),
      })
      .select('*')
      .single()
    if (insertError || !data) {
      return {
        success: false as const,
        error: accessErrorMessage(
          insertError,
          insertError?.message ?? 'Failed to send invitation.',
        ),
      }
    }
    const invitation = rowToInvitation(data as InvitationRow)
    setInvitations(current => [invitation, ...current])
    // The invitation record itself is already created and surfaces in-app
    // regardless of what happens next, so a failed email doesn't fail this
    // whole call — but it IS awaited, so the caller can tell the user
    // truthfully whether the email actually went out.
    const emailSent = await fetch('/api/workspace-invitations/send-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invitationId: invitation.id }),
    })
      .then(res => res.ok)
      .catch(() => false)
    return { success: true as const, emailSent }
  }

  const cancelInvitation = async (invitationId: string) => {
    const supabase = createClient()
    const { data, error: updateError } = await supabase
      .from('workspace_invitations')
      .update({ status: 'cancelled' })
      .eq('id', invitationId)
      .eq('status', 'pending')
      .select('id')
    if (updateError || !data?.length) {
      return {
        success: false as const,
        error: updateError
          ? accessErrorMessage(updateError, updateError.message)
          : 'This invitation can no longer be cancelled.',
      }
    }
    setInvitations(current =>
      current.map(inv =>
        inv.id === invitationId ? { ...inv, status: 'cancelled' } : inv,
      ),
    )
    return { success: true as const }
  }

  // Clears invitation history (cancelled/rejected/expired) — RLS (0012)
  // rejects this for a still-'pending' row, so cancelling one always goes
  // through cancelInvitation above instead of straight to delete.
  const deleteInvitation = async (invitationId: string) => {
    const { problem } = await deleteRow(
      'workspace_invitations',
      invitationId,
      "Couldn't delete this record.",
    )
    if (problem) return { success: false as const, error: problem }
    setInvitations(current => current.filter(inv => inv.id !== invitationId))
    return { success: true as const }
  }

  return {
    invitations,
    clientInvitations,
    ready,
    error,
    inviteByEmail,
    cancelInvitation,
    deleteInvitation,
  }
}
