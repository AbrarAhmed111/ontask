'use client'

import { ReactNode } from 'react'
import {
  ArrowLeft,
  BellOff,
  ChevronLeft,
  PanelRight,
  Search,
} from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import { ConversationFace } from '@/components/messages/ConversationFace'
import {
  Conversation,
  conversationTitle,
  hasClients,
  otherPerson,
} from '@/lib/messages/messages'
import { PersonButton } from '@/components/profile/ProfileContext'
import { presenceOf, presenceText } from '@/lib/messages/presence'

export const headerButton =
  'grid h-8 w-8 shrink-0 place-items-center rounded-lg text-muted max-sm:h-11 max-sm:w-11 max-sm:[&>svg]:h-[22px] max-sm:[&>svg]:w-[22px] transition hover:bg-slate-100 hover:text-ink aria-pressed:bg-[var(--ws-accent-soft,#e9f0ec)] aria-pressed:text-[var(--ws-accent,#375b4b)]'

// Who is on the other side and whether they are there, or how many are in it.
export function useConversationLine(conversation: Conversation): string {
  const { presence, me } = useChatHere()
  if (conversation.kind === 'group') {
    const online = conversation.people.filter(
      p =>
        p.userId !== me.id &&
        presenceOf(presence.rows.get(p.userId), presence.now) !== 'offline',
    ).length
    return [
      `${conversation.peopleCount} ${conversation.peopleCount === 1 ? 'person' : 'people'}`,
      online > 0 && `${online} online`,
      hasClients(conversation) && 'with clients',
    ]
      .filter(Boolean)
      .join(' · ')
  }
  const other = otherPerson(conversation, me.id)
  if (!other?.kind) return 'Not in this workspace any more'
  return [
    presenceText(presence.rows.get(other.userId), presence.now),
    other.kind === 'client' && 'Client',
  ]
    .filter(Boolean)
    .join(' · ')
}

export function ConversationHeader({
  conversation,
  isSearching,
  hasDetails,
  onBack,
  onSearch,
  onDetails,
  children,
}: {
  conversation: Conversation
  isSearching: boolean
  hasDetails: boolean
  onBack: () => void
  onSearch: () => void
  onDetails: () => void
  children?: ReactNode
}) {
  const { me } = useChatHere()
  const line = useConversationLine(conversation)
  const other =
    conversation.kind === 'direct'
      ? otherPerson(conversation, me.id)
      : undefined
  const title = conversationTitle(conversation, me.id)
  return (
    <header className="flex items-center gap-3 border-b border-line px-4 py-3 max-sm:gap-2 max-sm:px-2 max-sm:py-1.5">
      <button
        type="button"
        aria-label="All conversations"
        onClick={onBack}
        className={`-ml-2 max-sm:-mr-1 max-sm:ml-0 max-sm:text-[var(--ws-accent,#375b4b)] lg:hidden ${headerButton}`}
      >
        <ChevronLeft className="!h-7 !w-7 sm:hidden" />
        <ArrowLeft size={16} className="max-sm:hidden" />
      </button>
      <PersonButton
        userId={other?.userId}
        name={title}
        className="shrink-0 rounded-full"
      >
        <ConversationFace
          conversation={conversation}
          className="block h-9 w-9 text-xs"
        />
      </PersonButton>
      <div className="min-w-0 flex-1">
        <h2 className="flex items-center gap-1.5 text-sm max-sm:text-[17px] font-bold text-ink">
          <PersonButton
            userId={other?.userId}
            name={title}
            className="truncate"
          >
            {title}
          </PersonButton>
          {conversation.muted && (
            <BellOff
              size={12}
              aria-label="Muted"
              className="shrink-0 text-muted"
            />
          )}
        </h2>
        <p className="truncate text-detail text-muted">{line}</p>
      </div>
      {children}
      <button
        type="button"
        aria-label="Search in this conversation"
        title="Search in this conversation"
        aria-pressed={isSearching}
        onClick={onSearch}
        className={headerButton}
      >
        <Search size={15} />
      </button>
      <button
        type="button"
        aria-label="Details"
        title="Details"
        aria-pressed={hasDetails}
        onClick={onDetails}
        className={headerButton}
      >
        <PanelRight size={15} />
      </button>
    </header>
  )
}
