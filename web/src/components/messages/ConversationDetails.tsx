'use client'

import { FormEvent, ReactNode, useRef, useState } from 'react'
import {
  Archive,
  ArchiveRestore,
  Ban,
  Camera,
  Link2,
  Loader2,
  LogOut,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  UserPlus,
  X,
} from 'lucide-react'
import { useChatHere } from '@/components/messages/ChatContext'
import {
  ConversationFace,
  PersonFace,
} from '@/components/messages/ConversationFace'
import { FloatingPanel } from '@/components/messages/FloatingPanel'
import { FoundMessages } from '@/components/messages/FoundMessages'
import { MessageAttachments } from '@/components/messages/MessageAttachments'
import { PeoplePicker } from '@/components/messages/PeoplePicker'
import { PersonButton } from '@/components/profile/ProfileContext'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { useConversationPeople } from '@/hooks/useConversationPeople'
import { FoundKind, useFoundMessages } from '@/hooks/useFoundMessages'
import type { Outcome } from '@/hooks/useProjects'
import { CHAT_BUCKET } from '@/lib/messages/files'
import { linksIn } from '@/lib/messages/format'
import {
  Conversation,
  ConversationPerson,
  Message,
  Notify,
  conversationTitle,
  nameOf,
  otherPerson,
} from '@/lib/messages/messages'
import { presenceText } from '@/lib/messages/presence'
import { storageFileName } from '@/lib/resources'
import { createClient } from '@/lib/supabase/client'

type Tab = 'about' | 'files' | 'pinned' | 'links'
const TABS: { id: Tab; label: string }[] = [
  { id: 'about', label: 'About' },
  { id: 'files', label: 'Files' },
  { id: 'pinned', label: 'Pinned' },
  { id: 'links', label: 'Links' },
]
const NOTIFY: { id: Notify; label: string }[] = [
  { id: 'all', label: 'All messages' },
  { id: 'mentions', label: 'Mentions and replies' },
  { id: 'none', label: 'Nothing (muted)' },
]
const MAX_PICTURE = 5 * 1024 * 1024
const field =
  'w-full rounded-lg border border-line bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]'

const Section = ({
  title,
  action,
  children,
}: {
  title: string
  action?: ReactNode
  children: ReactNode
}) => (
  <section className="border-t border-line px-4 py-4">
    <div className="mb-2 flex h-6 items-center justify-between">
      <h3 className="text-xs font-semibold text-ink">{title}</h3>
      {action}
    </div>
    {children}
  </section>
)

const Row = ({
  icon,
  isDanger,
  onClick,
  children,
}: {
  icon: ReactNode
  isDanger?: boolean
  onClick: () => void
  children: ReactNode
}) => (
  <button
    type="button"
    onClick={onClick}
    className={`-mx-2 flex w-[calc(100%+1rem)] items-center gap-2.5 rounded-lg px-2 py-2 text-left text-xs font-semibold transition ${isDanger ? 'text-coral hover:bg-coral/10' : 'text-ink hover:bg-slate-100'}`}
  >
    {icon} {children}
  </button>
)

function PersonRow({
  person,
  conversation,
  onRun,
}: {
  person: ConversationPerson
  conversation: Conversation
  onRun: (action: Promise<Outcome>) => void
}) {
  const { me, presence, actions, isClient } = useChatHere()
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const isMe = person.userId === me.id
  const mayManage =
    conversation.isAdmin &&
    !conversation.isGeneral &&
    conversation.kind === 'group' &&
    !isMe
  const items = mayManage
    ? [
        ...(person.kind === 'member'
          ? [
              {
                label: person.isAdmin
                  ? 'No longer an administrator'
                  : 'Make administrator',
                run: () =>
                  actions.setAdmin(
                    conversation.id,
                    person.userId,
                    !person.isAdmin,
                  ),
              },
            ]
          : []),
        {
          label: 'Take out of the group',
          run: () => actions.removePerson(conversation.id, person.userId),
        },
      ]
    : []
  return (
    <li className="flex items-center gap-2.5 py-1.5">
      <PersonButton
        userId={person.userId}
        name={nameOf(person)}
        className="shrink-0 rounded-full"
      >
        <PersonFace person={person} className="block h-7 w-7 text-[10px]" />
      </PersonButton>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-semibold text-ink">
          <PersonButton userId={person.userId} name={nameOf(person)}>
            {nameOf(person)}
          </PersonButton>
          {isMe && <span className="ml-1 font-normal text-muted">(you)</span>}
        </span>
        <span className="block truncate text-[10px] text-muted">
          {[
            person.kind === 'client' && !isClient && 'Client',
            person.isAdmin && 'Administrator',
            !person.kind
              ? 'Left the workspace'
              : !isMe &&
                presenceText(presence.rows.get(person.userId), presence.now),
          ]
            .filter(Boolean)
            .join(' · ')}
        </span>
      </span>
      {items.length > 0 && (
        <button
          ref={button}
          type="button"
          aria-label={`Change ${nameOf(person)}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen(true)}
          className="rounded-lg p-1.5 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <MoreHorizontal size={14} />
        </button>
      )}
      {open && (
        <FloatingPanel
          anchor={button}
          onClose={() => setOpen(false)}
          className="w-52"
        >
          <div role="menu" className="p-1">
            {items.map(item => (
              <button
                key={item.label}
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpen(false)
                  onRun(item.run())
                }}
                className="block w-full rounded-lg px-2.5 py-2 text-left text-xs text-ink transition hover:bg-slate-100"
              >
                {item.label}
              </button>
            ))}
          </div>
        </FloatingPanel>
      )}
    </li>
  )
}

// Everything about a conversation next to its messages: who is in it, what was
// shared, and what may be set.
export function ConversationDetails({
  conversation,
  onOpenMessage,
  onLeft,
  onClose,
}: {
  conversation: Conversation
  onOpenMessage: (message: Message) => void
  onLeft: () => void
  onClose: () => void
}) {
  const { me, people: known, actions, workspaceId } = useChatHere()
  const { id } = conversation
  const isGroup = conversation.kind === 'group'
  const title = conversationTitle(conversation, me.id)
  const other = otherPerson(conversation, me.id)
  const people = useConversationPeople(conversation)
  const [tab, setTab] = useState<Tab>('about')
  const [name, setName] = useState<string | null>(null)
  const [description, setDescription] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [chosen, setChosen] = useState<string[]>([])
  const [confirming, setConfirming] = useState<'leave' | 'block' | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const picture = useRef<HTMLInputElement>(null)

  // A new message may be one of them.
  const found = useFoundMessages(
    tab === 'about'
      ? null
      : { workspaceId, conversationId: id, kind: tab as FoundKind },
    Date.parse(conversation.lastMessageAt ?? '') || 0,
  )

  const run = async (action: Promise<Outcome>) => {
    setBusy(true)
    setError(null)
    const result = await action
    setBusy(false)
    if (!result.success) setError(result.error)
    return result.success
  }
  const setPreferences = (
    preferences: Parameters<typeof actions.setPreferences>[1],
  ) => void run(actions.setPreferences(id, preferences))

  const saveText = async (event: FormEvent) => {
    event.preventDefault()
    const saved = await run(
      actions.update(id, {
        ...(name !== null && !conversation.isGeneral && { name: name.trim() }),
        ...(description !== null && { description: description.trim() }),
      }),
    )
    if (saved) {
      setName(null)
      setDescription(null)
    }
  }
  const setPicture = async (file: File) => {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type))
      return setError('Choose a PNG, JPEG, GIF or WebP picture.')
    if (file.size > MAX_PICTURE) return setError('Choose a picture under 5 MB.')
    setBusy(true)
    setError(null)
    const path = `${id}/avatar/${me.id}/${crypto.randomUUID()}-${storageFileName(file.name)}`
    const { error: failed } = await createClient()
      .storage.from(CHAT_BUCKET)
      .upload(path, file, { contentType: file.type })
    setBusy(false)
    if (failed) return setError('Couldn’t upload the picture.')
    await run(actions.update(id, { avatar_path: path }))
  }
  const add = async () => {
    if (await run(actions.addPeople(id, chosen))) {
      setChosen([])
      setAdding(false)
    }
  }
  const leave = async () => {
    setConfirming(null)
    if (await run(actions.removePerson(id, me.id))) onLeft()
  }
  const others = known.filter(p => !people.byId.has(p.userId))
  const isEditing = name !== null || description !== null

  const who = (
    label: string,
    setting: 'posting' | 'adding' | 'editing',
  ): ReactNode => (
    <label className="flex items-center justify-between gap-3 py-1 text-[11px] text-ink">
      {label}
      <select
        value={conversation[setting]}
        disabled={busy}
        onChange={event =>
          void run(actions.update(id, { [setting]: event.target.value }))
        }
        className="rounded-lg border border-line bg-surface px-2 py-1.5 text-[11px] text-ink outline-none focus:border-[var(--ws-accent,#375b4b)]"
      >
        <option value="everyone">Everyone</option>
        <option value="admins">Administrators</option>
      </select>
    </label>
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3 py-2">
        <div
          role="tablist"
          aria-label="About this conversation"
          className="flex flex-1 gap-0.5"
        >
          {TABS.map(({ id: tabId, label }) => (
            <button
              key={tabId}
              type="button"
              role="tab"
              aria-selected={tab === tabId}
              onClick={() => setTab(tabId)}
              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                tab === tabId
                  ? 'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          aria-label="Close the details"
          onClick={onClose}
          className="rounded-lg p-2 text-muted transition hover:bg-slate-100 hover:text-ink"
        >
          <X size={14} />
        </button>
      </div>
      {error && <ErrorBanner className="m-3">{error}</ErrorBanner>}

      <div role="tabpanel" className="min-h-0 flex-1 overflow-y-auto">
        {tab === 'files' ? (
          <div className="space-y-4 p-3">
            {found.found?.map(message => (
              <div key={message.id}>
                <button
                  type="button"
                  onClick={() => onOpenMessage(message)}
                  className="text-[10px] text-muted hover:text-ink hover:underline"
                >
                  {message.authorName}
                </button>
                <MessageAttachments files={message.files} />
              </div>
            ))}
            {(!found.found?.length || found.hasMore) && (
              <FoundMessages
                result={{
                  ...found,
                  found: found.found?.length ? null : found.found,
                }}
                empty="No files yet."
                onOpen={onOpenMessage}
              />
            )}
          </div>
        ) : tab === 'links' ? (
          found.found?.length ? (
            <ul className="space-y-1 p-2">
              {found.found.map(message => (
                <li key={message.id} className="rounded-lg px-2 py-1.5">
                  {linksIn(message.body).map(link => (
                    <a
                      key={link}
                      href={link}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-2 py-0.5 text-[11px] text-[var(--ws-accent,#375b4b)] hover:underline"
                    >
                      <Link2 size={12} className="shrink-0" />
                      <span className="truncate">
                        {link.replace(/^https?:\/\/(www\.)?/, '')}
                      </span>
                    </a>
                  ))}
                  <button
                    type="button"
                    onClick={() => onOpenMessage(message)}
                    className="text-[10px] text-muted hover:text-ink hover:underline"
                  >
                    {message.authorName}
                  </button>
                </li>
              ))}
              {found.hasMore && (
                <li className="text-center">
                  <Button variant="ghost" onClick={found.showMore}>
                    Show more
                  </Button>
                </li>
              )}
            </ul>
          ) : (
            <FoundMessages
              result={found}
              empty="No links yet."
              onOpen={onOpenMessage}
            />
          )
        ) : tab === 'pinned' ? (
          <div className="p-2">
            <FoundMessages
              result={found}
              empty="Pin a message from its menu, and everybody in this conversation finds it here."
              onOpen={onOpenMessage}
            />
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center px-4 py-5 text-center">
              <span className="relative">
                <ConversationFace
                  conversation={conversation}
                  className="h-16 w-16 text-xl"
                />
                {isGroup && conversation.canEdit && !conversation.isGeneral && (
                  <>
                    <input
                      ref={picture}
                      type="file"
                      hidden
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      aria-label="Picture of the group"
                      onChange={event => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) void setPicture(file)
                      }}
                    />
                    <button
                      type="button"
                      aria-label="Change the picture"
                      title="Change the picture"
                      disabled={busy}
                      onClick={() => picture.current?.click()}
                      className="absolute -bottom-1 -right-1 grid h-7 w-7 place-items-center rounded-full border border-line bg-panel text-muted shadow-sm transition hover:text-ink"
                    >
                      {busy ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Camera size={12} />
                      )}
                    </button>
                  </>
                )}
              </span>
              {isEditing ? (
                <form
                  onSubmit={event => void saveText(event)}
                  className="mt-3 w-full space-y-2"
                >
                  {!conversation.isGeneral && (
                    <input
                      autoFocus
                      value={name ?? conversation.name ?? ''}
                      onChange={event => setName(event.target.value)}
                      maxLength={80}
                      aria-label="Name of the group"
                      className={field}
                    />
                  )}
                  <textarea
                    value={description ?? conversation.description ?? ''}
                    onChange={event => setDescription(event.target.value)}
                    maxLength={500}
                    rows={3}
                    aria-label="What the group is for"
                    placeholder="What it is for"
                    className={`${field} resize-none`}
                  />
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setName(null)
                        setDescription(null)
                      }}
                    >
                      Cancel
                    </Button>
                    <Button
                      type="submit"
                      disabled={busy || (name !== null && !name.trim())}
                    >
                      Save
                    </Button>
                  </div>
                </form>
              ) : (
                <>
                  <p className="mt-3 flex max-w-full items-center gap-1.5 text-sm font-bold text-ink">
                    <span className="truncate">{title}</span>
                    {isGroup && conversation.canEdit && (
                      <button
                        type="button"
                        aria-label="Change name and description"
                        onClick={() => {
                          if (!conversation.isGeneral)
                            setName(conversation.name ?? '')
                          setDescription(conversation.description ?? '')
                        }}
                        className="rounded p-1 text-muted transition hover:bg-slate-100 hover:text-ink"
                      >
                        <Pencil size={12} />
                      </button>
                    )}
                  </p>
                  {isGroup
                    ? conversation.description && (
                        <p className="mt-1 whitespace-pre-wrap text-[11px] leading-4 text-muted [overflow-wrap:anywhere]">
                          {conversation.description}
                        </p>
                      )
                    : other?.email && (
                        <p className="mt-1 text-[11px] text-muted">
                          {other.email}
                        </p>
                      )}
                </>
              )}
            </div>

            <Section title="Notifications">
              <div className="space-y-1.5">
                {NOTIFY.map(option => (
                  <label
                    key={option.id}
                    className="flex items-center gap-2.5 text-[11px] text-ink"
                  >
                    <input
                      type="radio"
                      name={`notify-${id}`}
                      checked={conversation.notify === option.id}
                      disabled={busy}
                      onChange={() => setPreferences({ notify: option.id })}
                      className="h-3.5 w-3.5 accent-[var(--ws-accent,#375b4b)]"
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </Section>

            {isGroup && (
              <Section
                title={`People · ${conversation.peopleCount}`}
                action={
                  conversation.canAdd &&
                  !conversation.isGeneral &&
                  !adding &&
                  others.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setAdding(true)}
                      className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold text-[var(--ws-accent,#375b4b)] transition hover:bg-slate-100"
                    >
                      <UserPlus size={12} /> Add
                    </button>
                  )
                }
              >
                {adding && (
                  <div className="mb-3">
                    <PeoplePicker
                      people={others}
                      chosen={chosen}
                      onChange={setChosen}
                    />
                    <p className="mt-2 text-[11px] text-muted">
                      They can read what is written from now on.
                    </p>
                    <div className="mt-2 flex justify-end gap-2">
                      <Button
                        variant="ghost"
                        onClick={() => {
                          setAdding(false)
                          setChosen([])
                        }}
                      >
                        Cancel
                      </Button>
                      <Button
                        disabled={busy || chosen.length === 0}
                        onClick={() => void add()}
                      >
                        Add
                      </Button>
                    </div>
                  </div>
                )}
                <ul className="max-h-72 overflow-y-auto">
                  {people.list.map(person => (
                    <PersonRow
                      key={person.userId}
                      person={person}
                      conversation={conversation}
                      onRun={action => void run(action)}
                    />
                  ))}
                </ul>
                {conversation.isGeneral && (
                  <p className="mt-2 text-[11px] leading-4 text-muted">
                    Everybody in the workspace is in it, from the day they join
                    until they leave.
                  </p>
                )}
              </Section>
            )}

            {isGroup && conversation.isAdmin && (
              <Section title="Who may">
                {who('Write messages', 'posting')}
                {!conversation.isGeneral && who('Add people', 'adding')}
                {who('Change the group and pin', 'editing')}
              </Section>
            )}

            <Section title="This conversation">
              <Row
                icon={
                  conversation.pinned ? <PinOff size={13} /> : <Pin size={13} />
                }
                onClick={() => setPreferences({ pinned: !conversation.pinned })}
              >
                {conversation.pinned
                  ? 'Unpin from the list'
                  : 'Pin to the top of the list'}
              </Row>
              <Row
                icon={
                  conversation.archived ? (
                    <ArchiveRestore size={13} />
                  ) : (
                    <Archive size={13} />
                  )
                }
                onClick={() =>
                  setPreferences({ archived: !conversation.archived })
                }
              >
                {conversation.archived
                  ? 'Back to the list'
                  : 'Archive until something new'}
              </Row>
              {other?.kind && (
                <Row
                  icon={<Ban size={13} />}
                  isDanger={!conversation.blocked}
                  onClick={() =>
                    conversation.blocked
                      ? void run(actions.block(other.userId, false))
                      : setConfirming('block')
                  }
                >
                  {conversation.blocked ? `Unblock ${title}` : `Block ${title}`}
                </Row>
              )}
              {isGroup && !conversation.isGeneral && (
                <Row
                  icon={<LogOut size={13} />}
                  isDanger
                  onClick={() => setConfirming('leave')}
                >
                  Leave group
                </Row>
              )}
            </Section>
          </>
        )}
      </div>

      {confirming === 'leave' && (
        <ConfirmModal
          title="Leave this group?"
          message="You can no longer read it. Somebody in it can add you again."
          confirmLabel="Leave group"
          onConfirm={() => void leave()}
          onClose={() => setConfirming(null)}
        />
      )}
      {confirming === 'block' && other && (
        <ConfirmModal
          title={`Block ${title}?`}
          message="Neither of you can write to the other here any more. Groups you are both in stay as they are."
          confirmLabel="Block"
          onConfirm={() => {
            setConfirming(null)
            void run(actions.block(other.userId, true))
          }}
          onClose={() => setConfirming(null)}
        />
      )}
    </div>
  )
}
