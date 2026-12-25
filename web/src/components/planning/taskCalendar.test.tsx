import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TaskCalendar } from '@/components/planning/TaskCalendar'
import type { WorkspaceEvent, WorkspaceTask } from '@/types/workspace'

const task = (over: Partial<WorkspaceTask>): WorkspaceTask => ({
  id: over.name ?? 't',
  workspaceId: 'ws-1',
  parentTaskId: null,
  goalId: null,
  createdBy: 'me',
  assignedTo: null,
  name: 'Write the copy',
  description: null,
  plannedMinutes: null,
  workedSeconds: 0,
  status: 'queued',
  startedAt: null,
  completedAt: null,
  ...over,
})
const standup = {
  id: 'standup',
  title: 'Standup',
  workspaceSlug: 'acme',
  startsOn: '2026-12-21',
  startTime: '10:00:00',
  timezone: 'UTC',
  recurrence: 'weekdays',
  status: 'scheduled',
} as unknown as WorkspaceEvent

const calendar = (
  tasks: WorkspaceTask[],
  events: WorkspaceEvent[] = [],
  now = '2026-12-25T09:00:00Z',
) =>
  renderToStaticMarkup(
    <TaskCalendar
      tasks={tasks}
      events={events}
      timeZone="UTC"
      now={new Date(now).getTime()}
      onMove={() => {}}
      onOpen={() => {}}
      onAdd={() => {}}
    />,
  )

// One day's cell, from its label to the next one's.
const day = (html: string, label: string) => {
  const from = html.indexOf(`aria-label="${label},`)
  expect(from, `${label} is shown`).toBeGreaterThan(-1)
  return html.slice(from, html.indexOf('</li>', from))
}

describe('TaskCalendar', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('shows whole weeks around the month, with today marked', () => {
    const html = calendar([])
    expect(html).toContain('December 2026')
    expect(html.match(/<li/g)).toHaveLength(35)
    expect(day(html, 'Friday, December 25')).toContain('aria-current="date"')
    expect(html.match(/aria-current="date"/g)).toHaveLength(1)
    expect(day(html, 'Sunday, January 3')).toContain('max-sm:hidden')
  })

  it('puts tasks and events on their days, events first', () => {
    const html = calendar(
      [task({ name: 'Ship it', dueOn: '2026-12-28', dueTime: '09:30:00' })],
      [standup],
    )
    const monday = day(html, 'Monday, December 28')
    expect(monday).toContain('2 items')
    expect(monday.indexOf('Standup')).toBeLessThan(monday.indexOf('Ship it'))
    expect(monday).toContain('9:30 AM')
    expect(day(html, 'Sunday, December 27')).toContain('nothing')
  })

  it('tells late, open and finished tasks apart', () => {
    const html = calendar([
      task({ name: 'Late', dueOn: '2026-12-24' }),
      task({ name: 'Open', dueOn: '2026-12-26' }),
      task({ name: 'Finished', dueOn: '2026-12-23', status: 'completed' }),
    ])
    expect(day(html, 'Thursday, December 24')).toContain('text-coral')
    expect(day(html, 'Saturday, December 26')).not.toContain('text-coral')
    const finished = day(html, 'Wednesday, December 23')
    expect(finished).toContain('aria-label="Done"')
    expect(finished).toContain('line-through')
    expect(finished).not.toContain('text-coral')
  })

  it('folds a busy day in a month, and never in a week', () => {
    const busy = Array.from({ length: 6 }, (_, i) =>
      task({ name: `Job ${i}`, dueOn: '2026-12-29' }),
    )
    const month = day(calendar(busy), 'Tuesday, December 29')
    expect(month).toContain('2 more')
    expect(month).toContain('6 items')
    expect(month.match(/data-handle/g)).toHaveLength(4)

    // A phone starts on the week.
    vi.stubGlobal('window', { innerWidth: 390 })
    const week = calendar(
      busy.map(t => ({ ...t, dueOn: '2026-12-26' })),
      [],
    )
    expect(week.match(/<li/g)).toHaveLength(7)
    expect(week.match(/data-handle/g)).toHaveLength(6)
    expect(week).not.toContain('more<')
  })

  it('says how many open tasks it cannot show', () => {
    expect(
      calendar([task({ name: 'A' }), task({ name: 'B', status: 'skipped' })]),
    ).toContain('1 open task has no due date')
    expect(calendar([task({ dueOn: '2026-12-26' })])).not.toContain(
      'no due date',
    )
  })
})
