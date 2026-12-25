'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { Outcome } from '@/hooks/useProjects'
import { accessErrorMessage } from '@/lib/access'
import { Message, MessageRow, rowToMessage } from '@/lib/messages/messages'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

const PAGE = 50

// The messages of one conversation, oldest first: the last 50, and 50 more at a
// time. Mount it anew (`key`) for another conversation.
export function useMessages(
  conversationId: string,
  me: { id: string; name: string },
) {
  const [loaded, setLoaded] = useState<Message[] | null>(null)
  const [hasOlder, setHasOlder] = useState(false)
  const [failed, setFailed] = useState(false)
  const [limit, setLimit] = useState(PAGE)
  // Written here and not yet seen in an answer from the server.
  const [outgoing, setOutgoing] = useState<Message[]>([])
  const reload = useRef<() => Promise<void>>(async () => {})
  // One after the other, so that they arrive in the order they were written.
  const queue = useRef<Promise<void>>(Promise.resolve())

  useEffect(() => {
    let cancelled = false
    const supabase = createClient()
    let latest = 0
    const load = async () => {
      const request = ++latest
      const { data, error } = await supabase
        .from('messages')
        .select(
          'id, author_id, author_name, kind, body, created_at, edited_at, deleted_at',
        )
        .eq('conversation_id', conversationId)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .limit(limit + 1)
      if (cancelled || request !== latest) return
      setFailed(Boolean(error))
      if (error) return
      const rows = ((data ?? []) as MessageRow[]).map(rowToMessage)
      const arrived = new Set(rows.map(message => message.id))
      setHasOlder(rows.length > limit)
      setLoaded(rows.slice(0, limit).reverse())
      setOutgoing(current => {
        const waiting = current.filter(message => !arrived.has(message.id))
        return waiting.length === current.length ? current : waiting
      })
    }
    reload.current = load
    void load()

    const refresh = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const stopResync = onResync(() => refresh.run())
    const channel = supabase
      .channel(`messages-${conversationId}`)
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'messages',
          filter: `conversation_id=eq.${conversationId}`,
        },
        () => refresh.run(),
      )
      .subscribe(trackChannelStatus(`messages-${conversationId}`))

    return () => {
      cancelled = true
      refresh.cancel()
      stopResync()
      void supabase.removeChannel(channel)
    }
  }, [conversationId, limit])

  const deliver = useCallback(
    (id: string, body: string) => {
      queue.current = queue.current.then(async () => {
        const { error } = await createClient()
          .from('messages')
          .insert({ id, conversation_id: conversationId, body })
          .then(
            result => result,
            () => ({ error: { code: '', message: 'network' } }),
          )
        // It got there before the connection broke.
        const arrived = !error || error.code === '23505'
        if (arrived) await reload.current()
        else
          setOutgoing(current =>
            current.map(message =>
              message.id === id ? { ...message, state: 'failed' } : message,
            ),
          )
      })
      return queue.current
    },
    [conversationId],
  )

  const send = useCallback(
    (text: string) => {
      const body = text.trim()
      if (!body) return
      const id = crypto.randomUUID()
      setOutgoing(current => [
        ...current,
        {
          id,
          authorId: me.id,
          authorName: me.name,
          kind: 'text',
          body,
          createdAt: new Date().toISOString(),
          editedAt: null,
          deletedAt: null,
          state: 'sending',
        },
      ])
      void deliver(id, body)
    },
    [deliver, me.id, me.name],
  )

  const retry = useCallback(
    (message: Message) => {
      setOutgoing(current =>
        current.map(m =>
          m.id === message.id ? { ...m, state: 'sending' } : m,
        ),
      )
      void deliver(message.id, message.body)
    },
    [deliver],
  )

  const discard = useCallback(
    (id: string) => setOutgoing(current => current.filter(m => m.id !== id)),
    [],
  )

  const change = async (
    name: 'edit_message' | 'delete_message',
    args: Record<string, unknown>,
    fallback: string,
  ): Promise<Outcome> => {
    const { error } = await createClient().rpc(name, args)
    if (error)
      return { success: false, error: accessErrorMessage(error, fallback) }
    await reload.current()
    return { success: true }
  }

  const messages = useMemo(
    () => [...(loaded ?? []), ...outgoing],
    [loaded, outgoing],
  )

  return {
    messages,
    // How far the server's part goes: what may be marked as read.
    newest: loaded?.at(-1)?.createdAt ?? null,
    ready: loaded !== null || failed,
    failed: failed && loaded === null,
    hasOlder,
    showOlder: () => setLimit(current => current + PAGE),
    send,
    retry,
    discard,
    edit: (id: string, body: string) =>
      change(
        'edit_message',
        { p_message_id: id, p_body: body },
        "Couldn't change the message.",
      ),
    remove: (id: string) =>
      change(
        'delete_message',
        { p_message_id: id },
        "Couldn't delete the message.",
      ),
  }
}
