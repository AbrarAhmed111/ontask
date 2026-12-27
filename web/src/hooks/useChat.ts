'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChatPresence } from '@/hooks/useChatPresence'
import type { Outcome } from '@/hooks/useProjects'
import { accessErrorMessage } from '@/lib/access'
import {
  MemberRow,
  withConversationChange,
  withMemberChange,
  withMessage,
} from '@/lib/messages/liveList'
import { primeEventSound } from '@/lib/eventAlerts'
import { ringForMessage } from '@/lib/messages/chatSound'
import { CHAT_BUCKET } from '@/lib/messages/files'
import { forgetFileUrls } from '@/lib/messages/fileUrls'
import { releaseHolds } from '@/lib/messages/hold'
import { MessageStore } from '@/lib/messages/messageStore'
import {
  Conversation,
  ConversationRow,
  Message,
  MessageRow,
  Notify,
  PersonKind,
  rowToConversation,
  rowToMessage,
} from '@/lib/messages/messages'
import { isBeingRead } from '@/lib/messages/openConversation'
import { REALTIME_COALESCE_MS, coalesce } from '@/lib/realtime/coalesce'
import { trackChannelStatus } from '@/lib/realtime/connectionStatus'
import { onResync } from '@/lib/realtime/onResync'
import { createClient } from '@/lib/supabase/client'

type Failure = { code?: string; message?: string } | null

// What the database says in words meant for people, else the fallback.
export const chatErrorMessage = (error: Failure, fallback: string) =>
  error?.code === '22023' && error.message
    ? error.message
    : accessErrorMessage(error, fallback)

// Somebody the signed-in person may write to.
export type ChatPerson = {
  userId: string
  fullName: string | null
  email: string | null
  avatarUrl: string | null
  kind: PersonKind
  // The projects that connect a client and a member.
  projects: string[]
}

type ChatPersonRow = {
  user_id: string
  full_name: string | null
  email: string | null
  avatar_url: string | null
  kind: PersonKind
  projects: string[] | null
}

type State = {
  key: string
  conversations: Conversation[] | null
  people: ChatPerson[]
}

const NONE: ReadonlySet<string> = new Set()

// Everything about somebody's chat in one workspace, for the Inbox and the
// floating windows alike: one list, one subscription, one store of messages.
// Nothing of it is kept on the device: it is nobody else's business, and a
// shared computer would keep it. Works for members and for clients; the database
// decides what each of them gets.
export function useChat(workspaceId: string, me: { id: string; name: string }) {
  const { id: userId, name } = me
  const key = workspaceId && userId ? `${userId}|${workspaceId}` : ''
  const [state, setState] = useState<State | null>(null)
  const [failed, setFailed] = useState(false)
  const [saved, setSaved] = useState<ReadonlySet<string>>(NONE)
  const reload = useRef<() => Promise<void>>(async () => {})
  const ring = useRef<(message: Message) => void>(() => {})
  const presence = useChatPresence(userId, Boolean(key))

  const store = useMemo(
    () => new MessageStore(userId),
    // Another workspace or person starts with nothing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [key],
  )
  useEffect(() => {
    store.myName = name
  }, [store, name])

  // Nothing that was sent is lost with the page. A phone may end a page that is
  // out of sight without a word, so there everything goes at once; a browser
  // asks before it closes one that is still sending.
  useEffect(() => {
    if (!key) return
    const onHide = () => {
      if (document.visibilityState === 'hidden') releaseHolds()
    }
    const onLeave = (event: BeforeUnloadEvent) => {
      const wasWaiting = releaseHolds()
      if (wasWaiting || store.isSending()) event.preventDefault()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('beforeunload', onLeave)
    return () => {
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('beforeunload', onLeave)
    }
  }, [key, store])

  const change = useCallback(
    (apply: (list: Conversation[]) => Conversation[] | 'refetch') => {
      setState(previous => {
        if (!previous?.conversations || previous.key !== key) return previous
        const next = apply(previous.conversations)
        if (next === 'refetch') {
          void Promise.resolve().then(() => refresh.current())
          return previous
        }
        return next === previous.conversations
          ? previous
          : { ...previous, conversations: next }
      })
    },
    [key],
  )
  const refresh = useRef<() => void>(() => {})

  useEffect(() => {
    if (!key) return
    let cancelled = false
    store.start()
    const supabase = createClient()
    let latest = 0
    const load = async () => {
      const request = ++latest
      const { data, error } = await supabase
        .rpc('list_conversations', { p_workspace_id: workspaceId })
        .then(
          result => result,
          () => ({ data: null, error: { message: 'network' } }),
        )
      if (cancelled || request !== latest) return
      setFailed(Boolean(error))
      if (error) return
      const conversations = ((data ?? []) as ConversationRow[]).map(
        rowToConversation,
      )
      setState(previous => {
        const here = previous?.key === key ? previous : null
        for (const gone of here?.conversations ?? [])
          if (!conversations.some(c => c.id === gone.id)) store.drop(gone.id)
        return { key, conversations, people: here?.people ?? [] }
      })
    }
    const loadPeople = async () => {
      const { data, error } = await supabase.rpc('list_chat_people', {
        p_workspace_id: workspaceId,
      })
      if (cancelled || error) return
      const people = ((data ?? []) as ChatPersonRow[]).map(row => ({
        userId: row.user_id,
        fullName: row.full_name,
        email: row.email,
        avatarUrl: row.avatar_url,
        kind: row.kind,
        projects: row.projects ?? [],
      }))
      setState(previous => ({
        key,
        conversations: previous?.key === key ? previous.conversations : null,
        people,
      }))
    }
    const loadSaved = async () => {
      const { data } = await supabase
        .from('saved_messages')
        .select('message_id')
      if (!cancelled && data)
        setSaved(new Set(data.map(row => row.message_id as string)))
    }
    reload.current = load
    void load()
    void loadPeople()
    void loadSaved()

    const list = coalesce(() => void load(), REALTIME_COALESCE_MS)
    const everybody = coalesce(() => {
      void load()
      void loadPeople()
    }, REALTIME_COALESCE_MS)
    refresh.current = () => list.run()
    const stopResync = onResync(() => {
      everybody.run()
      store.refresh()
    })
    const filter = `workspace_id=eq.${workspaceId}`
    const channel = supabase
      .channel(`chat-${workspaceId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'messages', filter },
        payload => {
          const row = payload.new as MessageRow
          // A whole conversation is gone.
          if (!row?.id) return list.run()
          store.receive(row)
          const message = rowToMessage(row)
          const isNew = payload.eventType === 'INSERT'
          if (isNew) ring.current(message)
          change(current => withMessage(current, message, isNew, userId))
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversations', filter },
        payload => {
          const row = payload.new as Partial<ConversationRow>
          if (!row?.id) return list.run()
          change(current => withConversationChange(current, row))
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'conversation_members', filter },
        payload => {
          if (payload.eventType !== 'UPDATE') return everybody.run()
          change(current =>
            withMemberChange(current, payload.new as MemberRow, userId),
          )
        },
      )
      // Who is connected with whom.
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'project_clients', filter },
        () => everybody.run(),
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'project_members', filter },
        () => everybody.run(),
      )
      .subscribe(trackChannelStatus(`chat-${workspaceId}`))

    return () => {
      cancelled = true
      refresh.current = () => {}
      list.cancel()
      everybody.cancel()
      stopResync()
      store.dispose()
      forgetFileUrls()
      void supabase.removeChannel(channel)
    }
  }, [key, workspaceId, userId, store, change])

  const current = state?.key === key ? state : null
  useEffect(primeEventSound, [])
  // Whoever joins a group with this person was not theirs to see before.
  const circle = useMemo(
    () =>
      current?.conversations &&
      [
        ...new Set([
          ...(current.people ?? []).map(person => person.userId),
          ...current.conversations.flatMap(c => c.people.map(p => p.userId)),
        ]),
      ]
        .sort()
        .join(),
    [current?.conversations, current?.people],
  )
  const refreshPresence = presence.refresh
  useEffect(() => {
    if (circle) refreshPresence()
  }, [circle, refreshPresence])
  // A sound for what is meant for this person and not on screen.
  useEffect(() => {
    ring.current = message => {
      const conversation = current?.conversations?.find(
        c => c.id === message.conversationId,
      )
      const isMentioned =
        message.mentionsAll || message.mentions.includes(userId)
      if (
        conversation &&
        message.kind === 'text' &&
        message.authorId !== userId &&
        (conversation.notify === 'all'
          ? !message.threadRootId || isMentioned
          : conversation.notify === 'mentions' && isMentioned) &&
        !isBeingRead('conversation', message.conversationId)
      )
        ringForMessage(message)
    }
  }, [current, userId])

  const call = useCallback(
    async (
      rpc: string,
      args: Record<string, unknown>,
      fallback: string,
      { quietly = false } = {},
    ): Promise<Outcome> => {
      const { error } = await createClient()
        .rpc(rpc, args)
        .then(
          result => result,
          () => ({ error: { message: 'network' } }),
        )
      if (error)
        return { success: false, error: chatErrorMessage(error, fallback) }
      if (!quietly) await reload.current()
      return { success: true }
    },
    [],
  )

  const actions = useMemo(() => {
    type Started =
      { success: true; id: string } | { success: false; error: string }
    const started = async (
      rpc: string,
      args: Record<string, unknown>,
    ): Promise<Started> => {
      const { data, error } = await createClient()
        .rpc(rpc, { p_workspace_id: workspaceId, ...args })
        .then(
          result => result,
          () => ({ data: null, error: { message: 'network' } }),
        )
      if (error || !data)
        return {
          success: false,
          error: chatErrorMessage(error, "Couldn't start the conversation."),
        }
      await reload.current()
      return { success: true, id: data as string }
    }
    const inConversation = (
      rpc: string,
      fallback: string,
      id: string,
      args: Record<string, unknown> = {},
    ) => call(rpc, { p_conversation_id: id, ...args }, fallback)
    const onMessage = (
      rpc: string,
      fallback: string,
      message: Message,
      args: Record<string, unknown> = {},
    ) =>
      call(rpc, { p_message_id: message.id, ...args }, fallback, {
        quietly: true,
      })

    return {
      // After the list could not be loaded.
      reload: () => reload.current(),
      startDirect: (personId: string) =>
        started('start_direct_conversation', { p_user_id: personId }),
      startGroup: (groupName: string, people: string[], description = '') =>
        started('start_group_conversation', {
          p_name: groupName,
          p_user_ids: people,
          p_description: description,
        }),
      async markRead(id: string, until: string) {
        // The number goes at once.
        change(list =>
          list.map(c =>
            c.id === id && (c.unread > 0 || c.unreadMentions > 0)
              ? { ...c, unread: 0, unreadMentions: 0 }
              : c,
          ),
        )
        await call(
          'mark_conversation_read',
          { p_conversation_id: id, p_until: until },
          '',
          { quietly: true },
        )
      },
      markThreadRead: (id: string, rootId: string) =>
        call(
          'mark_thread_read',
          { p_conversation_id: id, p_thread_root_id: rootId },
          '',
          { quietly: true },
        ),
      setPreferences: async (
        id: string,
        preferences: { notify?: Notify; pinned?: boolean; archived?: boolean },
      ) => {
        // Shown at once; the list is read again either way.
        change(list =>
          list.map(c =>
            c.id === id
              ? {
                  ...c,
                  ...preferences,
                  ...(preferences.notify && {
                    muted: preferences.notify === 'none',
                  }),
                }
              : c,
          ),
        )
        const result = await inConversation(
          'set_conversation_preferences',
          "Couldn't change that.",
          id,
          {
            p_notify: preferences.notify ?? null,
            p_pinned: preferences.pinned ?? null,
            p_archived: preferences.archived ?? null,
          },
        )
        if (!result.success) await reload.current()
        return result
      },
      update: (
        id: string,
        changes: Partial<
          Record<
            | 'name'
            | 'description'
            | 'avatar_path'
            | 'posting'
            | 'adding'
            | 'editing',
            string | null
          >
        >,
      ) =>
        inConversation(
          'update_conversation',
          "Couldn't change the group.",
          id,
          {
            p_changes: changes,
          },
        ),
      addPeople: (id: string, people: string[]) =>
        inConversation('add_to_conversation', "Couldn't add them.", id, {
          p_user_ids: people,
        }),
      removePerson: (id: string, personId: string) =>
        inConversation('remove_from_conversation', "Couldn't do that.", id, {
          p_user_id: personId,
        }),
      setAdmin: (id: string, personId: string, isAdmin: boolean) =>
        inConversation('set_conversation_admin', "Couldn't change that.", id, {
          p_user_id: personId,
          p_on: isAdmin,
        }),
      block: (personId: string, isBlocked: boolean) =>
        call(
          'block_person',
          {
            p_workspace_id: workspaceId,
            p_user_id: personId,
            p_on: isBlocked,
          },
          "Couldn't change that.",
        ),
      edit: async (message: Message, body: string) => {
        const result = await onMessage(
          'edit_message',
          "Couldn't change the message.",
          message,
          { p_body: body },
        )
        if (result.success)
          store.patch(message, {
            body: body.trim(),
            editedAt: new Date().toISOString(),
          })
        return result
      },
      remove: async (message: Message) => {
        const result = await onMessage(
          'delete_message',
          "Couldn't delete the message.",
          message,
        )
        if (!result.success) return result
        store.patch(message, {
          body: '',
          files: [],
          reactions: {},
          pinnedAt: null,
          deletedAt: new Date().toISOString(),
        })
        // One's own files go too; nobody can read them any more either way.
        const paths = message.files
          .map(file => file.path)
          .filter(path => path.split('/')[2] === userId)
        if (paths.length > 0)
          void createClient().storage.from(CHAT_BUCKET).remove(paths)
        return result
      },
      react: async (message: Message, emoji: string) => {
        const people = message.reactions[emoji] ?? []
        const isOn = !people.includes(userId)
        const next = isOn
          ? [...people, userId]
          : people.filter(id => id !== userId)
        const { [emoji]: _, ...others } = message.reactions
        store.patch(message, {
          reactions:
            next.length > 0 ? { ...message.reactions, [emoji]: next } : others,
        })
        const result = await onMessage(
          'react_to_message',
          "Couldn't react to the message.",
          message,
          { p_emoji: emoji, p_on: isOn },
        )
        if (!result.success)
          store.patch(message, { reactions: message.reactions })
        return result
      },
      pin: async (message: Message, isPinned: boolean) => {
        const result = await onMessage(
          'pin_message',
          "Couldn't pin the message.",
          message,
          { p_on: isPinned },
        )
        if (result.success)
          store.patch(message, {
            pinnedAt: isPinned ? new Date().toISOString() : null,
          })
        return result
      },
      save: async (message: Message, isSaved: boolean) => {
        const set = (on: boolean) =>
          setSaved(previous => {
            const next = new Set(previous)
            if (on) next.add(message.id)
            else next.delete(message.id)
            return next
          })
        set(isSaved)
        const result = await onMessage(
          'save_message',
          "Couldn't save the message.",
          message,
          { p_on: isSaved },
        )
        if (!result.success) set(!isSaved)
        return result
      },
    }
  }, [workspaceId, userId, call, change, store])

  return useMemo(
    () => ({
      workspaceId,
      me: { id: userId, name },
      conversations: current?.conversations ?? [],
      people: current?.people ?? [],
      saved,
      ready: Boolean(current?.conversations) || failed,
      failed: failed && !current?.conversations,
      outdated: failed && Boolean(current?.conversations),
      presence,
      store,
      actions,
    }),
    [
      workspaceId,
      userId,
      name,
      current,
      saved,
      failed,
      presence,
      store,
      actions,
    ],
  )
}

export type Chat = ReturnType<typeof useChat>
