import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayTimeline, PlacedBlock } from '@/components/planning/DayTimeline'
import type { TimeBlock } from '@/lib/planning/timeline'

const nothing = () => {}
const placed = (
  id: string,
  start: number,
  end: number,
  over: Partial<TimeBlock> = {},
): PlacedBlock => ({
  block: {
    id,
    taskId: null,
    title: `Block ${id}`,
    startsAt: '',
    endsAt: '',
    task: null,
    ...over,
  },
  span: { start, end },
})
const render = (props: Partial<Parameters<typeof DayTimeline>[0]> = {}) =>
  renderToStaticMarkup(
    <DayTimeline
      blocks={[]}
      events={[]}
      nowMinute={600}
      ghost={null}
      onCreate={nothing}
      onChange={nothing}
      onOpen={nothing}
      onRemove={nothing}
      {...props}
    />,
  )
const styleOf = (html: string, name: string) =>
  html.match(
    new RegExp(`<li[^>]*style="([^"]*)"[^>]*><button[^>]*aria-label="${name},`),
  )?.[1]

describe('DayTimeline', () => {
  it('names each block with its time and how to use it', () => {
    const html = render({
      blocks: [
        placed('a', 540, 600),
        placed('b', 660, 675, {
          title: null,
          taskId: 't',
          task: { name: 'Fix login', slug: 'acme', accent: 'ocean' },
        }),
      ],
    })
    expect(html).toContain('aria-label="Block a, 9:00 AM to 10:00 AM"')
    expect(html).toContain('aria-label="Fix login, 11:00 AM to 11:15 AM"')
    expect(html).toContain('With Shift, they make it')
  })

  it('puts a block where its time is, and overlapping ones side by side', () => {
    const html = render({
      blocks: [placed('a', 540, 600), placed('b', 570, 630)],
    })
    expect(styleOf(html, 'Block a')).toBe(
      'top:576px;height:64px;left:0%;width:50%',
    )
    expect(styleOf(html, 'Block b')).toBe(
      'top:608px;height:64px;left:50%;width:50%',
    )
  })

  it('shares the width with an event at the same time', () => {
    const html = render({
      blocks: [placed('a', 540, 600)],
      events: [
        {
          id: 'e',
          title: 'Standup',
          note: 'Acme',
          href: '/workspaces/acme/events?event=e',
          joinUrl: null,
          span: { start: 540, end: 570 },
        },
      ],
    })
    expect(styleOf(html, 'Block a')).toContain('width:50%')
    expect(html).toContain('title="Standup, 9:00 AM to 9:30 AM"')
    expect(html).toContain('9:00 AM, Acme')
    expect(html).not.toContain('Join the call')
  })

  it('opens a meeting from Google in a new tab, and its call', () => {
    const html = render({
      events: [
        {
          id: 'google-1',
          title: 'Review',
          note: 'Google Calendar',
          href: 'https://www.google.com/calendar/event?eid=1',
          joinUrl: 'https://meet.google.com/abc-defg-hij',
          span: { start: 540, end: 555 },
        },
      ],
    })
    expect(
      html.match(/target="_blank" rel="noopener noreferrer"/g),
    ).toHaveLength(2)
    expect(html).toContain('aria-label="Join the call: Review"')
    expect(html).toContain('href="https://meet.google.com/abc-defg-hij"')
  })

  it('shows where a new block would go', () => {
    expect(
      render({ ghost: { start: 600, end: 660, label: 'Call the bank' } }),
    ).toContain('Call the bank, 10:00 AM to 11:00 AM')
  })
})
