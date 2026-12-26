'use client'

import { useEffect, useMemo, useState } from 'react'
import {
  Conversation,
  ConversationPerson,
  PersonRow,
  rowToPerson,
} from '@/lib/messages/messages'
import { createClient } from '@/lib/supabase/client'

// Everybody in a conversation. The list of conversations has only the first 30
// of a large group, so the others are read when it is opened.
export function useConversationPeople(conversation: Conversation) {
  const { id, people, peopleCount } = conversation
  const [all, setAll] = useState<{
    id: string
    people: ConversationPerson[]
  } | null>(null)
  const isPartial = people.length < peopleCount

  useEffect(() => {
    if (!isPartial) return
    let cancelled = false
    void createClient()
      .rpc('conversation_people', { p_conversation_id: id })
      .then(({ data, error }) => {
        if (!cancelled && !error)
          setAll({ id, people: ((data ?? []) as PersonRow[]).map(rowToPerson) })
      })
    return () => {
      cancelled = true
    }
  }, [id, isPartial, peopleCount])

  return useMemo(() => {
    const list = isPartial && all?.id === id ? all.people : people
    return { list, byId: new Map(list.map(p => [p.userId, p])) }
  }, [isPartial, all, id, people])
}
