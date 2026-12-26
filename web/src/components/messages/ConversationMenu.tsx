'use client'

import { ReactNode, RefObject } from 'react'
import {
  Archive,
  ArchiveRestore,
  Bell,
  BellOff,
  CheckCheck,
  Pin,
  PinOff,
} from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import type { Conversation } from '@/lib/messages/messages'
import { showErrorToast } from '@/lib/toast'

// What can be done with a conversation without opening it.
export function ConversationMenu({
  conversation: { id, unread, lastMessageAt, pinned, muted, archived },
  anchor,
  onClose,
}: {
  conversation: Conversation
  anchor: RefObject<HTMLElement | null>
  onClose: () => void
}) {
  const { actions } = useChatHere()
  const set = (
    preferences: Parameters<typeof actions.setPreferences>[1],
  ): void =>
    void actions.setPreferences(id, preferences).then(result => {
      if (!result.success) showErrorToast(result.error)
    })
  const items: { label: string; icon: ReactNode; run: () => void }[] = [
    ...(unread > 0 && lastMessageAt
      ? [
          {
            label: 'Mark as read',
            icon: <CheckCheck size={13} />,
            run: () => void actions.markRead(id, lastMessageAt),
          },
        ]
      : []),
    {
      label: pinned ? 'Unpin' : 'Pin',
      icon: pinned ? <PinOff size={13} /> : <Pin size={13} />,
      run: () => set({ pinned: !pinned }),
    },
    {
      label: muted ? 'Unmute' : 'Mute',
      icon: muted ? <Bell size={13} /> : <BellOff size={13} />,
      run: () => set({ notify: muted ? 'all' : 'none' }),
    },
    {
      label: archived ? 'Move out of the archive' : 'Archive',
      icon: archived ? <ArchiveRestore size={13} /> : <Archive size={13} />,
      run: () => set({ archived: !archived }),
    },
  ]
  return (
    <FloatingPanel anchor={anchor} onClose={onClose} className="w-52">
      <div role="menu" className="p-1">
        {items.map(({ label, icon, run }) => (
          <button
            key={label}
            type="button"
            role="menuitem"
            onClick={() => {
              onClose()
              run()
            }}
            className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs text-ink transition hover:bg-slate-100"
          >
            {icon} {label}
          </button>
        ))}
      </div>
    </FloatingPanel>
  )
}
