'use client'

import {
  DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import { ArrowLeft, Upload, X } from 'lucide-react'
import { useChatHere, useFeed } from '@/components/messages/ChatContext'
import { headerButton } from '@/components/messages/ConversationHeader'
import { ForwardModal } from '@/components/messages/ForwardModal'
import {
  ComposerHandle,
  MessageComposer,
} from '@/components/messages/MessageComposer'
import type { MessageActions } from '@/components/messages/MessageItem'
import {
  MessageList,
  MessageListHandle,
} from '@/components/messages/MessageList'
import { ConversationFace } from '@/components/messages/ConversationFace'
import { MessageStatus } from '@/components/messages/MessageStatus'
import { MessageThread } from '@/components/messages/MessageThread'
import { PinnedBar } from '@/components/messages/PinnedBar'
import { TypingLine } from '@/components/messages/TypingLine'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useConversationPeople } from '@/hooks/useConversationPeople'
import type { Outcome } from '@/hooks/useProjects'
import { useOpenPage } from '@/hooks/useOpenPage'
import { draftFromText, keepTaskDraft } from '@/lib/tasks/draft'
import { useTyping } from '@/hooks/useTyping'
import { feedKey } from '@/lib/messages/messageStore'
import {
  Conversation,
  Message,
  conversationTitle,
  hasClients,
  lastOwn,
  seenBy,
  seenLabel,
  nameOf,
  whyReadOnly,
} from '@/lib/messages/messages'
import { showConversation } from '@/lib/messages/openConversation'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

const tell = (result: Outcome) => {
  if (!result.success) showErrorToast(result.error)
  return result.success
}

export type JumpTarget = {
  id: string
  createdAt: string
  threadRootId: string | null
}

// The messages of a conversation and the field to write in: the same in the
// Inbox and in a floating window. Mount it anew (`key`) for another one.
export function ConversationView({
  conversation,
  compact = false,
  target,
  onTargetReached,
  threadId,
  onThread,
  autoFocus = false,
}: {
  conversation: Conversation
  compact?: boolean
  // A message to go to: from a search, a pin or a notification.
  target?: JumpTarget | null
  onTargetReached?: () => void
  // The first message of the thread that is open, over the conversation.
  threadId: string | null
  onThread: (messageId: string | null) => void
  autoFocus?: boolean
}) {
  const chat = useChatHere()
  const { me, store, actions, saved, people: known, inboxPath, isClient } = chat
  const openPage = useOpenPage()
  const [deleting, setDeleting] = useState<Message | null>(null)
  const [forwarding, setForwarding] = useState<Message | null>(null)
  const [isOver, setIsOver] = useState(false)
  const list = useRef<MessageListHandle>(null)
  const composer = useRef<ComposerHandle>(null)
  const threadList = useRef<MessageListHandle>(null)
  const threadComposer = useRef<ComposerHandle>(null)
  const people = useConversationPeople(conversation)
  const { typing, pulse, stop } = useTyping(conversation.id, me.id)
  const { id, canWrite } = conversation
  const title = conversationTitle(conversation, me.id)
  const feed = useFeed(id)

  useEffect(() => showConversation(id), [id])

  const nameOfId = useCallback(
    (userId: string) => {
      const person =
        people.byId.get(userId) ?? known.find(p => p.userId === userId)
      return person ? nameOf(person) : 'Former member'
    },
    [people, known],
  )

  const { markRead, markThreadRead } = actions
  const onSeen = useCallback(
    (newest: string) => void markRead(id, newest),
    [markRead, id],
  )
  const onThreadSeen = useCallback(() => {
    if (threadId) void markThreadRead(id, threadId)
  }, [markThreadRead, id, threadId])
  // What is waiting in a thread is read when the thread is opened.
  useEffect(onThreadSeen, [onThreadSeen])

  const mayPin =
    conversation.kind === 'direct' ? canWrite : conversation.canEdit
  const messageActions = useCallback(
    (key: string): Omit<MessageActions, 'jumpTo'> => ({
      edit: async (message, body) => tell(await actions.edit(message, body)),
      remove: setDeleting,
      react: (message, emoji) => void actions.react(message, emoji).then(tell),
      reply: canWrite
        ? message =>
            (key === id ? composer : threadComposer).current?.replyTo(
              message.id,
            )
        : undefined,
      openThread: key === id ? message => onThread(message.id) : undefined,
      forward: setForwarding,
      makeTask: isClient
        ? undefined
        : message => {
            keepTaskDraft(draftFromText(message.body))
            openPage(`${inboxPath.replace(/\/messages$/, '')}/tasks?new`)
          },
      pin: mayPin
        ? message => void actions.pin(message, !message.pinnedAt).then(tell)
        : undefined,
      save: message =>
        void actions.save(message, !saved.has(message.id)).then(tell),
      copy: message =>
        void navigator.clipboard.writeText(message.body).then(
          () => showSuccessToast('Copied.'),
          () => showErrorToast('Couldn’t copy the text.'),
        ),
      copyLink: message =>
        void navigator.clipboard
          .writeText(
            `${window.location.origin}${inboxPath}?c=${id}&m=${message.id}`,
          )
          .then(
            () => showSuccessToast('Link copied.'),
            () => showErrorToast('Couldn’t copy the link.'),
          ),
      cancel: message => {
        const taken = store.cancel(key, message.id)
        if (!taken) return showErrorToast('It was already sent.')
        const field = key === id ? composer : threadComposer
        field.current?.putBack({
          text: taken.body,
          files: taken.uploads ?? [],
          mentions: Object.fromEntries(
            taken.mentions.map(userId => [nameOfId(userId), userId]),
          ),
          replyToId: taken.replyToId,
        })
      },
      retry: message => store.retry(key, message),
      discard: message => store.discard(key, message.id),
    }),
    [
      actions,
      saved,
      store,
      id,
      canWrite,
      mayPin,
      onThread,
      inboxPath,
      isClient,
      openPage,
      nameOfId,
    ],
  )
  const mainActions = useMemo(() => messageActions(id), [messageActions, id])
  const threadKey = threadId ? feedKey(id, threadId) : null
  const threadActions = useMemo(
    () => (threadKey ? messageActions(threadKey) : null),
    [messageActions, threadKey],
  )

  // Once the messages are there.
  const isLoaded = Boolean(feed.messages)
  const threadLoaded = Boolean(useFeed(threadKey ?? '').messages)
  useEffect(() => {
    if (!target || !isLoaded) return
    if (target.threadRootId) {
      if (threadId !== target.threadRootId) return onThread(target.threadRootId)
      if (!threadLoaded) return
      threadList.current?.jumpTo(target)
    } else {
      if (threadId) return onThread(null)
      list.current?.jumpTo(target)
    }
    onTargetReached?.()
  }, [target, isLoaded, threadLoaded, threadId, onThread, onTargetReached])

  const remove = async () => {
    const message = deleting
    setDeleting(null)
    if (message) tell(await actions.remove(message))
  }

  // A file dragged from the desktop, anywhere over the conversation.
  const hasFiles = (event: DragEvent) =>
    canWrite && event.dataTransfer.types.includes('Files')
  const drop = (event: DragEvent) => {
    if (!hasFiles(event)) return
    event.preventDefault()
    setIsOver(false)
    const target = threadId ? threadComposer : composer
    target.current?.addFiles([...event.dataTransfer.files])
  }

  const openPinned = (message: Message) => {
    if (message.threadRootId) onThread(message.threadRootId)
    else list.current?.jumpTo(message)
  }
  // In a direct conversation the ticks say it all.
  const written = [...(feed.messages ?? []), ...feed.outgoing]
  const last = written.filter(m => m.kind === 'text').at(-1)
  const seen =
    conversation.kind === 'group' && seenLabel(conversation, written, me.id)
  const readOnly = whyReadOnly(conversation, me.id)
  const root = threadId ? store.find(id, threadId) : null

  const write = (key: string, rootId: string | null) => (
    <MessageComposer
      key={key}
      handle={rootId ? threadComposer : composer}
      draftKey={`${me.id}|${key}`}
      to={rootId ? 'this thread' : title}
      meId={me.id}
      people={people.list}
      isGroup={conversation.kind === 'group'}
      findMessage={messageId => store.find(key, messageId)}
      onSend={draft => {
        store.send(id, { ...draft, threadRootId: rootId })
        ;(rootId ? threadList : list).current?.toLatest()
      }}
      onTyping={pulse}
      onStopTyping={stop}
      onEditLast={() => {
        // One that has not gone yet comes back into the field.
        const waiting = store
          .feed(key)
          .outgoing.findLast(m => m.state === 'sending' && !m.isPosting)
        if (waiting) return messageActions(key).cancel(waiting)
        const last = lastOwn(store.feed(key).messages ?? [], me.id)
        if (last) (rootId ? threadList : list).current?.edit(last.id)
      }}
      autoFocus={autoFocus || Boolean(rootId)}
    />
  )

  return (
    <div
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      onDragEnter={event => {
        if (hasFiles(event)) setIsOver(true)
      }}
      onDragOver={event => {
        if (hasFiles(event)) event.preventDefault()
      }}
      onDragLeave={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setIsOver(false)
      }}
      onDrop={drop}
    >
      <PinnedBar conversationId={id} onOpen={openPinned} />
      <MessageList
        handle={list}
        feedKey={id}
        conversation={conversation}
        people={people.byId}
        nameOfId={nameOfId}
        actions={mainActions}
        compact={compact}
        onSeen={onSeen}
        empty={
          <div className="flex flex-col items-center gap-3 motion-safe:animate-[popIn_220ms_ease-out]">
            <ConversationFace
              conversation={conversation}
              className="h-14 w-14 text-lg"
            />
            <p className="text-sm font-bold text-ink">{title}</p>
            <p className="max-w-xs leading-5">
              {conversation.isGeneral
                ? 'Everybody in the workspace can read what is written here. Clients can’t.'
                : conversation.kind === 'group'
                  ? hasClients(conversation)
                    ? 'Those in this group can read what is written here, its clients too.'
                    : 'Only those in this group can read what is written here.'
                  : 'Only the two of you can read what is written here.'}
            </p>
            {canWrite && (
              <button
                type="button"
                onClick={() => store.send(id, { body: '👋' })}
                className="rounded-full border border-line bg-surface px-3.5 py-1.5 text-xs font-semibold text-ink transition hover:bg-slate-100 motion-safe:active:scale-95"
              >
                👋 Say hello
              </button>
            )}
          </div>
        }
        foot={
          seen &&
          last && (
            <MessageStatus
              label={seen}
              seenBy={seenBy(conversation, last, me.id)}
            />
          )
        }
      />
      <TypingLine
        people={typing.map(userId => ({
          userId,
          name: nameOfId(userId),
          avatarUrl: people.byId.get(userId)?.avatarUrl ?? null,
        }))}
      />
      {readOnly ? (
        <p className="border-t border-line px-4 py-4 text-center text-xs text-muted">
          {readOnly}
        </p>
      ) : (
        write(id, null)
      )}

      {threadId && threadKey && threadActions && (
        <section
          aria-label="Thread"
          className="absolute inset-0 z-20 flex flex-col bg-panel motion-safe:animate-[panelIn_200ms_ease-out]"
          onKeyDown={event => {
            if (event.key === 'Escape') onThread(null)
          }}
        >
          <header className="flex items-center gap-2 border-b border-line px-3 py-2">
            <button
              type="button"
              aria-label="Back to the conversation"
              onClick={() => onThread(null)}
              className={headerButton}
            >
              <ArrowLeft size={15} />
            </button>
            <div className="min-w-0 flex-1">
              <h3 className="text-xs font-bold text-ink">Thread</h3>
              <p className="truncate text-tiny text-muted">{title}</p>
            </div>
            <button
              type="button"
              aria-label="Close the thread"
              onClick={() => onThread(null)}
              className={headerButton}
            >
              <X size={15} />
            </button>
          </header>
          <MessageThread
            root={root}
            feedKeyOfThread={threadKey}
            conversation={conversation}
            people={people.byId}
            nameOfId={nameOfId}
            actions={threadActions}
            compact={compact}
            onSeen={onThreadSeen}
            handle={threadList}
          />
          {!readOnly && write(threadKey, threadId)}
        </section>
      )}

      {isOver && (
        <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-[var(--ws-accent,#375b4b)] bg-panel/90 text-xs font-semibold text-ink motion-safe:animate-[fadeIn_120ms_ease-out]">
          <span className="flex items-center gap-2">
            <Upload size={15} /> Drop to attach
          </span>
        </div>
      )}
      {deleting && (
        <ConfirmModal
          title="Delete this message?"
          message="Its text and files are gone for everybody. That can’t be undone."
          confirmLabel="Delete message"
          onConfirm={() => void remove()}
          onClose={() => setDeleting(null)}
        />
      )}
      {forwarding && (
        <ForwardModal
          message={forwarding}
          onClose={() => setForwarding(null)}
        />
      )}
    </div>
  )
}
