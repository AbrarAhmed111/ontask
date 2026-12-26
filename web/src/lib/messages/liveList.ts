import { plainText } from '@/lib/messages/format'
import type {
  Conversation,
  ConversationRow,
  Message,
} from '@/lib/messages/messages'

// What a change that arrives over realtime means for the list of conversations.
// Most of them (a new message, somebody read something) are put in place here:
// asking the server for the whole list each time would have everybody in a large
// group do so for every message.

export function messagePreview(
  message: Pick<Message, 'body' | 'files'>,
): string {
  const text = plainText(message.body).slice(0, 200)
  if (text) return text
  const { files } = message
  if (files.length > 1) return `Sent ${files.length} files`
  if (files.length === 0) return ''
  if (files[0].duration !== null) return 'Sent a voice message'
  return files[0].type.startsWith('image/')
    ? 'Sent an image'
    : `Sent ${files[0].name}`
}

const REFETCH = 'refetch' as const
type Result = Conversation[] | typeof REFETCH

const replace = (
  list: Conversation[],
  id: string,
  change: Partial<Conversation>,
) => list.map(c => (c.id === id ? { ...c, ...change } : c))

export function withMessage(
  list: Conversation[],
  message: Message,
  isNew: boolean,
  meId: string,
): Result {
  if (message.kind !== 'text' || message.threadRootId) return list
  const conversation = list.find(c => c.id === message.conversationId)
  if (!conversation) return REFETCH
  const at = Date.parse(message.createdAt)
  const last = conversation.lastMessageAt
    ? Date.parse(conversation.lastMessageAt)
    : 0
  if (!isNew) {
    // Edited or taken back: the line in the list and the number may change.
    return at >= last && (message.editedAt || message.deletedAt)
      ? REFETCH
      : list
  }
  if (at <= last) return list
  const mine = message.authorId === meId
  const unread = !mine && at > Date.parse(conversation.lastReadAt)
  const mentioned = message.mentionsAll || message.mentions.includes(meId)
  const next: Conversation = {
    ...conversation,
    lastMessageAt: message.createdAt,
    lastMessage: {
      authorId: message.authorId,
      authorName: message.authorName,
      body: messagePreview(message),
      deleted: false,
    },
    archived: false,
    unread: mine ? 0 : Math.min(100, conversation.unread + (unread ? 1 : 0)),
    unreadMentions: mine
      ? 0
      : conversation.unreadMentions + (unread && mentioned ? 1 : 0),
    lastReadAt: mine ? message.createdAt : conversation.lastReadAt,
  }
  return [next, ...list.filter(c => c.id !== next.id)]
}

type MemberRow = {
  conversation_id?: string
  user_id?: string
  last_read_at?: string
  role?: string
  notify?: string
  pinned?: boolean
  archived_at?: string | null
}

export function withMemberChange(
  list: Conversation[],
  row: MemberRow,
  meId: string,
): Result {
  const conversation = list.find(c => c.id === row.conversation_id)
  if (!conversation || !row.last_read_at) return REFETCH
  if (row.user_id === meId) {
    const same =
      row.notify === conversation.notify &&
      row.pinned === conversation.pinned &&
      Boolean(row.archived_at) === conversation.archived &&
      // In General it is the role in the workspace that counts.
      (conversation.isGeneral ||
        (row.role === 'admin') === conversation.isAdmin)
    if (!same) return REFETCH
    const isAll =
      !conversation.lastMessageAt ||
      Date.parse(row.last_read_at) >= Date.parse(conversation.lastMessageAt)
    if (!isAll)
      return Date.parse(row.last_read_at) > Date.parse(conversation.lastReadAt)
        ? REFETCH
        : list
    return replace(list, conversation.id, {
      unread: 0,
      unreadMentions: 0,
      lastReadAt: row.last_read_at,
    })
  }
  const person = conversation.people.find(p => p.userId === row.user_id)
  // Somebody of a large group who is not listed here.
  if (!person) return list
  if (person.isAdmin !== (row.role === 'admin')) return REFETCH
  return replace(list, conversation.id, {
    people: conversation.people.map(p =>
      p === person ? { ...p, lastReadAt: row.last_read_at! } : p,
    ),
  })
}

// Every message touches its conversation; only the rest is of interest here.
export function withConversationChange(
  list: Conversation[],
  row: Partial<ConversationRow>,
): Result {
  const known = list.find(c => c.id === row.id)
  if (!known) return REFETCH
  return known.name === row.name &&
    known.description === row.description &&
    known.avatarPath === row.avatar_path &&
    known.posting === row.posting &&
    known.adding === row.adding &&
    known.editing === row.editing &&
    known.createdBy === row.created_by
    ? list
    : REFETCH
}

export type { MemberRow }
