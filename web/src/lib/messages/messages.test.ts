import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  Conversation,
  Message,
  conversationPreview,
  conversationTitle,
  dayLabel,
  firstUnread,
  linkParts,
  listTime,
  mayWriteIn,
  searchConversations,
  seenLabel,
  threadLines,
  unreadConversations,
} from '@/lib/messages/messages'
import {
  isBeingRead,
  setOpenConversation,
} from '@/lib/messages/openConversation'

const person = (userId: string, fullName: string, values = {}) => ({
  userId,
  fullName,
  email: `${userId}@x.co`,
  avatarUrl: null,
  lastReadAt: '2026-12-26T09:00:00Z',
  inWorkspace: true,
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
    expect(preview(conversation(last('sara', 'One\n\ntwo')))).toBe('One two')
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
        group({ unread: 2, muted: true }),
        conversation(),
      ]),
    ).toBe(1)
  })

  it('cannot go on once the other person left', () => {
    const left = person('sara', 'Sara Khan', { inWorkspace: false })
    expect(mayWriteIn(conversation(), 'me')).toBe(true)
    expect(
      mayWriteIn(conversation({ people: [person('me', 'Me'), left] }), 'me'),
    ).toBe(false)
    expect(
      mayWriteIn(conversation({ people: [person('me', 'Me')] }), 'me'),
    ).toBe(false)
    expect(mayWriteIn(group({ people: [person('me', 'Me')] }), 'me')).toBe(true)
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
})

describe('links in a message', () => {
  const links = (text: string) =>
    linkParts(text).flatMap(part => part.href ?? [])

  it('finds web addresses and leaves the sentence around them', () => {
    expect(linkParts('See https://x.co/a?b=1, then (http://y.co).')).toEqual([
      { text: 'See ' },
      { text: 'https://x.co/a?b=1', href: 'https://x.co/a?b=1' },
      { text: ', then (' },
      { text: 'http://y.co', href: 'http://y.co' },
      { text: ').' },
    ])
    expect(links('https://en.wikipedia.org/wiki/Go_(game)')).toEqual([
      'https://en.wikipedia.org/wiki/Go_(game)',
    ])
  })

  it('makes a link of nothing else', () => {
    for (const text of [
      'javascript:alert(1)',
      'data:text/html,x',
      'https://',
      'www.x.co',
      '<a href="x">',
    ])
      expect(linkParts(text)).toEqual([{ text }])
    expect(links('https://x.co"onclick="y')).toEqual(['https://x.co'])
    expect(linkParts('')).toEqual([])
  })
})

describe('the conversation on screen', () => {
  afterEach(() => {
    setOpenConversation(null)
    vi.unstubAllGlobals()
  })
  const look = (visibilityState: string, focused: boolean) =>
    vi.stubGlobal('document', { visibilityState, hasFocus: () => focused })

  it('is not announced while somebody looks at it', () => {
    look('visible', true)
    expect(isBeingRead('conversation', 'c1')).toBe(false)
    setOpenConversation('c1')
    expect(isBeingRead('conversation', 'c1')).toBe(true)
    expect(isBeingRead('conversation', 'c2')).toBe(false)
    expect(isBeingRead('task', 'c1')).toBe(false)
    look('visible', false)
    expect(isBeingRead('conversation', 'c1')).toBe(false)
    look('hidden', true)
    expect(isBeingRead('conversation', 'c1')).toBe(false)
  })
})
