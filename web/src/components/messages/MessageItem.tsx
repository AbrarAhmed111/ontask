'use client'

import {
  KeyboardEvent,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  Bookmark,
  BookmarkCheck,
  Copy,
  CornerUpLeft,
  Forward,
  Link2,
  ListPlus,
  MessageSquareText,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  SmilePlus,
  Trash2,
  X,
} from 'lucide-react'
import { PersonFace } from '@/components/messages/ConversationFace'
import { EmojiPicker } from '@/components/messages/EmojiPicker'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import { LinkPreview } from '@/components/messages/LinkPreview'
import {
  LocalFiles,
  MessageAttachments,
} from '@/components/messages/MessageAttachments'
import { MessageBody } from '@/components/messages/MessageBody'
import { MessageReactions } from '@/components/messages/MessageReactions'
import { MessageTicks } from '@/components/messages/MessageTicks'
import { PersonButton } from '@/components/profile/ProfileContext'
import { ActionSheet, SheetAction } from '@/components/ui/ActionSheet'
import { Button } from '@/components/ui/Button'
import { useIsPhone } from '@/hooks/useIsPhone'
import { useTouchGestures } from '@/hooks/useTouchGestures'
import { QUICK_REACTIONS, emojiCount } from '@/lib/messages/emoji'
import { fileShape } from '@/lib/messages/files'
import { messagePreview } from '@/lib/messages/liveList'
import {
  ConversationPerson,
  MAX_MESSAGE,
  Message,
  Receipt,
  ThreadLine,
  clockTime,
  dayLabel,
  listTime,
} from '@/lib/messages/messages'

export type MessageActions = {
  edit: (message: Message, body: string) => Promise<boolean>
  remove: (message: Message) => void
  react: (message: Message, emoji: string) => void
  // Absent where it can't be done, such as in a conversation one may only read.
  reply?: (message: Message) => void
  openThread?: (message: Message) => void
  forward: (message: Message) => void
  // Absent for a client, who has no tasks here.
  makeTask?: (message: Message) => void
  pin?: (message: Message) => void
  save: (message: Message) => void
  copy: (message: Message) => void
  copyLink: (message: Message) => void
  // Takes back one that nobody has got yet.
  cancel: (message: Message) => void
  retry: (message: Message) => void
  discard: (message: Message) => void
  jumpTo: (message: Message) => void
}

const NewRule = () => (
  <div className="my-3 flex items-center gap-3 px-4 text-tiny font-semibold text-coral motion-safe:animate-[fadeIn_300ms_ease-out]">
    <span className="h-px flex-1 bg-coral/40" />
    New
    <span className="h-px flex-1 bg-coral/40" />
  </div>
)

// By how many emoji a message is; 0 has words in it, or more than three.
const EMOJI_SIZE = {
  0: '',
  1: '[&_p]:py-1 [&_p]:text-[3.25rem] [&_p]:leading-[3.75rem]',
  2: '[&_p]:text-[2rem] [&_p]:leading-10',
  3: '[&_p]:text-2xl [&_p]:leading-8',
}

const toolButton =
  'p-1.5 text-muted transition first:rounded-l-lg last:rounded-r-lg hover:bg-slate-100 hover:text-ink'

export const MessageItem = memo(function MessageItem({
  line: { message, isFirstNew, startsGroup },
  people,
  nameOfId,
  me,
  quoted,
  receipt,
  isSaved,
  isHighlighted,
  isFresh = false,
  isEditRequested = false,
  mayRemoveAny,
  compact,
  actions,
}: {
  line: ThreadLine
  people: Map<string, ConversationPerson>
  nameOfId: (userId: string) => string
  me: { id: string; name: string }
  // The message this one answers. Undefined: not known yet; null: out of reach.
  quoted: Message | null | undefined
  // How far one's own got.
  receipt: Receipt | null
  isSaved: boolean
  isHighlighted: boolean
  // Written while the conversation is open.
  isFresh?: boolean
  // Turns true when it is to be corrected.
  isEditRequested?: boolean
  // Administrators of a group.
  mayRemoveAny: boolean
  compact: boolean
  actions: MessageActions
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [open, setOpen] = useState<'emoji' | 'menu' | null>(null)
  const isPhone = useIsPhone()
  const tools = useRef<HTMLDivElement>(null)
  const author = people.get(message.authorId ?? '')
  const name = author?.fullName || author?.email || message.authorName
  const isMine = message.authorId === me.id
  const isThere = !message.state && !message.deletedAt
  const emoji = message.deletedAt ? 0 : emojiCount(message.body)
  // A few emoji stand on their own.
  const isBare =
    emoji > 0 &&
    !message.replyToId &&
    !message.forwarded &&
    message.files.length === 0 &&
    !message.uploads?.length
  // Players and file cards fill the bubble, so it can't take its width from them.
  const isWide =
    Boolean(message.uploads?.length) ||
    message.files.some(file => fileShape(file) !== 'image')
  const mentions = useMemo(
    () => [
      ...message.mentions.map(id => `@${nameOfId(id)}`),
      ...(message.mentionsAll ? ['@everyone'] : []),
    ],
    [message.mentions, message.mentionsAll, nameOfId],
  )

  const row = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!isEditRequested) return
    setDraft(message.body)
    row.current?.scrollIntoView({ block: 'nearest' })
    // Only what it was when it was asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEditRequested])

  const { reply } = actions
  const canTouch = isThere && draft === null
  const touch = useTouchGestures({
    onHold: canTouch ? () => setOpen('menu') : undefined,
    onSwipe: canTouch && reply ? () => reply(message) : undefined,
  })

  const save = async () => {
    const body = draft?.trim()
    if (!body || busy) return
    if (body === message.body) return setDraft(null)
    setBusy(true)
    const saved = await actions.edit(message, body)
    setBusy(false)
    if (saved) setDraft(null)
  }
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.stopPropagation()
      setDraft(null)
    }
    if (
      event.key === 'Enter' &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault()
      void save()
    }
  }

  const iconSize = isPhone ? 20 : 13
  const menu: SheetAction[] = [
    ...(actions.reply
      ? [
          {
            label: 'Reply',
            icon: <CornerUpLeft size={iconSize} />,
            run: () => actions.reply?.(message),
          },
        ]
      : []),
    ...(actions.openThread
      ? [
          {
            label: 'Reply in a thread',
            icon: <MessageSquareText size={iconSize} />,
            run: () => actions.openThread?.(message),
          },
        ]
      : []),
    {
      label: 'Forward',
      icon: <Forward size={iconSize} />,
      run: () => actions.forward(message),
    },
    ...(message.body && actions.makeTask
      ? [
          {
            label: 'Make a task',
            icon: <ListPlus size={iconSize} />,
            run: () => actions.makeTask?.(message),
          },
        ]
      : []),
    ...(message.body
      ? [
          {
            label: 'Copy text',
            icon: <Copy size={iconSize} />,
            run: () => actions.copy(message),
          },
        ]
      : []),
    {
      label: 'Copy link',
      icon: <Link2 size={iconSize} />,
      run: () => actions.copyLink(message),
    },
    ...(actions.pin
      ? [
          {
            label: message.pinnedAt ? 'Unpin' : 'Pin',
            icon: message.pinnedAt ? (
              <PinOff size={iconSize} />
            ) : (
              <Pin size={iconSize} />
            ),
            run: () => actions.pin?.(message),
          },
        ]
      : []),
    {
      label: isSaved ? 'Remove from saved' : 'Save for later',
      icon: isSaved ? (
        <BookmarkCheck size={iconSize} />
      ) : (
        <Bookmark size={iconSize} />
      ),
      run: () => actions.save(message),
    },
    ...(isMine
      ? [
          {
            label: 'Edit',
            icon: <Pencil size={iconSize} />,
            run: () => setDraft(message.body),
          },
        ]
      : []),
    ...(isMine || mayRemoveAny
      ? [
          {
            label: 'Delete',
            icon: <Trash2 size={iconSize} />,
            run: () => actions.remove(message),
            isDanger: true,
          },
        ]
      : []),
  ]

  if (message.kind === 'info')
    return (
      <li
        data-message={message.id}
        className={
          isFresh ? 'motion-safe:animate-[messageIn_220ms_ease-out]' : ''
        }
      >
        {isFirstNew && <NewRule />}
        <p className="px-4 py-1 text-center text-[11px] text-muted">
          <span className="font-semibold">{name}</span> {message.body}
        </p>
      </li>
    )

  return (
    <li
      data-message={message.id}
      className={
        isFresh ? 'motion-safe:animate-[messageIn_220ms_ease-out]' : ''
      }
    >
      {isFirstNew && <NewRule />}
      <div
        ref={row}
        {...touch.handlers}
        style={
          touch.offset > 0
            ? { transform: `translateX(${touch.offset}px)` }
            : undefined
        }
        className={`group relative flex touch-pan-y transition-[background-color,transform] [@media(pointer:coarse)]:select-none [@media(pointer:coarse)]:[-webkit-touch-callout:none] [@media(pointer:coarse)]:[&_a]:[-webkit-user-drag:none] ${touch.offset > 0 ? 'duration-0' : isHighlighted ? 'duration-200' : 'duration-300'} ${compact ? 'gap-2 px-3' : 'gap-3 px-4'} py-0.5 ${startsGroup ? 'mt-3' : ''} ${isMine ? 'justify-end' : ''} ${
          isHighlighted ? 'bg-amber-100/70' : ''
        }`}
      >
        {touch.offset > 0 && (
          <span
            aria-hidden
            className={`absolute -left-9 top-1/2 grid h-7 w-7 -translate-y-1/2 place-items-center rounded-full transition-colors ${
              touch.isReady
                ? 'bg-[var(--ws-accent,#375b4b)] text-on-accent'
                : 'bg-slate-100 text-muted'
            }`}
          >
            <CornerUpLeft size={13} />
          </span>
        )}
        <span
          className={`shrink-0 ${compact ? 'w-7' : 'w-8'} ${isMine ? 'order-first' : ''}`}
        >
          {startsGroup && isMine ? null : startsGroup ? (
            <PersonButton
              userId={message.authorId}
              name={name}
              className="block rounded-full"
            >
              <PersonFace
                person={{
                  userId: message.authorId ?? undefined,
                  fullName: name,
                  email: null,
                  avatarUrl: author?.avatarUrl ?? null,
                }}
                className={`block ${compact ? 'h-7 w-7 text-tiny' : 'h-8 w-8 text-[11px]'}`}
              />
            </PersonButton>
          ) : (
            <time
              dateTime={message.createdAt}
              className="block pt-1 text-right text-tiny leading-3 text-muted opacity-0 group-hover:opacity-100"
            >
              {clockTime(message.createdAt).replace(/ [AP]M$/, '')}
            </time>
          )}
        </span>
        <div
          className={`flex min-w-0 max-w-[min(80%,40rem)] flex-col ${isMine ? 'items-end' : 'items-start'} ${draft !== null ? 'w-full' : ''}`}
        >
          {startsGroup && (
            <p className="mb-0.5 flex max-w-full items-baseline gap-2">
              {isMine ? (
                <span className="sr-only">You</span>
              ) : (
                <PersonButton
                  userId={message.authorId}
                  name={name}
                  className="truncate text-xs font-bold text-ink"
                >
                  {name}
                </PersonButton>
              )}
              {author?.kind === 'client' && (
                <span className="shrink-0 rounded bg-sky-100 px-1 text-tiny font-semibold text-sky-800">
                  Client
                </span>
              )}
              <time
                dateTime={message.createdAt}
                title={`${dayLabel(message.createdAt)}, ${clockTime(message.createdAt)}`}
                className="shrink-0 text-tiny text-muted"
              >
                {clockTime(message.createdAt)}
              </time>
            </p>
          )}
          <div
            className={`flex min-w-0 max-w-full items-end gap-1.5 ${
              draft !== null
                ? 'w-full'
                : isBare
                  ? ''
                  : `rounded-2xl border px-3 py-1.5 ${isWide ? 'w-80' : ''} ${
                      isMine
                        ? 'rounded-tr-md border-transparent bg-[var(--ws-accent-soft,#e9f0ec)]'
                        : 'rounded-tl-md border-line bg-surface'
                    }`
            }`}
          >
            <div className="min-w-0 flex-1">
              {isThere && message.pinnedAt && (
                <p className="flex items-center gap-1 text-tiny font-semibold text-muted">
                  <Pin size={10} /> Pinned
                </p>
              )}
              {message.forwarded && !message.deletedAt && (
                <p className="flex items-center gap-1 text-tiny text-muted">
                  <Forward size={10} /> Forwarded
                </p>
              )}
              {message.replyToId && !message.deletedAt && (
                <button
                  type="button"
                  disabled={!quoted || Boolean(quoted.deletedAt)}
                  onClick={() => quoted && actions.jumpTo(quoted)}
                  className="my-0.5 flex max-w-full items-baseline gap-1.5 border-l-2 border-[var(--ws-accent,#375b4b)] pl-2 text-left text-[11px] text-muted enabled:hover:text-ink"
                >
                  {quoted === undefined ? (
                    '…'
                  ) : quoted === null || quoted.deletedAt ? (
                    <i>The message is not there any more</i>
                  ) : (
                    <>
                      <span className="shrink-0 font-semibold">
                        {quoted.authorId === me.id
                          ? 'You'
                          : quoted.authorId
                            ? nameOfId(quoted.authorId)
                            : quoted.authorName}
                      </span>
                      <span className="truncate">{messagePreview(quoted)}</span>
                    </>
                  )}
                </button>
              )}
              {draft !== null ? (
                <div className="py-1">
                  <textarea
                    autoFocus
                    value={draft}
                    maxLength={MAX_MESSAGE}
                    aria-label="Correct the message"
                    rows={Math.min(8, draft.split('\n').length + 1)}
                    onChange={event => setDraft(event.target.value)}
                    onKeyDown={onKeyDown}
                    className="w-full resize-none rounded-lg border border-line bg-surface px-3 py-2 text-[13px] leading-5 text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
                  />
                  <div className="mt-1 flex justify-end gap-2">
                    <Button variant="ghost" onClick={() => setDraft(null)}>
                      Cancel
                    </Button>
                    <Button
                      disabled={busy || !draft.trim()}
                      onClick={() => void save()}
                    >
                      Save
                    </Button>
                  </div>
                </div>
              ) : message.deletedAt ? (
                <p className="text-[13px] italic leading-5 text-muted">
                  Message deleted
                </p>
              ) : (
                <div
                  className={`transition-opacity duration-300 ${message.state ? 'opacity-60' : ''}`}
                >
                  {message.body && (
                    <div className={EMOJI_SIZE[emoji]}>
                      <MessageBody
                        body={message.body}
                        mentions={mentions}
                        myName={me.name}
                      >
                        {message.editedAt && (
                          <span className="ml-1.5 text-tiny text-muted">
                            (edited)
                          </span>
                        )}
                      </MessageBody>
                    </div>
                  )}
                  <MessageAttachments files={message.files} />
                  {message.uploads && message.uploads.length > 0 && (
                    <div className="mt-1.5">
                      <LocalFiles
                        files={message.uploads}
                        isSending={message.state === 'sending'}
                      />
                    </div>
                  )}
                  {isThere && message.body.includes('://') && (
                    <LinkPreview message={message} />
                  )}
                </div>
              )}
            </div>
            {receipt && draft === null && (
              <MessageTicks receipt={receipt} className="-mr-1" />
            )}
          </div>
          {isThere && (
            <MessageReactions
              message={message}
              meId={me.id}
              nameOfId={nameOfId}
              onReact={emoji => actions.react(message, emoji)}
            />
          )}
          {message.replyCount > 0 && actions.openThread && (
            <button
              type="button"
              onClick={() => actions.openThread?.(message)}
              className="mt-1 inline-flex items-center gap-1.5 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
            >
              <MessageSquareText size={12} />
              {message.replyCount}{' '}
              {message.replyCount === 1 ? 'reply' : 'replies'}
              {message.lastReplyAt && (
                <span className="font-normal text-muted">
                  {listTime(message.lastReplyAt)}
                </span>
              )}
            </button>
          )}
          {message.state === 'sending' && !message.isPosting && (
            <button
              type="button"
              onClick={() => actions.cancel(message)}
              className="mt-0.5 inline-flex items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-10 max-sm:px-3 max-sm:text-[13px]"
            >
              <X size={12} /> Cancel sending
            </button>
          )}
          {message.state === 'failed' && (
            <p role="alert" className="text-[11px] text-coral">
              {message.problem && message.problem !== 'network'
                ? message.problem
                : 'Not sent.'}{' '}
              <button
                type="button"
                onClick={() => actions.retry(message)}
                className="font-semibold underline"
              >
                Try again
              </button>{' '}
              or{' '}
              <button
                type="button"
                onClick={() => actions.discard(message)}
                className="font-semibold underline"
              >
                discard it
              </button>
            </p>
          )}
        </div>
        {isThere && draft === null && (
          // The room beside the bubble. The buttons stay within this row: over
          // another one they would look like that message's, and take its hover.
          <div
            className={`${isMine ? 'order-first' : ''} ${
              compact
                ? 'relative min-w-0 flex-1 [@media(hover:none)]:flex-none'
                : 'shrink-0'
            }`}
          >
            <div
              ref={tools}
              className={`${
                // Over the bubble's edge where there is no room beside it.
                compact
                  ? `absolute top-0 z-10 ${
                      isMine
                        ? 'right-[min(0px,calc(100%-3rem))]'
                        : 'left-[min(0px,calc(100%-4.5rem))]'
                    } [@media(hover:none)]:static`
                  : ''
              } ${
                // Level with the bubble, not with the name and time above it.
                startsGroup ? 'mt-[1.125rem]' : ''
              } flex rounded-lg border border-line bg-panel shadow-sm transition-opacity duration-150 has-[:focus-visible]:opacity-100 group-hover:opacity-100 [@media(hover:none)]:border-0 [@media(hover:none)]:bg-transparent [@media(hover:none)]:shadow-none ${
                open
                  ? 'opacity-100'
                  : 'opacity-0 [@media(hover:none)]:opacity-60'
              }`}
            >
              {!compact &&
                QUICK_REACTIONS.slice(0, 3).map(emoji => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={() => actions.react(message, emoji)}
                    className={`${toolButton} text-xs leading-none motion-safe:hover:scale-125 [@media(hover:none)]:hidden`}
                  >
                    {emoji}
                  </button>
                ))}
              <button
                type="button"
                aria-label="React"
                title="React"
                aria-expanded={open === 'emoji'}
                onClick={() => setOpen(open === 'emoji' ? null : 'emoji')}
                className={`${toolButton} [@media(hover:none)]:hidden`}
              >
                <SmilePlus size={13} />
              </button>
              {actions.reply && (
                <button
                  type="button"
                  aria-label="Reply"
                  title="Reply"
                  onClick={() => actions.reply?.(message)}
                  className={`${toolButton} [@media(hover:none)]:hidden`}
                >
                  <CornerUpLeft size={13} />
                </button>
              )}
              <button
                type="button"
                aria-label="More"
                title="More"
                aria-haspopup="menu"
                aria-expanded={open === 'menu'}
                onClick={() => setOpen(open === 'menu' ? null : 'menu')}
                className={toolButton}
              >
                <MoreHorizontal size={13} />
              </button>
              {open === 'emoji' && (
                <FloatingPanel anchor={tools} onClose={() => setOpen(null)}>
                  <EmojiPicker
                    onPick={emoji => {
                      setOpen(null)
                      actions.react(message, emoji)
                    }}
                  />
                </FloatingPanel>
              )}
              {open === 'menu' && !isPhone && (
                <FloatingPanel
                  anchor={tools}
                  onClose={() => setOpen(null)}
                  className="w-48"
                >
                  <div className="flex justify-between border-b border-line p-1.5">
                    {QUICK_REACTIONS.map(emoji => (
                      <button
                        key={emoji}
                        type="button"
                        aria-label={`React with ${emoji}`}
                        onClick={() => {
                          setOpen(null)
                          actions.react(message, emoji)
                        }}
                        className="rounded-lg p-1 text-base leading-none transition hover:bg-slate-100 motion-safe:hover:scale-125 motion-safe:active:scale-95"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                  <div role="menu" className="p-1">
                    {menu.map(({ label, icon, run, isDanger }) => (
                      <button
                        key={label}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setOpen(null)
                          run()
                        }}
                        className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-xs transition ${
                          isDanger
                            ? 'text-coral hover:bg-coral/10'
                            : 'text-ink hover:bg-slate-100'
                        }`}
                      >
                        {icon} {label}
                      </button>
                    ))}
                  </div>
                </FloatingPanel>
              )}
            </div>
          </div>
        )}
      </div>
      {/* Outside the row, which would otherwise take its touches for its own. */}
      {open === 'menu' && isPhone && (
        <ActionSheet
          title={messagePreview(message)}
          actions={menu}
          onClose={() => setOpen(null)}
        >
          <div className="mb-1 flex justify-between border-b border-line px-1 pb-2">
            {QUICK_REACTIONS.map(emoji => (
              <button
                key={emoji}
                type="button"
                aria-label={`React with ${emoji}`}
                onClick={() => {
                  setOpen(null)
                  actions.react(message, emoji)
                }}
                className="grid h-12 w-12 place-items-center rounded-full text-[26px] leading-none active:bg-slate-100"
              >
                {emoji}
              </button>
            ))}
          </div>
        </ActionSheet>
      )}
    </li>
  )
})
