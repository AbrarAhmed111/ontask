// Conversations between the members of a workspace and their clients
// (supabase/migrations/20261229120000_messaging.sql, 20270102120000_chat.sql).
// Only those in one can read it, so everything here is about the signed-in
// person's own.
import type { ChatFile, FileRow, LocalFile } from '@/lib/messages/files'
import { rowToFile } from '@/lib/messages/files'
import { PresenceRow, presenceOf } from '@/lib/messages/presence'

export type PersonKind = 'member' | 'client'
export type Notify = 'all' | 'mentions' | 'none'
export type Who = 'everyone' | 'admins'

export type ConversationPerson = {
  userId: string
  fullName: string | null
  email: string | null
  avatarUrl: string | null
  lastReadAt: string
  // False once they left the workspace: a direct message with them can be read,
  // not continued.
  inWorkspace: boolean
  // Null once they left.
  kind: PersonKind | null
  isAdmin: boolean
}

export type Conversation = {
  id: string
  kind: 'direct' | 'group'
  name: string | null
  description: string | null
  avatarPath: string | null
  // The one everybody in the workspace is in.
  isGeneral: boolean
  createdBy: string | null
  createdAt: string
  lastMessageAt: string | null
  lastMessage: {
    authorId: string | null
    authorName: string
    body: string
    deleted: boolean
  } | null
  unread: number
  unreadMentions: number
  lastReadAt: string
  muted: boolean
  notify: Notify
  pinned: boolean
  archived: boolean
  posting: Who
  adding: Who
  editing: Who
  // What the signed-in person may do in it.
  isAdmin: boolean
  canWrite: boolean
  canAdd: boolean
  canEdit: boolean
  // They blocked the other person.
  blocked: boolean
  peopleCount: number
  // Of a large group the first 30; the rest is read when it is opened.
  people: ConversationPerson[]
}

export type ConversationRow = {
  id: string
  kind: 'direct' | 'group'
  name: string | null
  description: string | null
  avatar_path: string | null
  is_general: boolean
  created_by: string | null
  created_at: string
  last_message_at: string | null
  last_message: {
    author_id: string | null
    author_name: string
    body: string
    deleted: boolean
  } | null
  unread: number
  unread_mentions: number
  last_read_at: string
  muted: boolean
  notify: Notify
  pinned: boolean
  archived: boolean
  posting: Who
  adding: Who
  editing: Who
  is_admin: boolean
  can_write: boolean
  can_add: boolean
  can_edit: boolean
  blocked: boolean
  people_count: number
  people: PersonRow[] | null
}

export type PersonRow = {
  user_id: string
  full_name: string | null
  email: string | null
  avatar_url: string | null
  last_read_at: string
  in_workspace: boolean
  kind: PersonKind | null
  role: 'admin' | 'member'
}

export const rowToPerson = (person: PersonRow): ConversationPerson => ({
  userId: person.user_id,
  fullName: person.full_name,
  email: person.email,
  avatarUrl: person.avatar_url,
  lastReadAt: person.last_read_at,
  inWorkspace: person.in_workspace,
  kind: person.kind,
  isAdmin: person.role === 'admin',
})

export const rowToConversation = (row: ConversationRow): Conversation => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  description: row.description,
  avatarPath: row.avatar_path,
  isGeneral: row.is_general,
  createdBy: row.created_by,
  createdAt: row.created_at,
  lastMessageAt: row.last_message_at,
  lastMessage: row.last_message && {
    authorId: row.last_message.author_id,
    authorName: row.last_message.author_name,
    body: row.last_message.body,
    deleted: row.last_message.deleted,
  },
  unread: row.unread,
  lastReadAt: row.last_read_at,
  unreadMentions: row.unread_mentions,
  muted: row.muted,
  notify: row.notify,
  pinned: row.pinned,
  archived: row.archived,
  posting: row.posting,
  adding: row.adding,
  editing: row.editing,
  isAdmin: row.is_admin,
  canWrite: row.can_write,
  canAdd: row.can_add,
  canEdit: row.can_edit,
  blocked: row.blocked,
  peopleCount: row.people_count,
  people: (row.people ?? []).map(rowToPerson),
})

export type Message = {
  id: string
  conversationId: string
  authorId: string | null
  authorName: string
  kind: 'text' | 'info'
  body: string
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
  replyToId: string | null
  // Set for what is written in a thread; it is not in the conversation itself.
  threadRootId: string | null
  replyCount: number
  lastReplyAt: string | null
  mentions: string[]
  mentionsAll: boolean
  // Who reacted, by emoji.
  reactions: Record<string, string[]>
  files: ChatFile[]
  forwarded: boolean
  pinnedAt: string | null
  // Only for one's own that the server has not confirmed.
  state?: 'sending' | 'failed'
  // On its way to the others: it can't be taken back any more.
  isPosting?: boolean
  // Its files, while they are on their way.
  uploads?: LocalFile[]
  problem?: string
}

export type MessageRow = {
  id: string
  conversation_id: string
  author_id: string | null
  author_name: string
  kind: 'text' | 'info'
  body: string
  created_at: string
  edited_at: string | null
  deleted_at: string | null
  reply_to_id: string | null
  thread_root_id: string | null
  reply_count: number
  last_reply_at: string | null
  mentions: string[] | null
  mentions_all: boolean
  reactions: Record<string, string[]> | null
  attachments: FileRow[] | null
  forwarded: boolean
  pinned_at: string | null
}

export const MESSAGE_COLUMNS =
  'id, conversation_id, author_id, author_name, kind, body, created_at, edited_at, deleted_at, reply_to_id, thread_root_id, reply_count, last_reply_at, mentions, mentions_all, reactions, attachments, forwarded, pinned_at'

export const rowToMessage = (row: MessageRow): Message => ({
  id: row.id,
  conversationId: row.conversation_id,
  authorId: row.author_id,
  authorName: row.author_name,
  kind: row.kind,
  body: row.body,
  createdAt: row.created_at,
  editedAt: row.edited_at,
  deletedAt: row.deleted_at,
  replyToId: row.reply_to_id,
  threadRootId: row.thread_root_id,
  replyCount: row.reply_count,
  lastReplyAt: row.last_reply_at,
  mentions: row.mentions ?? [],
  mentionsAll: row.mentions_all,
  reactions: row.reactions ?? {},
  files: (row.attachments ?? []).map(rowToFile),
  forwarded: row.forwarded,
  pinnedAt: row.pinned_at,
})

export const MAX_MESSAGE = 4000

// A client's address is not given out, so there may be no more than the name.
export const nameOf = (person: {
  fullName: string | null
  email: string | null
  kind?: PersonKind | null
}) =>
  person.fullName || person.email || (person.kind ? 'Someone' : 'Former member')

// The other half of a direct conversation; nobody once their account is gone.
export const otherPerson = (conversation: Conversation, meId: string) =>
  conversation.kind === 'direct'
    ? conversation.people.find(person => person.userId !== meId)
    : undefined

export function conversationTitle(
  conversation: Conversation,
  meId: string,
): string {
  if (conversation.kind === 'group') return conversation.name ?? 'Group'
  const other = otherPerson(conversation, meId)
  return other ? nameOf(other) : 'Former member'
}

// Why nothing can be written here, for the place where the field would be.
export function whyReadOnly(
  conversation: Conversation,
  meId: string,
): string | null {
  if (conversation.canWrite) return null
  if (conversation.kind === 'group')
    return conversation.posting === 'admins' && !conversation.isAdmin
      ? 'Only administrators write here.'
      : 'Nobody of the workspace is left in this group.'
  const title = conversationTitle(conversation, meId)
  if (conversation.blocked) return `You blocked ${title}.`
  return `You can’t write to ${title} any more.`
}

// With a client in it, so that nobody forgets who reads along.
export const hasClients = (conversation: Conversation) =>
  conversation.people.some(person => person.kind === 'client')

export type InboxFilter =
  'all' | 'unread' | 'direct' | 'groups' | 'clients' | 'pinned' | 'archived'

export function filterConversations(
  conversations: Conversation[],
  filter: InboxFilter,
): Conversation[] {
  if (filter === 'archived') return conversations.filter(c => c.archived)
  const here = conversations.filter(c => !c.archived)
  switch (filter) {
    case 'unread':
      return here.filter(c => c.unread > 0)
    case 'direct':
      return here.filter(c => c.kind === 'direct')
    case 'groups':
      return here.filter(c => c.kind === 'group')
    case 'clients':
      return here.filter(hasClients)
    case 'pinned':
      return here.filter(c => c.pinned)
    default:
      return here
  }
}

// Pinned ones first; the server has them by their last message.
export const pinnedFirst = (conversations: Conversation[]) => [
  ...conversations.filter(c => c.pinned),
  ...conversations.filter(c => !c.pinned),
]

// The line under a conversation's name in the list.
export function conversationPreview(
  conversation: Conversation,
  meId: string,
): string {
  const last = conversation.lastMessage
  if (!last) return 'No messages yet'
  const text = last.deleted ? 'Message deleted' : last.body
  if (last.authorId === meId) return `You: ${text}`
  return conversation.kind === 'group'
    ? `${last.authorName.split(' ')[0]}: ${text}`
    : text
}

// Every word somewhere in its name or in the name of somebody in it.
export function searchConversations(
  conversations: Conversation[],
  query: string,
  meId: string,
): Conversation[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return conversations
  return conversations.filter(conversation => {
    const text = [
      conversationTitle(conversation, meId),
      ...conversation.people
        .filter(person => person.userId !== meId)
        .map(person => `${person.fullName ?? ''} ${person.email ?? ''}`),
    ]
      .join(' ')
      .toLowerCase()
    return words.every(word => text.includes(word))
  })
}

// Muted ones wait without asking for attention; of the ones that only tell of
// mentions, those are what counts.
const waitingIn = (conversation: Conversation) =>
  conversation.notify === 'none'
    ? 0
    : conversation.notify === 'mentions'
      ? conversation.unreadMentions
      : conversation.unread

export const unreadConversations = (conversations: Conversation[]) =>
  conversations.filter(c => waitingIn(c) > 0).length

export const unreadMessages = (conversations: Conversation[]) =>
  conversations.reduce((sum, c) => sum + waitingIn(c), 0)

const dayKey = (at: Date) =>
  `${at.getFullYear()}-${at.getMonth()}-${at.getDate()}`

export function dayLabel(iso: string, now = new Date()): string {
  const at = new Date(iso)
  if (dayKey(at) === dayKey(now)) return 'Today'
  const yesterday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate() - 1,
  )
  if (dayKey(at) === dayKey(yesterday)) return 'Yesterday'
  return at.toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  })
}

export const clockTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('en-US', {
    hour: 'numeric',
    minute: '2-digit',
  })

// When the last message was, short enough for the list.
export function listTime(iso: string, now = new Date()): string {
  const at = new Date(iso)
  if (dayKey(at) === dayKey(now)) return clockTime(iso)
  const label = dayLabel(iso, now)
  if (label === 'Yesterday') return label
  return at.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(at.getFullYear() !== now.getFullYear() && { year: 'numeric' }),
  })
}

const SAME_BREATH_MS = 5 * 60_000

export type ThreadLine = {
  message: Message
  // A day starts with this message.
  day: string | null
  // The first one written while this person was not looking.
  isFirstNew: boolean
  // Shows who wrote it; the ones right after by the same person don't.
  startsGroup: boolean
}

// `messages` oldest first. `firstNewId` is where the new ones begin.
export function threadLines(
  messages: Message[],
  firstNewId: string | null,
  now = new Date(),
): ThreadLine[] {
  return messages.map((message, index) => {
    const before = messages[index - 1]
    const day = dayLabel(message.createdAt, now)
    const newDay = !before || dayLabel(before.createdAt, now) !== day
    const isFirstNew = message.id === firstNewId
    return {
      message,
      day: newDay ? day : null,
      isFirstNew,
      startsGroup:
        newDay ||
        isFirstNew ||
        before.kind !== 'text' ||
        before.authorId !== message.authorId ||
        before.authorName !== message.authorName ||
        Date.parse(message.createdAt) - Date.parse(before.createdAt) >
          SAME_BREATH_MS,
    }
  })
}

// The first message by somebody else after `readUntil`.
export const firstUnread = (
  messages: Message[],
  readUntil: string,
  meId: string,
): string | null =>
  messages.find(
    message =>
      message.kind === 'text' &&
      !message.deletedAt &&
      message.authorId !== meId &&
      Date.parse(message.createdAt) > Date.parse(readUntil),
  )?.id ?? null

export type Receipt = 'sending' | 'sent' | 'delivered' | 'seen'

// How far one's own message got, for its ticks. In a group everybody counts, as
// far as they are still in it. Null for what somebody else wrote, what was
// deleted, and what failed and says so itself.
//
// Nobody confirms a delivery: a message is taken as delivered once the other
// person's app was open at that time or later, which their presence tells.
export function receiptOf(
  conversation: Conversation,
  message: Pick<Message, 'authorId' | 'createdAt'> &
    Partial<Pick<Message, 'deletedAt' | 'state' | 'threadRootId'>>,
  meId: string,
  presence: { rows: ReadonlyMap<string, PresenceRow>; now: number },
): Receipt | null {
  if (message.authorId !== meId || message.deletedAt) return null
  if (message.state) return message.state === 'failed' ? null : 'sending'
  // Of a large group not everybody is known here.
  if (conversation.people.length < conversation.peopleCount) return 'sent'
  const others = conversation.people.filter(p => p.userId !== meId)
  const present = others.filter(p => p.kind !== null)
  const readers = present.length > 0 ? present : others
  if (readers.length === 0) return 'sent'
  const at = Date.parse(message.createdAt)
  const hasRead = (p: ConversationPerson) => Date.parse(p.lastReadAt) >= at
  // Reading the conversation is not reading its threads.
  if (!message.threadRootId && readers.every(hasRead)) return 'seen'
  const hasIt = (p: ConversationPerson) => {
    const row = presence.rows.get(p.userId)
    return (
      hasRead(p) ||
      (row !== undefined &&
        (Date.parse(row.seen_at) >= at ||
          presenceOf(row, presence.now) !== 'offline'))
    )
  }
  return readers.every(hasIt) ? 'delivered' : 'sent'
}

// Who has read a conversation as far as this message.
export const seenBy = (
  conversation: Conversation,
  message: Message,
  meId: string,
) =>
  conversation.people.filter(
    p =>
      p.userId !== meId &&
      Date.parse(p.lastReadAt) >= Date.parse(message.createdAt),
  )

// How many by somebody else came after `since`.
export const countNewer = (
  messages: Message[],
  since: string | null,
  meId: string,
) =>
  since === null
    ? 0
    : messages.filter(
        m =>
          m.kind === 'text' &&
          !m.deletedAt &&
          m.authorId !== meId &&
          Date.parse(m.createdAt) > Date.parse(since),
      ).length

// The last thing this person wrote, for correcting it with the up arrow.
export const lastOwn = (messages: Message[], meId: string) =>
  messages
    .filter(m => m.kind === 'text' && !m.deletedAt && m.authorId === meId)
    .at(-1)

// Under one's own last message: who has read as far as that. Null when the last
// thing written is not one's own, or nobody has.
export function seenLabel(
  conversation: Conversation,
  messages: Message[],
  meId: string,
): string | null {
  const last = messages.filter(m => m.kind === 'text').at(-1)
  // Of a large group not everybody is known here.
  if (conversation.people.length < conversation.peopleCount) return null
  if (!last || last.authorId !== meId || last.state || last.deletedAt)
    return null
  const others = conversation.people.filter(p => p.userId !== meId)
  const seen = seenBy(conversation, last, meId)
  if (seen.length === 0) return null
  if (conversation.kind === 'direct') return 'Seen'
  return seen.length === others.length
    ? 'Seen by everyone'
    : `Seen by ${seen.map(p => nameOf(p).split(' ')[0]).join(', ')}`
}
