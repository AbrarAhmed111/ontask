import {
  addDays,
  formatLocalDate,
  parseLocalDate,
  reportRange,
  shortDayLabel,
} from '@/lib/reports/report'
import {
  Named,
  NamedKind,
  createReferences,
  lastingReference,
  quote,
  shortNames,
} from '@/lib/ai/references'
import { count, day, dueShort, dueWords, listed } from '@/lib/ai/words'
import { daysBetween } from '@/lib/tasks/planning'
import type { ProjectHealth } from '@/types/workspace'

// The summary of a period on the Reports page and the weekly report. The
// database gathers what happened (workspace_brief_facts, supabase/migrations/
// 20261231120000_ai.sql); a model only words it. What needs attention is worked
// out here and never left to a model.

type Item = { id: string; name: string }
type TaskItem = { id: string; title: string; people: string[] }

export type BriefState = {
  open_count: number
  late_count: number
  soon_count: number
  blocked_count: number
  late: (TaskItem & { due_on: string })[]
  soon: (TaskItem & { due_on: string })[]
  unassigned: { id: string; title: string; due_on: string }[]
  blocked: (TaskItem & {
    reason: string
    since: string
    waiting_for: string[]
  })[]
  busy: { id: string; count: number }[]
  projects: (Item & {
    health: ProjectHealth | null
    due_on: string | null
    late: boolean
  })[]
  goals: (Item & { target_date: string })[]
}

export type BriefFacts = {
  workspace: string
  shared: boolean
  today: string
  as_of: string
  active: boolean
  people: Item[]
  finished_projects: Item[]
  finished_goals: Item[]
  worked_goals: Item[]
  finished_count: number
  finished_tasks: (TaskItem & { goal: string | null })[]
  // How things stand; null for a period that is over for some days.
  state: BriefState | null
}

export type Brief = { headline: string; summary: string[]; next: string[] }

// Empty until it is written for the first time.
export const readBriefFacts = (raw: unknown): BriefFacts | null =>
  raw && typeof raw === 'object' && 'finished_tasks' in raw
    ? (raw as BriefFacts)
    : null

export function readBrief(raw: unknown): Brief | null {
  if (!raw || typeof raw !== 'object') return null
  const { headline, summary, next } = raw as Partial<Brief>
  const lines = (value: unknown) =>
    Array.isArray(value)
      ? value.filter((line): line is string => typeof line === 'string')
      : []
  return typeof headline === 'string' && headline
    ? { headline, summary: lines(summary), next: lines(next) }
    : null
}

// Everything the facts name, for turning references into links.
export function briefNames(facts: BriefFacts): Named[] {
  const called = shortNames(facts.people)
  const { state } = facts
  const all = (kind: NamedKind, items: { id: string; name?: string }[]) =>
    (items as (Partial<Item> & { id: string; title?: string })[]).map(
      ({ id, name, title }) => ({ kind, id, name: name ?? title ?? '' }),
    )
  return [
    ...facts.people.map(({ id }) => ({
      kind: 'person' as const,
      id,
      name: called.get(id)!,
    })),
    ...all('project', [...facts.finished_projects, ...(state?.projects ?? [])]),
    ...all('goal', [
      ...facts.finished_goals,
      ...facts.worked_goals,
      ...(state?.goals ?? []),
    ]),
    ...all('task', [
      ...facts.finished_tasks,
      ...(state
        ? [...state.late, ...state.soon, ...state.unassigned, ...state.blocked]
        : []),
    ]),
  ]
}

// ── for the model ───────────────────────────────────────────────────────────

const HEALTH: Record<ProjectHealth, string> = {
  on_track: 'on track',
  at_risk: 'at risk',
  off_track: 'off track',
}

export function briefFactsText(facts: BriefFacts) {
  const refs = createReferences()
  for (const { kind, id, name } of briefNames(facts)) refs.add(kind, id, name)
  const task = ({ id, title }: { id: string; title: string }) =>
    `${refs.shortOf('task', id)} ${quote(title)}`
  const named = (kind: NamedKind, { id, name }: Item) =>
    `${refs.shortOf(kind, id)} ${quote(name)}`
  // Somebody who has left the workspace has no name here.
  const people = (ids: string[]) =>
    ids.flatMap(id => refs.shortOf('person', id) ?? [])
  const on = (ids: string[]) =>
    !facts.shared
      ? ''
      : people(ids).length > 0
        ? `, on it: ${people(ids).join(', ')}`
        : ', nobody on it'
  const block = (title: string, lines: string[]) =>
    lines.length > 0 ? [`${title}:`, ...lines.map(line => `- ${line}`)] : []

  const { state, today } = facts
  const lines = [
    'WHAT HAPPENED IN THE PERIOD',
    ...block(
      'Projects finished',
      facts.finished_projects.map(p => named('project', p)),
    ),
    ...block(
      'Goals reached',
      facts.finished_goals.map(g => named('goal', g)),
    ),
    ...block(
      `Tasks finished (${facts.finished_count} in all)`,
      facts.finished_tasks.map(
        t =>
          `${task(t)}${t.goal ? `, for the Goal ${quote(t.goal)}` : ''}${
            facts.shared && people(t.people).length > 0
              ? `, by ${people(t.people).join(', ')}`
              : ''
          }`,
      ),
    ),
    ...(facts.finished_count === 0
      ? [
          facts.active
            ? 'Tasks were added, changed or worked on, but none was finished.'
            : 'Nothing was recorded.',
        ]
      : []),
    ...block(
      'Most of the time went into the Goals',
      facts.worked_goals.map(g => named('goal', g)),
    ),
  ]
  if (state) {
    lines.push(
      '',
      `HOW THINGS STAND NOW (${day(today)})`,
      `Open tasks: ${state.open_count}; late: ${state.late_count}; due in the next 7 days: ${state.soon_count}; blocked: ${state.blocked_count}`,
      ...block(
        'Late',
        state.late.map(
          t =>
            `${task(t)}: ${dueWords(t.due_on, today, { late: true })}${on(t.people)}`,
        ),
      ),
      ...block(
        'Blocked',
        state.blocked.map(
          t =>
            `${task(t)}: since ${day(t.since)}${
              people(t.waiting_for).length > 0
                ? `, waiting for ${people(t.waiting_for).join(', ')}`
                : ''
            }${on(t.people)}, reason: ${quote(t.reason)}`,
        ),
      ),
      ...block(
        'Due soon',
        state.soon.map(
          t => `${task(t)}: ${dueWords(t.due_on, today)}${on(t.people)}`,
        ),
      ),
      ...block(
        'Projects in trouble',
        state.projects.map(p =>
          [named('project', p), ...projectTrouble(p, today)].join(', '),
        ),
      ),
      ...block(
        'Goals past their date',
        state.goals.map(
          g => `${named('goal', g)}: ${dueWords(g.target_date, today)}`,
        ),
      ),
      ...block(
        'People with a lot that is late or due soon',
        state.busy.map(
          b => `${refs.shortOf('person', b.id)}: ${count(b.count, 'task')}`,
        ),
      ),
    )
  }
  return { text: lines.join('\n'), refs }
}

const projectTrouble = (
  project: BriefState['projects'][number],
  today: string,
) => [
  ...(project.health && project.health !== 'on_track'
    ? [HEALTH[project.health]]
    : []),
  ...(project.late && project.due_on ? [dueShort(project.due_on, today)] : []),
]

// "today", "last week", "December 2026", for the prompt.
export function periodWords(start: string, end: string, today: string): string {
  const from = parseLocalDate(start)!
  const now = parseLocalDate(today)!
  const is = (period: 'day' | 'week' | 'month', anchor = from) => {
    const range = reportRange(period, anchor, 'UTC')
    return range.startDate === start && range.endDate === end
  }
  if (is('day')) {
    if (start === today) return 'today'
    return start === formatLocalDate(addDays(now, -1))
      ? 'yesterday'
      : day(start)
  }
  if (is('week')) {
    if (is('week', now)) return 'this week'
    return is('week', addDays(now, -7))
      ? 'last week'
      : `the week from ${shortDayLabel(start)} to ${shortDayLabel(end)}`
  }
  if (is('month'))
    return is('month', now)
      ? 'this month'
      : `${new Intl.DateTimeFormat('en-US', { month: 'long', timeZone: 'UTC' }).format(new Date(`${start}T00:00:00Z`))} ${from.year}`
  return `${shortDayLabel(start)} to ${shortDayLabel(end)}`
}

// Nothing to put into words: no reason to ask a model.
export const isQuiet = (facts: BriefFacts) =>
  !facts.active &&
  facts.finished_count === 0 &&
  (facts.state?.open_count ?? 0) === 0

// ── without a model ─────────────────────────────────────────────────────────

export function ruleBrief(facts: BriefFacts): Brief {
  const { state, finished_count: finished } = facts
  const task = ({ id }: { id: string }) =>
    lastingReference({ kind: 'task', id })
  const goal = ({ id }: { id: string }) =>
    lastingReference({ kind: 'goal', id })
  const project = ({ id }: { id: string }) =>
    lastingReference({ kind: 'project', id })
  const person = (id: string) => lastingReference({ kind: 'person', id })
  const known = new Set(facts.people.map(p => p.id))

  const done = count(finished, 'task')
  const headline =
    facts.finished_projects.length > 0
      ? `${facts.finished_projects[0].name} is finished`
      : facts.finished_goals.length > 0
        ? `Goal reached: ${facts.finished_goals[0].name}`
        : finished > 0
          ? state && state.late_count > 0
            ? `${done} finished, ${state.late_count} running late`
            : `${done} finished`
          : facts.active
            ? `Nothing was finished${state ? ' yet' : ''}`
            : 'Nothing was recorded'

  const summary: string[] = []
  if (facts.finished_projects.length > 0)
    summary.push(`Finished: ${listed(facts.finished_projects.map(project))}.`)
  if (facts.finished_goals.length > 0)
    summary.push(
      `${facts.finished_goals.length === 1 ? 'Goal' : 'Goals'} reached: ${listed(facts.finished_goals.map(goal))}.`,
    )
  if (finished > 0) {
    const shown = facts.finished_tasks.slice(0, 3).map(task)
    const more = finished - shown.length
    summary.push(
      `Done: ${more > 0 ? `${shown.join(', ')} and ${more} more` : listed(shown)}.`,
    )
  }
  if (facts.worked_goals.length > 0)
    summary.push(
      `Most of the time went into ${listed(facts.worked_goals.map(goal))}.`,
    )
  if (state && state.open_count > 0) {
    const parts = [
      state.late_count > 0 && `${state.late_count} late`,
      state.blocked_count > 0 && `${state.blocked_count} blocked`,
      state.soon_count > 0 && `${state.soon_count} due in the next 7 days`,
    ].filter((part): part is string => Boolean(part))
    summary.push(
      parts.length > 0
        ? `Of ${count(state.open_count, 'open task')}, ${listed(parts)}.`
        : 'Nothing is late, blocked or due in the next 7 days.',
    )
  }

  const next: string[] = []
  if (state) {
    const [late] = state.late
    if (late) next.push(`Finish ${task(late)}, it is late.`)
    const [blocked] = state.blocked
    if (blocked) {
      const waiting = blocked.waiting_for.filter(id => known.has(id))
      next.push(
        waiting.length > 0
          ? `Unblock ${task(blocked)}: it waits for ${listed(waiting.map(person))}.`
          : `Unblock ${task(blocked)}.`,
      )
    }
    const free = state.unassigned.find(t => t.id !== late?.id)
    if (free) next.push(`Find somebody for ${task(free)}, it is due soon.`)
  }
  return {
    headline,
    summary:
      summary.length > 0
        ? summary
        : [
            facts.active
              ? 'Tasks were added, changed or worked on, but none was finished.'
              : 'There is nothing to report.',
          ],
    next,
  }
}

// ── what needs attention ────────────────────────────────────────────────────

export type Attention = {
  kind: NamedKind
  id: string
  // "3 days late", "blocked since Tue Dec 22: waiting for the design"
  what: string
  // Who it is up to.
  people: string[]
  tone: 'late' | 'blocked' | 'watch'
}

export function attentionOf(facts: BriefFacts): Attention[] {
  const { state, today } = facts
  if (!state) return []
  const late = new Map(state.late.map(t => [t.id, t]))
  const blocked = new Set(state.blocked.map(t => t.id))
  return [
    ...state.blocked.map(t => ({
      kind: 'task' as const,
      id: t.id,
      what: `${late.has(t.id) ? `${dueShort(late.get(t.id)!.due_on, today)}, ` : ''}blocked ${
        daysBetween(t.since, today) === 0
          ? 'since today'
          : `since ${day(t.since)}`
      }: ${t.reason.replace(/\s+/g, ' ').trim()}`,
      people: t.waiting_for.length > 0 ? t.waiting_for : t.people,
      tone: 'blocked' as const,
    })),
    ...state.late
      .filter(t => !blocked.has(t.id))
      .map(t => ({
        kind: 'task' as const,
        id: t.id,
        what:
          daysBetween(today, t.due_on) === 0
            ? 'late since today'
            : dueShort(t.due_on, today),
        people: t.people,
        tone: 'late' as const,
      })),
    ...state.projects.map(p => ({
      kind: 'project' as const,
      id: p.id,
      what: projectTrouble(p, today).join(', '),
      people: [],
      tone: p.late ? ('late' as const) : ('watch' as const),
    })),
    ...state.goals.map(g => ({
      kind: 'goal' as const,
      id: g.id,
      what: dueShort(g.target_date, today),
      people: [],
      tone: 'late' as const,
    })),
    ...state.unassigned.map(t => ({
      kind: 'task' as const,
      id: t.id,
      what: `${dueShort(t.due_on, today)}, nobody is on it`,
      people: [],
      tone: 'watch' as const,
    })),
    ...state.busy.map(b => ({
      kind: 'person' as const,
      id: b.id,
      what: `${count(b.count, 'task')} late or due in the next 7 days`,
      people: [],
      tone: 'watch' as const,
    })),
  ]
}
