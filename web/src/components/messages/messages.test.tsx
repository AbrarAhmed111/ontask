import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ConversationList } from '@/components/messages/ConversationList'
import { MessageLine } from '@/components/messages/MessageLine'
import { MessagesIcon } from '@/components/messages/MessagesIcon'
import type { Conversation, Message } from '@/lib/messages/messages'

const context = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/components/messages/MessagesContext', () => ({
  useMessagesContext: () => context.value,
}))

const conversation = (values: Partial<Conversation> = {}): Conversation => ({
  id: 'g1',
  kind: 'group',
  name: 'Launch',
  createdBy: 'me',
  createdAt: '2026-12-01T00:00:00Z',
  lastMessageAt: '2026-12-26T10:00:00Z',
  lastMessage: {
    authorId: 'sara',
    authorName: 'Sara Khan',
    body: 'Ready?',
    deleted: false,
  },
  unread: 120,
  lastReadAt: '2026-12-26T09:00:00Z',
  muted: false,
  people: [],
  ...values,
})

describe('the navigation', () => {
  beforeEach(() => {
    context.value = null
  })
  const icon = () => renderToStaticMarkup(<MessagesIcon size={16} />)

  it('has a dot only while something waits', () => {
    expect(icon()).not.toContain('Unread')
    context.value = { conversations: [conversation({ muted: true })] }
    expect(icon()).not.toContain('Unread')
    context.value = { conversations: [conversation()] }
    expect(icon()).toContain('Unread')
  })
})

describe('the list', () => {
  it('shows who wrote last and how many wait', () => {
    const html = renderToStaticMarkup(
      <ConversationList
        conversations={[conversation()]}
        openId="g1"
        meId="me"
        onlineUserIds={new Set()}
        onOpen={() => {}}
      />,
    )
    expect(html).toContain('Launch')
    expect(html).toContain('Sara: Ready?')
    expect(html).toContain('99+')
    expect(html).toContain('aria-current')
  })
})

describe('a message', () => {
  const render = (values: Partial<Message>, isMine = false) =>
    renderToStaticMarkup(
      <MessageLine
        line={{
          message: {
            id: 'm1',
            authorId: 'sara',
            authorName: 'Sara Khan',
            kind: 'text',
            body: 'Hello',
            createdAt: '2026-12-26T10:00:00Z',
            editedAt: null,
            deletedAt: null,
            ...values,
          },
          day: null,
          isFirstNew: false,
          startsGroup: true,
        }}
        author={undefined}
        isMine={isMine}
        onEdit={async () => true}
        onDelete={() => {}}
        onRetry={() => {}}
        onDiscard={() => {}}
      />,
    )

  it('is text, whatever is written in it', () => {
    const html = render({ body: '<img src=x onerror=alert(1)> https://x.co' })
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;img')
    expect(html).toContain('href="https://x.co"')
    expect(html).toContain('rel="noopener noreferrer"')
  })

  it('can be changed by whoever wrote it, once it was sent', () => {
    expect(render({})).not.toContain('Edit message')
    expect(render({}, true)).toContain('Edit message')
    expect(render({ state: 'sending' }, true)).not.toContain('Edit message')
    expect(
      render({ deletedAt: '2026-12-26T11:00:00Z', body: '' }, true),
    ).not.toContain('Edit message')
  })

  it('says when it is gone, changed or not sent', () => {
    expect(render({ deletedAt: '2026-12-26T11:00:00Z', body: '' })).toContain(
      'Message deleted',
    )
    expect(render({ editedAt: '2026-12-26T11:00:00Z' })).toContain('(edited)')
    expect(render({ state: 'failed' }, true)).toContain('Try again')
  })

  it('names somebody who left as they were named', () => {
    expect(render({ authorId: null })).toContain('Sara Khan')
    expect(render({ kind: 'info', body: 'left' })).toContain('left')
  })
})
