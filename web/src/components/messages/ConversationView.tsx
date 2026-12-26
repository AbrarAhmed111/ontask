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
import { MessageThread } from '@/components/messages/MessageThread'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { useConversationPeople } from '@/hooks/useConversationPeople'
import type { Outcome } from '@/hooks/useProjects'
import { useTyping } from '@/hooks/useTyping'
import { feedKey } from '@/lib/messages/messageStore'
import {
  Conversation,
  Message,
  conversationTitle,
  hasClients,
  nameOf,
  seenLabel,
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
  const { me, store, actions, saved, people: known } = chat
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
      retry: message => store.retry(key, message),
      discard: message => store.discard(key, message.id),
    }),
    [actions, saved, store, id, canWrite, mayPin, onThread],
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

  const typingNames = typing.map(userId => nameOfId(userId).split(' ')[0])
  const typingLine =
    typingNames.length === 0
      ? ''
      : typingNames.length === 1
        ? `${typingNames[0]} is typing…`
        : typingNames.length === 2
          ? `${typingNames.join(' and ')} are typing…`
          : 'Several people are typing…'
  const seen = feed.messages
    ? seenLabel(conversation, [...feed.messages, ...feed.outgoing], me.id)
    : null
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
          conversation.isGeneral
            ? 'Everybody in the workspace can read what is written here. Clients can’t.'
            : conversation.kind === 'group'
              ? hasClients(conversation)
                ? 'Those in this group can read what is written here, its clients too.'
                : 'Only those in this group can read what is written here.'
              : 'Only the two of you can read what is written here.'
        }
        foot={
          seen && (
            <p className="px-4 pt-1 text-right text-[10px] text-muted">
              {seen}
            </p>
          )
        }
      />
      <p
        aria-live="polite"
        className={`h-4 shrink-0 truncate px-4 text-[10px] text-muted ${typingLine ? 'animate-pulse' : ''}`}
      >
        {typingLine}
      </p>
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
          className="absolute inset-0 z-20 flex flex-col bg-panel"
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
              <p className="truncate text-[10px] text-muted">{title}</p>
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
        <div className="pointer-events-none absolute inset-2 z-30 grid place-items-center rounded-2xl border-2 border-dashed border-[var(--ws-accent,#375b4b)] bg-panel/90 text-xs font-semibold text-ink">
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
