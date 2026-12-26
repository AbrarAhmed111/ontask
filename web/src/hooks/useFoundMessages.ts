'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Message, MessageRow, rowToMessage } from '@/lib/messages/messages'
import { createClient } from '@/lib/supabase/client'

export type FoundKind =
  'mentions' | 'saved' | 'pinned' | 'files' | 'media' | 'links'

export type MessageQuery = {
  workspaceId: string
  conversationId?: string | null
  text?: string
  kind?: FoundKind
  authorId?: string | null
}

const PAGE = 30
const TYPING_MS = 250

// Messages by what is in them, the newest first. The database looks only in the
// conversations this person is in. Null asks for nothing.
export function useFoundMessages(query: MessageQuery | null, version = 0) {
  const [found, setFound] = useState<Message[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [hasMore, setHasMore] = useState(false)
  const latest = useRef(0)
  const key = query ? JSON.stringify(query) : null

  const load = useCallback(
    async (before: Message | null) => {
      if (!key) return
      const request = ++latest.current
      const wanted = JSON.parse(key) as MessageQuery
      const { data, error } = await createClient()
        .rpc('find_messages', {
          p_workspace_id: wanted.workspaceId,
          p_conversation_id: wanted.conversationId ?? null,
          p_query: wanted.text?.trim() || null,
          p_kind: wanted.kind ?? null,
          p_author_id: wanted.authorId ?? null,
          p_before: before?.createdAt ?? null,
          p_limit: PAGE,
        })
        .then(
          result => result,
          () => ({ data: null, error: { message: 'network' } }),
        )
      if (request !== latest.current) return
      setFailed(Boolean(error))
      if (error) return
      const page = ((data ?? []) as MessageRow[]).map(rowToMessage)
      setHasMore(page.length === PAGE)
      setFound(current => (before ? [...(current ?? []), ...page] : page))
    },
    [key],
  )

  const isTyped = Boolean(query?.text)
  useEffect(() => {
    if (!key) {
      latest.current++
      setFound(null)
      setFailed(false)
      return
    }
    const timer = setTimeout(() => void load(null), isTyped ? TYPING_MS : 0)
    return () => clearTimeout(timer)
  }, [key, load, isTyped, version])

  const last = found?.at(-1)
  return {
    found,
    failed,
    hasMore,
    showMore: () => last && void load(last),
  }
}
