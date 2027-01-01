'use client'

import type { RefObject } from 'react'
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  LucideIcon,
  Pin,
  PinOff,
} from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import { ActionSheet } from '@/components/ui/ActionSheet'
import { useIsPhone } from '@/hooks/useIsPhone'
import { Conversation, conversationTitle } from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

type ConversationAction = {
  id: 'read' | 'pin' | 'mute' | 'archive'
  label: string
  Icon: LucideIcon
  run: () => void
}

// What can be done with a conversation without opening it.
export function useConversationActions({
  id,
  unread,
  lastMessageAt,
  pinned,
  muted,
  archived,
}: Conversation): ConversationAction[] {
  const { actions } = useChatHere()
  const set = (
    preferences: Parameters<typeof actions.setPreferences>[1],
  ): void =>
    void actions.setPreferences(id, preferences).then(result => {
      if (!result.success) showErrorToast(result.error)
    })
  return [
    ...(unread > 0 && lastMessageAt
      ? [
          {
            id: 'read' as const,
            label: 'Mark as read',
            Icon: CheckCheck,
            run: () => void actions.markRead(id, lastMessageAt),
          },
        ]
      : []),
    {
      id: 'pin',
      label: pinned ? 'Unpin' : 'Pin',
      Icon: pinned ? PinOff : Pin,
      run: () => set({ pinned: !pinned }),
    },
    {
      id: 'mute',
      label: muted ? 'Unmute' : 'Mute',
      Icon: muted ? Bell : BellOff,
      run: () => set({ notify: muted ? 'all' : 'none' }),
    },
    {
      id: 'archive',
      label: archived ? 'Move out of the archive' : 'Archive',
      Icon: archived ? ArchiveRestore : Archive,
      run: () => set({ archived: !archived }),
    },
  ]
}

export function ConversationMenu({
  conversation,
  anchor,
  onClose,
}: {
  conversation: Conversation
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const items = useConversationActions(conversation)
  const { me } = useChatHere()
  const isPhone = useIsPhone()
  if (isPhone)
    return (
      <ActionSheet
        title={conversationTitle(conversation, me.id)}
        actions={items.map(({ label, Icon, run }) => ({
          label,
          icon: <Icon size={20} />,
          run,
        }))}
        onClose={onClose}
      />
    )
  return (
    <FloatingPanel anchor={anchor} onClose={onClose} className="w-52">
      <div role="menu" className="p-1">
        {items.map(({ id, label, Icon, run }) => (
          <button
            key={id}
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              run()
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition hover:bg-slate-100"
          >
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
    </FloatingPanel>
  )
}
