import { renderToStaticMarkup } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MessageBody } from '@/components/messages/MessageBody'
import { MessageActions, MessageItem } from '@/components/messages/MessageItem'
import { MessageReactions } from '@/components/messages/MessageReactions'
import { MessageTicks } from '@/components/messages/MessageTicks'
import { MessagesIcon } from '@/components/messages/MessagesIcon'
import {
  Message,
  Receipt,
  rowToMessage,
  MessageRow,
} from '@/lib/messages/messages'

const context = vi.hoisted(() => ({ value: null as unknown }))
vi.mock('@/components/messages/ChatContext', () => ({
  useChatContext: () => context.value,
  useChatHere: () => ({ presence: { rows: new Map(), now: 0 } }),
}))

describe('the navigation', () => {
  beforeEach(() => {
    context.value = null
  })
  const icon = () => renderToStaticMarkup(<MessagesIcon size={16} />)
  const waiting = (notify: string) => ({
    conversations: [{ id: 'c', unread: 3, unreadMentions: 0, notify }],
  })

  it('has a dot only while something waits', () => {
    expect(icon()).not.toContain('Unread')
    context.value = waiting('none')
    expect(icon()).not.toContain('Unread')
    context.value = waiting('all')
    expect(icon()).toContain('Unread')
  })
})

describe('the text of a message', () => {
  const html = (body: string, mentions: string[] = []) =>
    renderToStaticMarkup(
      <MessageBody body={body} mentions={mentions} myName="Me Myself" />,
    )

  it('shows what was typed and never runs it', () => {
    const out = html(
      '<img src=x onerror=alert(1)> **<script>x</script>** [a](javascript:alert(1))',
    )
    expect(out).not.toMatch(/<(img|script)/)
    expect(out).not.toContain('href')
    expect(out).toContain('&lt;script&gt;')
  })

  it('opens links in a new tab that knows nothing of this one', () => {
    const out = html('See https://x.co/a?b="c')
    expect(out).toContain('href="https://x.co/a?b="')
    expect(out).toContain('rel="noopener noreferrer"')
  })

  it('makes real lists and code', () => {
    const out = html('- a\n- **b**\n```\n<i>\n```')
    expect(out).toMatch(/<ul[^>]*><li[^>]*>a<\/li><li[^>]*><strong[^>]*>b/)
    expect(out).toMatch(/<pre[^>]*>[^]*&lt;i&gt;/)
  })

  it('marks one’s own name apart from others’', () => {
    expect(html('@Me Myself hi', ['@Me Myself'])).toContain('bg-amber-100')
    expect(html('@Sara hi', ['@Sara'])).not.toContain('bg-amber-100')
  })
})

describe('a message', () => {
  const html = (authorId: string, own: Partial<Message> = {}) =>
    renderToStaticMarkup(
      <MessageItem
        line={{
          message: {
            ...rowToMessage({
              id: 'm',
              conversation_id: 'c',
              kind: 'text',
              body: 'Hello',
              author_id: authorId,
              author_name: 'Sara',
              created_at: '2026-12-26T10:00:00Z',
            } as unknown as MessageRow),
            ...own,
          },
          day: null,
          isFirstNew: false,
          startsGroup: true,
        }}
        people={new Map()}
        nameOfId={() => 'Sara'}
        me={{ id: 'me', name: 'Me' }}
        quoted={null}
        receipt={null}
        isSaved={false}
        isHighlighted={false}
        mayRemoveAny={false}
        compact={false}
        actions={{} as MessageActions}
      />,
    )

  it('is on the right when it is one’s own, on the left with a name when not', () => {
    expect(html('me')).toContain('justify-end')
    expect(html('me')).not.toContain('Sara')
    expect(html('sara')).not.toContain('justify-end')
    expect(html('sara')).toContain('Sara')
  })

  it('can be cancelled only until it is on its way', () => {
    expect(html('me', { state: 'sending' })).toContain('Cancel sending')
    expect(html('me', { state: 'sending', isPosting: true })).not.toContain(
      'Cancel sending',
    )
    expect(html('me')).not.toContain('Cancel sending')
  })
})

describe('the ticks', () => {
  const html = (receipt: Receipt) =>
    renderToStaticMarkup(<MessageTicks receipt={receipt} />)

  it('are one when sent, two when delivered, blue when seen', () => {
    expect(html('sent')).toContain('lucide-check"')
    expect(html('delivered')).toContain('lucide-check-check')
    expect(html('delivered')).not.toContain('text-sky')
    expect(html('seen')).toContain('lucide-check-check')
    expect(html('seen')).toContain('text-sky')
  })
})

describe('reactions', () => {
  it('say who, and which are one’s own', () => {
    const message: Message = rowToMessage({
      id: 'm',
      conversation_id: 'c',
      kind: 'text',
      reactions: { '👍': ['me', 'sara'], '🎉': ['sara'] },
    } as unknown as MessageRow)
    const out = renderToStaticMarkup(
      <MessageReactions
        message={message}
        meId="me"
        nameOfId={() => 'Sara'}
        onReact={() => {}}
      />,
    )
    expect(out.match(/aria-pressed="true"/g)).toHaveLength(1)
    expect(out).toContain('Sara')
  })
})
