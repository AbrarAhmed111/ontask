import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { DayTimeline, PlacedBlock } from '@/components/planning/DayTimeline'
import type { TimeBlock } from '@/lib/planning/timeline'
import type { WorkspaceEvent } from '@/types/workspace'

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
    const event = {
      id: 'e',
      title: 'Standup',
      workspaceName: 'Acme',
      workspaceSlug: 'acme',
      workspaceType: 'shared',
    } as WorkspaceEvent
    const html = render({
      blocks: [placed('a', 540, 600)],
      events: [
        {
          occurrence: { event, at: '2026-12-25T09:00:00Z' } as never,
          span: { start: 540, end: 570 },
        },
      ],
    })
    expect(styleOf(html, 'Block a')).toContain('width:50%')
    expect(html).toContain('title="Standup, 9:00 AM to 9:30 AM"')
    expect(html).toContain('9:00 AM, Acme')
  })

  it('shows where a new block would go', () => {
    expect(
      render({ ghost: { start: 600, end: 660, label: 'Call the bank' } }),
    ).toContain('Call the bank, 10:00 AM to 11:00 AM')
  })
})
