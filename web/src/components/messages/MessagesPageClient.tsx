'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { MessagesSquare, SquarePen } from 'lucide-react'
import { ConversationList } from '@/components/messages/ConversationList'
import { useMessagesContext } from '@/components/messages/MessagesContext'
import { NewConversationModal } from '@/components/messages/NewConversationModal'
import { Thread } from '@/components/messages/Thread'
import { personName } from '@/components/planning/PeopleOnTask'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Skeleton } from '@/components/ui/Skeleton'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import { showErrorToast } from '@/lib/toast'

// Which conversation is open is in the address (`?c=`), so a refresh, a link
// and the Back button on a phone all do what is expected of them.
// `?with=<person>` opens the one with that person, new or not.
const pathWith = (conversationId: string | null) =>
  `${window.location.pathname}${conversationId ? `?c=${conversationId}` : ''}`

export function MessagesPageClient() {
  const { user, members, onlineUserIds, isPersonal } = useWorkspaceDetail()
  const messages = useMessagesContext()
  const params = useSearchParams()
  const openId = params.get('c')
  const withUserId = params.get('with')
  const [composing, setComposing] = useState(false)
  const myName = personName(members.find(m => m.userId === user.id))
  const me = useMemo(() => ({ id: user.id, name: myName }), [user.id, myName])
  const others = members.filter(member => member.userId !== user.id)

  const open = useCallback(
    (id: string | null) => {
      if (id === openId) return
      const step = id && !openId ? 'pushState' : 'replaceState'
      window.history[step](null, '', pathWith(id))
    },
    [openId],
  )

  const ready = Boolean(messages?.ready)
  const start = messages?.start
  useEffect(() => {
    if (!withUserId || !ready || !start) return
    let cancelled = false
    void start([withUserId], null).then(result => {
      if (cancelled) return
      if (!result.success) showErrorToast(result.error)
      window.history.replaceState(
        null,
        '',
        pathWith(result.success ? result.id : null),
      )
    })
    return () => {
      cancelled = true
    }
  }, [withUserId, ready, start])

  if (isPersonal || !messages) return null
  const conversation = messages.conversations.find(c => c.id === openId)

  return (
    <div className="flex h-[calc(100dvh-13.75rem)] min-h-[24rem] overflow-hidden rounded-2xl border border-line bg-panel shadow-sm sm:h-[calc(100dvh-9.1rem)]">
      <aside
        className={`w-full min-w-0 flex-col border-line lg:flex lg:w-80 lg:shrink-0 lg:border-r ${openId ? 'hidden' : 'flex'}`}
      >
        <div className="flex items-center justify-between px-4 pb-3 pt-4">
          <h1 className="text-sm font-bold tracking-tight text-ink">
            Messages
          </h1>
          <button
            type="button"
            aria-label="New message"
            title="New message"
            disabled={others.length === 0}
            onClick={() => setComposing(true)}
            className="rounded-lg p-2 text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100 disabled:opacity-40"
          >
            <SquarePen size={16} />
          </button>
        </div>
        {(messages.failed || messages.outdated) && (
          <ErrorBanner className="mx-3 mb-2">
            {messages.failed
              ? 'Couldn’t load your conversations.'
              : 'Couldn’t refresh — you may be missing the latest messages.'}
          </ErrorBanner>
        )}
        {!messages.ready ? (
          <div className="space-y-2 px-3">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          <ConversationList
            conversations={messages.conversations}
            openId={openId}
            meId={user.id}
            onlineUserIds={onlineUserIds}
            onOpen={open}
          />
        )}
      </aside>

      {conversation ? (
        <Thread
          key={conversation.id}
          conversation={conversation}
          me={me}
          members={members}
          onlineUserIds={onlineUserIds}
          actions={messages}
          onBack={() => open(null)}
        />
      ) : (
        <div
          className={`flex-1 flex-col items-center justify-center gap-3 px-6 text-center lg:flex ${openId ? 'flex' : 'hidden'}`}
        >
          {openId && messages.ready ? (
            <>
              <p className="text-xs text-muted">
                This conversation isn’t there any more, or you are not in it.
              </p>
              <Button variant="secondary" onClick={() => open(null)}>
                All conversations
              </Button>
            </>
          ) : openId ? null : (
            <>
              <MessagesSquare size={24} className="text-sage" />
              <p className="max-w-xs text-xs leading-5 text-muted">
                {others.length > 0
                  ? 'Write to somebody in this workspace, or start a group. Only those in a conversation can read it.'
                  : 'There is nobody else in this workspace yet.'}
              </p>
              {others.length > 0 && (
                <Button onClick={() => setComposing(true)}>
                  <SquarePen size={14} /> New message
                </Button>
              )}
            </>
          )}
        </div>
      )}

      {composing && (
        <NewConversationModal
          people={others}
          onStart={messages.start}
          onStarted={id => {
            setComposing(false)
            open(id)
          }}
          onClose={() => setComposing(false)}
        />
      )}
    </div>
  )
}
