'use client'

import { ComponentProps } from 'react'
import { useChatHere } from '@/components/messages/ChatContext'
import { MessageItem } from '@/components/messages/MessageItem'
import { MessageList } from '@/components/messages/MessageList'
import { Skeleton } from '@/components/ui/Skeleton'
import { Message, receiptOf } from '@/lib/messages/messages'

type ListProps = ComponentProps<typeof MessageList>

// The message a thread is about, and what was answered to it.
export function MessageThread({
  root,
  feedKeyOfThread,
  ...props
}: Omit<ListProps, 'feedKey' | 'empty'> & {
  // Undefined: not known yet. Null: out of reach.
  root: Message | null | undefined
  feedKeyOfThread: string
}) {
  const { me, saved, store, presence } = useChatHere()
  const { conversation, people, nameOfId, actions, compact } = props
  return (
    <>
      <div className="max-h-[40%] shrink-0 overflow-y-auto border-b border-line py-3">
        {root ? (
          <ul>
            <MessageItem
              line={{
                message: { ...root, replyCount: 0 },
                day: null,
                isFirstNew: false,
                startsGroup: true,
              }}
              people={people}
              nameOfId={nameOfId}
              me={me}
              quoted={
                root.replyToId
                  ? store.find(conversation.id, root.replyToId)
                  : null
              }
              receipt={receiptOf(conversation, root, me.id, presence)}
              isSaved={saved.has(root.id)}
              isHighlighted={false}
              mayRemoveAny={
                conversation.kind === 'group' && conversation.isAdmin
              }
              compact={compact}
              // Quoting it in its own thread would say nothing.
              actions={{ jumpTo: () => {}, ...actions, reply: undefined }}
            />
          </ul>
        ) : root === null ? (
          <p className="px-4 text-xs text-muted">
            The message is not there any more.
          </p>
        ) : (
          <Skeleton className="mx-4 h-8 w-2/3" />
        )}
      </div>
      <MessageList
        {...props}
        feedKey={feedKeyOfThread}
        empty="No replies yet."
      />
    </>
  )
}
