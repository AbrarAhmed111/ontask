// Conversations between the members of a workspace
// (supabase/migrations/20261229120000_messaging.sql). Only those in one can
// read it, so everything here is about the signed-in person's own.

export type ConversationPerson = {
  userId: string
  fullName: string | null
  email: string | null
  avatarUrl: string | null
  lastReadAt: string
  // False once they left the workspace: a direct message with them can be read,
  // not continued.
  inWorkspace: boolean
}

export type Conversation = {
  id: string
  kind: 'direct' | 'group'
  name: string | null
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
  lastReadAt: string
  muted: boolean
  people: ConversationPerson[]
}

export type ConversationRow = {
  id: string
  kind: 'direct' | 'group'
  name: string | null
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
  last_read_at: string
  muted: boolean
  people:
    | {
        user_id: string
        full_name: string | null
        email: string | null
        avatar_url: string | null
        last_read_at: string
        in_workspace: boolean
      }[]
    | null
}

export const rowToConversation = (row: ConversationRow): Conversation => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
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
  muted: row.muted,
  people: (row.people ?? []).map(person => ({
    userId: person.user_id,
    fullName: person.full_name,
    email: person.email,
    avatarUrl: person.avatar_url,
    lastReadAt: person.last_read_at,
    inWorkspace: person.in_workspace,
  })),
})

export type Message = {
  id: string
  authorId: string | null
  authorName: string
  kind: 'text' | 'info'
  body: string
  createdAt: string
  editedAt: string | null
  deletedAt: string | null
  // Only for one's own that the server has not confirmed.
  state?: 'sending' | 'failed'
}

export type MessageRow = {
  id: string
  author_id: string | null
  author_name: string
  kind: 'text' | 'info'
  body: string
  created_at: string
  edited_at: string | null
  deleted_at: string | null
}

export const rowToMessage = (row: MessageRow): Message => ({
  id: row.id,
  authorId: row.author_id,
  authorName: row.author_name,
  kind: row.kind,
  body: row.body,
  createdAt: row.created_at,
  editedAt: row.edited_at,
  deletedAt: row.deleted_at,
})

export const MAX_MESSAGE = 4000

export const nameOf = (person: ConversationPerson) =>
  person.fullName || person.email || 'Former member'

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

export const mayWriteIn = (conversation: Conversation, meId: string) =>
  conversation.kind === 'group' ||
  Boolean(otherPerson(conversation, meId)?.inWorkspace)

// The line under a conversation's name in the list.
export function conversationPreview(
  conversation: Conversation,
  meId: string,
): string {
  const last = conversation.lastMessage
  if (!last) return 'No messages yet'
  const text = last.deleted ? 'Message deleted' : last.body.replace(/\s+/g, ' ')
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

// Muted ones wait without asking for attention.
export const unreadConversations = (conversations: Conversation[]) =>
  conversations.filter(c => c.unread > 0 && !c.muted).length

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

// Under one's own last message: who has read as far as that. Null when the last
// thing written is not one's own, or nobody has.
export function seenLabel(
  conversation: Conversation,
  messages: Message[],
  meId: string,
): string | null {
  const last = messages.filter(m => m.kind === 'text').at(-1)
  if (!last || last.authorId !== meId || last.state || last.deletedAt)
    return null
  const sentAt = Date.parse(last.createdAt)
  const others = conversation.people.filter(p => p.userId !== meId)
  const seen = others.filter(p => Date.parse(p.lastReadAt) >= sentAt)
  if (seen.length === 0) return null
  if (conversation.kind === 'direct') return 'Seen'
  return seen.length === others.length
    ? 'Seen by everyone'
    : `Seen by ${seen.map(p => nameOf(p).split(' ')[0]).join(', ')}`
}

export type TextPart = { text: string; href?: string }

const LINK = /https?:\/\/[^\s<>"']+/gi
// What usually belongs to the sentence around a link and not to the link.
const TRAILING = /[.,;:!?)\]}]+$/

// A message is plain text; only web addresses in it become links.
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = []
  let from = 0
  for (const match of text.matchAll(LINK)) {
    let link = match[0]
    const tail = link.match(TRAILING)?.[0] ?? ''
    // Keeps the bracket of an address that has one of its own: …/Name_(thing)
    if (tail && !(tail === ')' && link.includes('(')))
      link = link.slice(0, -tail.length)
    if (!/^https?:\/\/[^/]/i.test(link)) continue
    if (match.index > from) parts.push({ text: text.slice(from, match.index) })
    parts.push({ text: link, href: link })
    from = match.index + link.length
  }
  if (from < text.length) parts.push({ text: text.slice(from) })
  return parts
}
