'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import type { Outcome } from '@/hooks/useProjects'
import { accessErrorMessage } from '@/lib/access'
import {
  Conversation,
  ConversationRow,
  rowToConversation,
} from '@/lib/messages/messages'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

type Failure = { code?: string; message?: string } | null

// What the database says in words meant for people, else the fallback.
const wording = (error: Failure, fallback: string) =>
  error?.code === '22023' && error.message
    ? error.message
    : accessErrorMessage(error, fallback)

// This person's conversations in a workspace, the latest first. Nothing of them
// is kept on the device: they are nobody else's business, and a shared computer
// would keep them.
export function useConversations(workspaceId: string, userId: string) {
  const [state, setState] = useState<{
    key: string
    conversations: Conversation[]
  } | null>(null)
  const [failed, setFailed] = useState(false)
  const key = workspaceId && userId ? `${userId}|${workspaceId}` : ''
  const reload = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    if (!key) return
    let cancelled = false
    const supabase = createClient()
    let latest = 0
    const load = async () => {
      const request = ++latest
      const { data, error } = await supabase.rpc('list_conversations', {
        p_workspace_id: workspaceId,
      })
      if (cancelled || request !== latest) return
      setFailed(Boolean(error))
      if (error) return
      setState({
        key,
        conversations: ((data ?? []) as ConversationRow[]).map(
          rowToConversation,
        ),
      })
    }
    reload.current = load
    void load()

    const refresh = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const stopResync = onResync(() => refresh.run())
    const filter = `workspace_id=eq.${workspaceId}`
    const channel = supabase
      .channel(`conversations-${workspaceId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations', filter },
        () => refresh.run(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversation_members', filter },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`conversations-${workspaceId}`))

    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [key, workspaceId])

  const current = state?.key === key ? state.conversations : null

  const call = useCallback(
    async (
      name: string,
      args: Record<string, unknown>,
      fallback: string,
    ): Promise<Outcome> => {
      const { error } = await createClient().rpc(name, args)
      if (error) return { success: false, error: wording(error, fallback) }
      await reload.current()
      return { success: true }
    },
    [],
  )

  // Answers with the conversation's id.
  const start = useCallback(
    async (
      people: string[],
      groupName: string | null,
    ): Promise<
      { success: true; id: string } | { success: false; error: string }
    > => {
      const { data, error } = await (groupName === null
        ? createClient().rpc('start_direct_conversation', {
            p_workspace_id: workspaceId,
            p_user_id: people[0],
          })
        : createClient().rpc('start_group_conversation', {
            p_workspace_id: workspaceId,
            p_name: groupName,
            p_user_ids: people,
          }))
      if (error || !data)
        return {
          success: false,
          error: wording(error, "Couldn't start the conversation."),
        }
      await reload.current()
      return { success: true, id: data as string }
    },
    [workspaceId],
  )

  const markRead = useCallback(async (id: string, until: string) => {
    // The number goes at once; the server's answer follows over realtime.
    setState(
      previous =>
        previous && {
          ...previous,
          conversations: previous.conversations.map(c =>
            c.id === id && c.unread > 0 ? { ...c, unread: 0 } : c,
          ),
        },
    )
    await createClient().rpc('mark_conversation_read', {
      p_conversation_id: id,
      p_until: until,
    })
  }, [])

  const setMuted = useCallback(
    (id: string, muted: boolean) =>
      call(
        'mute_conversation',
        { p_conversation_id: id, p_muted: muted },
        "Couldn't change that.",
      ),
    [call],
  )
  const rename = useCallback(
    (id: string, name: string) =>
      call(
        'rename_conversation',
        { p_conversation_id: id, p_name: name },
        "Couldn't rename the group.",
      ),
    [call],
  )
  const addPeople = useCallback(
    (id: string, userIds: string[]) =>
      call(
        'add_to_conversation',
        { p_conversation_id: id, p_user_ids: userIds },
        "Couldn't add them.",
      ),
    [call],
  )
  const removePerson = useCallback(
    (id: string, userId: string) =>
      call(
        'remove_from_conversation',
        { p_conversation_id: id, p_user_id: userId },
        "Couldn't do that.",
      ),
    [call],
  )

  return {
    conversations: current ?? [],
    ready: current !== null || failed,
    failed: failed && current === null,
    outdated: failed && current !== null,
    start,
    markRead,
    setMuted,
    rename,
    addPeople,
    removePerson,
  }
}
