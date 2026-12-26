import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Conversation,
  ConversationPerson,
  Message,
  conversationPreview,
  conversationTitle,
  countNewer,
  dayLabel,
  firstUnread,
  filterConversations,
  lastOwn,
  listTime,
  pinnedFirst,
  receiptOf,
  searchConversations,
  seenLabel,
  threadLines,
  unreadConversations,
  unreadMessages,
  whyReadOnly,
} from '@/lib/messages/messages'
import type { PresenceRow } from '@/lib/messages/presence'
import {
  isBeingRead,
  setChatQuiet,
  showConversation,
} from '@/lib/messages/openConversation'

const person = (
  userId: string,
  fullName: string,
  values: Partial<ConversationPerson> = {},
): ConversationPerson => ({
  userId,
  fullName,
  email: `${userId}@x.co`,
  avatarUrl: null,
  lastReadAt: '2026-12-26T09:00:00Z',
  inWorkspace: true,
  kind: 'member',
  isAdmin: false,
  ...values,
})
const conversation = (values: Partial<Conversation> = {}): Conversation => ({
  id: 'c1',
  kind: 'direct',
  name: null,
  createdBy: 'me',
  createdAt: '2026-12-01T00:00:00Z',
  lastMessageAt: '2026-12-26T10:00:00Z',
  lastMessage: null,
  unread: 0,
  lastReadAt: '2026-12-26T09:00:00Z',
  muted: false,
  description: null,
  avatarPath: null,
  isGeneral: false,
  unreadMentions: 0,
  notify: 'all',
  pinned: false,
  archived: false,
  posting: 'everyone',
  adding: 'everyone',
  editing: 'everyone',
  isAdmin: false,
  canWrite: true,
  canAdd: true,
  canEdit: true,
  blocked: false,
  peopleCount: 0,
  people: [person('me', 'Me Myself'), person('sara', 'Sara Khan')],
  ...values,
})
const group = (values: Partial<Conversation> = {}) =>
  conversation({
    id: 'g1',
    kind: 'group',
    name: 'Launch',
    people: [
      person('me', 'Me Myself'),
      person('sara', 'Sara Khan'),
      person('omar', 'Omar Ali'),
    ],
    ...values,
  })
// Local clock times, so that the days are the same wherever this runs.
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString()
const now = new Date(2026, 11, 26, 12)
const message = (
  id: string,
  createdAt: string,
  values: Partial<Message> = {},
): Message => ({
  id,
  authorId: 'sara',
  authorName: 'Sara Khan',
  kind: 'text',
  body: 'Hello',
  createdAt,
  editedAt: null,
  deletedAt: null,
  conversationId: 'c1',
  replyToId: null,
  threadRootId: null,
  replyCount: 0,
  lastReplyAt: null,
  mentions: [],
  mentionsAll: false,
  reactions: {},
  files: [],
  forwarded: false,
  pinnedAt: null,
  ...values,
})

describe('a conversation in the list', () => {
  it('is named after the other person, or the group', () => {
    expect(conversationTitle(conversation(), 'me')).toBe('Sara Khan')
    expect(conversationTitle(group(), 'me')).toBe('Launch')
    expect(
      conversationTitle(
        conversation({ people: [person('me', 'Me Myself')] }),
        'me',
      ),
    ).toBe('Former member')
  })

  it('shows who said what last', () => {
    const last = (authorId: string, body: string, deleted = false) => ({
      lastMessage: { authorId, authorName: 'Sara Khan', body, deleted },
    })
    const preview = (c: Conversation) => conversationPreview(c, 'me')
    expect(preview(conversation())).toBe('No messages yet')
    expect(preview(conversation(last('sara', 'One two')))).toBe('One two')
    expect(preview(conversation(last('me', 'Yes')))).toBe('You: Yes')
    expect(preview(group(last('sara', 'Yes')))).toBe('Sara: Yes')
    expect(preview(conversation(last('sara', '', true)))).toBe(
      'Message deleted',
    )
  })

  it('is found by its name and by who is in it', () => {
    const all = [conversation(), group()]
    const found = (query: string) =>
      searchConversations(all, query, 'me').map(c => c.id)
    expect(found('')).toEqual(['c1', 'g1'])
    expect(found('omar')).toEqual(['g1'])
    expect(found('KHAN sara')).toEqual(['c1', 'g1'])
    expect(found('laun')).toEqual(['g1'])
    // Oneself is in every one of them.
    expect(found('myself')).toEqual([])
  })

  it('counts for the dot unless it is muted', () => {
    expect(
      unreadConversations([
        conversation({ unread: 3 }),
        group({ unread: 2, notify: 'none' }),
        group({ unread: 5, notify: 'mentions' }),
        group({ unread: 5, unreadMentions: 1, notify: 'mentions' }),
        conversation(),
      ]),
    ).toBe(2)
    expect(
      unreadMessages([
        conversation({ unread: 3 }),
        group({ unread: 2, notify: 'none' }),
        group({ unread: 5, unreadMentions: 1, notify: 'mentions' }),
      ]),
    ).toBe(4)
  })

  it('is sorted out by what somebody looks for', () => {
    const client = person('cleo', 'Cleo', { kind: 'client', email: null })
    const all = [
      conversation({ id: 'direct', unread: 1 }),
      group({ id: 'group', pinned: true }),
      conversation({ id: 'client', people: [person('me', 'Me'), client] }),
      group({ id: 'old', archived: true, unread: 0 }),
    ]
    const ids = (filter: Parameters<typeof filterConversations>[1]) =>
      filterConversations(all, filter).map(c => c.id)
    expect(ids('all')).toEqual(['direct', 'group', 'client'])
    expect(ids('unread')).toEqual(['direct'])
    expect(ids('direct')).toEqual(['direct', 'client'])
    expect(ids('groups')).toEqual(['group'])
    expect(ids('clients')).toEqual(['client'])
    expect(ids('pinned')).toEqual(['group'])
    expect(ids('archived')).toEqual(['old'])
    expect(pinnedFirst(all).map(c => c.id)[0]).toBe('group')
  })

  it('says why nothing can be written in it', () => {
    const why = (values: Partial<Conversation>) =>
      whyReadOnly(conversation({ canWrite: false, ...values }), 'me')
    expect(whyReadOnly(conversation(), 'me')).toBeNull()
    expect(why({ blocked: true })).toBe('You blocked Sara Khan.')
    expect(why({})).toBe('You can’t write to Sara Khan any more.')
    expect(why({ kind: 'group', posting: 'admins' })).toBe(
      'Only administrators write here.',
    )
  })

  it('never gives away the address of a client without a name', () => {
    const nameless = { fullName: null as unknown as string, email: null }
    const title = (kind: 'client' | null) =>
      conversationTitle(
        conversation({
          people: [person('cleo', '', { ...nameless, kind })],
        }),
        'me',
      )
    expect(title('client')).toBe('Someone')
    expect(title(null)).toBe('Former member')
  })
})

describe('days and times', () => {
  it('says today, yesterday, then the date', () => {
    expect(dayLabel(at(26, 1), now)).toBe('Today')
    expect(dayLabel(at(25, 23), now)).toBe('Yesterday')
    expect(dayLabel(at(24, 9), now)).toBe('Thursday, December 24')
    expect(dayLabel(new Date(2025, 11, 24).toISOString(), now)).toBe(
      'Wednesday, December 24, 2025',
    )
    expect(listTime(at(26, 9, 5), now)).toBe('9:05 AM')
    expect(listTime(at(25, 9), now)).toBe('Yesterday')
    expect(listTime(at(3, 9), now)).toBe('Dec 3')
  })
})

describe('a thread', () => {
  it('puts what one person wrote in one go together', () => {
    const lines = threadLines(
      [
        message('1', at(25, 23, 58)),
        message('2', at(26, 0, 1)),
        message('3', at(26, 0, 3)),
        message('4', at(26, 0, 9)),
        message('5', at(26, 0, 10), { authorId: 'me', authorName: 'Me' }),
        message('6', at(26, 0, 11), { kind: 'info' }),
        message('7', at(26, 0, 11)),
        message('8', at(26, 0, 12)),
      ],
      '8',
      now,
    )
    expect(lines.map(l => l.day)).toEqual([
      'Yesterday',
      'Today',
      ...Array(6).fill(null),
    ])
    expect(lines.filter(l => !l.startsGroup).map(l => l.message.id)).toEqual([
      '3',
    ])
    expect(lines.filter(l => l.isFirstNew).map(l => l.message.id)).toEqual([
      '8',
    ])
  })

  it('knows two former members apart', () => {
    const gone = { authorId: null }
    const lines = threadLines(
      [
        message('1', at(26, 9), { ...gone, authorName: 'Zed' }),
        message('2', at(26, 9), { ...gone, authorName: 'Ann' }),
      ],
      null,
      now,
    )
    expect(lines.map(l => l.startsGroup)).toEqual([true, true])
  })

  it('begins the new ones with what somebody else wrote', () => {
    const messages = [
      message('1', at(26, 9)),
      message('2', at(26, 10), { authorId: 'me' }),
      message('3', at(26, 10, 1), { kind: 'info' }),
      message('4', at(26, 10, 2), { deletedAt: at(26, 10, 3), body: '' }),
      message('5', at(26, 10, 5)),
      message('6', at(26, 10, 6)),
    ]
    expect(firstUnread(messages, at(26, 9), 'me')).toBe('5')
    expect(firstUnread(messages, at(26, 10, 6), 'me')).toBeNull()
  })

  it('says who has seen the last message', () => {
    const mine = [message('1', at(26, 9), { authorId: 'me' })]
    const read = (userId: string, name: string, hour: number) =>
      person(userId, name, { lastReadAt: at(26, hour) })
    const me = person('me', 'Me')
    const seen = (c: Conversation, m = mine) => seenLabel(c, m, 'me')
    expect(
      seen(conversation({ people: [me, read('sara', 'Sara Khan', 9)] })),
    ).toBe('Seen')
    expect(
      seen(conversation({ people: [me, read('sara', 'Sara Khan', 8)] })),
    ).toBeNull()
    const people = (omar: number) => [
      me,
      read('sara', 'Sara Khan', 10),
      read('omar', 'Omar Ali', omar),
    ]
    expect(seen(group({ people: people(8) }))).toBe('Seen by Sara')
    expect(seen(group({ people: people(9) }))).toBe('Seen by everyone')
    // Not under what somebody else wrote, nor under one on its way.
    expect(
      seen(group({ people: people(9) }), [message('1', at(26, 9))]),
    ).toBeNull()
    expect(
      seen(group({ people: people(9) }), [{ ...mine[0], state: 'sending' }]),
    ).toBeNull()
  })

  it('says how far one’s own message got', () => {
    const mine = message('1', at(26, 9), { authorId: 'me' })
    const me = person('me', 'Me', { lastReadAt: at(26, 9) })
    const reader = (id: string, hour: number, values = {}) =>
      person(id, id, { lastReadAt: at(26, hour), ...values })
    const now = Date.parse(at(26, 12))
    const here = (
      id: string,
      seenAt: string,
      state: PresenceRow['state'] = 'offline',
    ): [string, PresenceRow] => [
      id,
      { user_id: id, state, choice: 'auto', dnd_until: null, seen_at: seenAt },
    ]
    const receipt = (
      people: ConversationPerson[],
      rows: [string, PresenceRow][] = [],
      last = mine,
      values = {},
    ) =>
      receiptOf(
        conversation({
          people: [me, ...people],
          peopleCount: people.length + 1,
          ...values,
        }),
        last,
        'me',
        { rows: new Map(rows), now },
      )
    const sara = reader('sara', 8)
    expect(receipt([sara], [], { ...mine, state: 'sending' })).toBe('sending')
    expect(receipt([sara])).toBe('sent')
    // Their app was last open before it was written, or after.
    expect(receipt([sara], [here('sara', at(26, 8))])).toBe('sent')
    expect(receipt([sara], [here('sara', at(26, 10))])).toBe('delivered')
    // It is open now, and said so a moment before; or was shut without a word.
    const late = message('2', at(26, 12), { authorId: 'me' })
    const online = here('sara', at(26, 11, 59), 'online')
    expect(receipt([sara], [online], late)).toBe('delivered')
    const shut = here('sara', at(26, 11), 'online')
    expect(receipt([sara], [shut], late)).toBe('sent')
    expect(receipt([reader('sara', 9)])).toBe('seen')

    // A group is as far as the last of those who are still in it.
    const omar = reader('omar', 8)
    const both = [reader('sara', 9), omar]
    expect(receipt(both)).toBe('sent')
    expect(receipt(both, [here('omar', at(26, 10))])).toBe('delivered')
    expect(receipt([reader('sara', 9), reader('omar', 9)])).toBe('seen')
    expect(receipt([reader('sara', 9), { ...omar, kind: null }])).toBe('seen')
    // Of a large group not everybody is known, so nothing is claimed.
    expect(receipt(both, [], mine, { peopleCount: 40 })).toBe('sent')
    // Having read the conversation says nothing about its threads.
    const reply = { ...mine, threadRootId: 'root' }
    expect(receipt([reader('sara', 9)], [], reply)).toBe('delivered')

    expect(receipt([sara], [], { ...mine, state: 'failed' })).toBeNull()
    expect(receipt([sara], [], message('3', at(26, 9)))).toBeNull()
    expect(receipt([], [])).toBe('sent')
  })

  it('counts what came in below while somebody was reading further up', () => {
    const messages = [
      message('1', at(26, 9)),
      message('2', at(26, 10)),
      message('3', at(26, 10, 1), { authorId: 'me' }),
      message('4', at(26, 10, 2), { kind: 'info' }),
      message('5', at(26, 10, 3), { deletedAt: at(26, 10, 4) }),
      message('6', at(26, 10, 5)),
    ]
    expect(countNewer(messages, at(26, 9), 'me')).toBe(2)
    expect(countNewer(messages, at(26, 10, 5), 'me')).toBe(0)
    expect(countNewer(messages, null, 'me')).toBe(0)
  })

  it('finds the last thing somebody wrote themself', () => {
    const own = { authorId: 'me' }
    const messages = [
      message('1', at(26, 9), own),
      message('2', at(26, 10), { ...own, deletedAt: at(26, 11) }),
      message('3', at(26, 10, 1)),
    ]
    expect(lastOwn(messages, 'me')?.id).toBe('1')
    expect(lastOwn(messages, 'nobody')).toBeUndefined()
  })
})

describe('the conversation on screen', () => {
  afterEach(() => {
    setChatQuiet(false)
    vi.unstubAllGlobals()
  })
  const look = (visibilityState: string, focused: boolean) =>
    vi.stubGlobal('document', { visibilityState, hasFocus: () => focused })

  it('is not announced while somebody looks at it', () => {
    look('visible', true)
    expect(isBeingRead('conversation', 'c1')).toBe(false)
    const close = showConversation('c1')
    const closeWindow = showConversation('c1')
    expect(isBeingRead('conversation', 'c1')).toBe(true)
    expect(isBeingRead('conversation', 'c2')).toBe(false)
    expect(isBeingRead('task', 'c1')).toBe(false)
    look('visible', false)
    expect(isBeingRead('conversation', 'c1')).toBe(false)
    look('hidden', true)
    expect(isBeingRead('conversation', 'c1')).toBe(false)

    // Open in the Inbox and in a window: one of the two is still there.
    look('visible', true)
    close()
    expect(isBeingRead('conversation', 'c1')).toBe(true)
    closeWindow()
    expect(isBeingRead('conversation', 'c1')).toBe(false)
  })

  it('is not announced to somebody who asked not to be disturbed', () => {
    look('hidden', false)
    setChatQuiet(true)
    expect(isBeingRead('conversation', 'c2')).toBe(true)
    // Other things still are.
    expect(isBeingRead('task', 't1')).toBe(false)
  })
})
