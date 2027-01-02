import { STATUS_LABELS } from '@/lib/projects/projects'
import type { WorkspaceReport } from '@/lib/reports/report'
import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import {
  Named,
  createReferences,
  quote,
  shortNames,
  type References,
} from '@/lib/ai/references'
import { count, day, dueWords } from '@/lib/ai/words'
import { daysBetween } from '@/lib/tasks/planning'
import { formatHM } from '@/lib/time'
import type {
  DailyUpdateItemType,
  ProjectHealth,
  ProjectStatus,
  TaskPriority,
  TaskRecurrence,
  WorkspaceRole,
  WorkspaceTaskStatus,
} from '@/types/workspace'

// Ask OnTask: what a question is answered from. The database picks what fits the
// question and what this person may see (ask_facts, supabase/migrations/
// 20261231120000_ai.sql); here it becomes the text the model reads, with
// references instead of names (lib/ai/references.ts).

export const MAX_QUESTION = 500
// How much of the conversation goes along.
export const MAX_TURNS = 4
// How many tasks go along before only the ones worth reading do (tasksToRead).
const ENOUGH_TASKS = 40
const NOTES = 10
const UPDATES = 24

export type Turn = { role: 'person' | 'assistant'; text: string }

type Person = { id: string; name: string }

export type AskFacts = {
  workspace: string
  shared: boolean
  // On the workspace's clock: "2026-12-26 15:10".
  now: string
  totals: {
    open: number
    late: number
    due_in_7_days: number
    blocked: number
    being_worked_on: number
    without_anybody: number
    finished_last_7_days: number
  }
  people: (Person & {
    role: WorkspaceRole
    job_title: string | null
    open: number
    late: number
    due_in_7_days: number
  })[]
  tasks: {
    id: string
    title: string
    status: WorkspaceTaskStatus
    priority: TaskPriority | null
    progress: number | null
    due_on: string | null
    due_time: string | null
    late: boolean
    goal_id: string | null
    parent: string | null
    people: string[]
    worked_seconds: number
    open: boolean
    finished_on: string | null
    note: string | null
  }[]
  tasks_left_out: number
  goals: {
    id: string
    name: string
    status: 'active' | 'completed'
    target_date: string | null
    project_id: string | null
    late: boolean
    total: number
    done: number
  }[]
  projects: {
    id: string
    name: string
    status: ProjectStatus
    health: ProjectHealth | null
    start_on: string | null
    due_on: string | null
    client: string | null
    late: boolean
    people: string[]
    lead: string | null
    last_update: string | null
  }[]
  blockers: {
    task_id: string
    reason: string
    by: string
    since: string
    waiting_for: string[]
  }[]
  events: {
    title: string
    at: string
    repeats: TaskRecurrence
    personal: boolean
  }[]
  updates: {
    person: string
    day: string
    kind: DailyUpdateItemType
    text: string
  }[]
  ideas: { title: string; status: string }[]
}

// ── the question ────────────────────────────────────────────────────────────

// Words that say nothing about which task is meant.
const EMPTY_WORDS = new Set(
  (
    'a about after all am an and any anybody anyone are as at be been before being by can could did do does ' +
    'doing done due for from get give goal goals going had has have how i if in into is it its just know last ' +
    'late let like list make many may me month more most much my need next no not now of off on one open or our ' +
    'out over people please project projects right shall she should show since so some somebody someone still ' +
    'task tasks tell than that the their them then there these they thing things this those time to today ' +
    'tomorrow up us was we week were what when where which while who whom whose why will with work worked ' +
    'working would yesterday yet you your'
  ).split(' '),
)
// First names that are also words. Taken for a name only when written like one.
const ALSO_WORDS = new Set(
  'mark bill grant chase hope grace joy rose art drew rich frank gene page sunny'.split(
    ' ',
  ),
)

const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// Names in the text become references, longest first so "Sara Khan" is not read
// as another Sara. Also gives who they are.
export function namePeople(
  text: string,
  people: Person[],
  reference: (id: string) => string,
): { text: string; mentioned: string[] } {
  const short = shortNames(people)
  const byWay = new Map(
    people.flatMap(({ id, name }) =>
      [name.trim(), short.get(id)!].map(way => [
        way.toLowerCase(),
        { id, way },
      ]),
    ),
  )
  const ways = [...byWay.keys()]
    .filter(way => way.length > 1)
    .sort((a, b) => b.length - a.length)
  // No reference comes in from outside.
  const plain = text.replace(/\[\[|\]\]/g, '')
  if (ways.length === 0) return { text: plain, mentioned: [] }
  const mentioned = new Set<string>()
  const pattern = new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${ways.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`,
    'giu',
  )
  const named = plain.replace(pattern, (found, at: number) => {
    const lower = found.toLowerCase()
    const person = byWay.get(lower)
    if (!person) return found
    // "Will this be late?" starts with a word, "ask Will" does not.
    if (EMPTY_WORDS.has(lower) || ALSO_WORDS.has(lower))
      if (found !== person.way || plain.slice(0, at).trim() === '') return found
    mentioned.add(person.id)
    return reference(person.id)
  })
  return { text: named, mentioned: [...mentioned] }
}

// The words to look for in titles, in lower case.
export function wordsToFind(question: string): string[] {
  const words = question
    .toLowerCase()
    .replace(/\[\[[^\]]*\]\]/g, ' ')
    .match(/[\p{L}\p{N}][\p{L}\p{N}.-]*[\p{L}\p{N}]/gu)
  return [...new Set(words ?? [])]
    .filter(word => word.length > 2 && !EMPTY_WORDS.has(word))
    .slice(0, 12)
}

// ── the facts ───────────────────────────────────────────────────────────────

const STATUS: Record<WorkspaceTaskStatus, string> = {
  queued: 'not started',
  working: 'being worked on right now',
  paused: 'started, paused',
  blocked: 'blocked',
  completed: 'finished',
  skipped: 'skipped',
}
const HEALTH: Record<ProjectHealth, string> = {
  on_track: 'on track',
  at_risk: 'at risk',
  off_track: 'off track',
}
const UPDATE_KINDS: Record<DailyUpdateItemType, string> = {
  done: 'did',
  next: 'will do',
  blocker: 'is stuck',
}

// "2026-12-28 10:00" as "Mon Dec 28 10:00 AM".
const moment = (value: string) =>
  `${day(value.slice(0, 10))} ${formatTimeOfDay(value.slice(11))}`

// The tasks the model gets to read. They come sorted by how well they fit the
// question; a long list costs tokens without making the answer better, so of
// that only the top goes along, and the first few of each kind that questions
// are usually about, which the order alone could push out.
export function tasksToRead(
  { tasks, blockers }: Pick<AskFacts, 'tasks' | 'blockers'>,
  asker?: string,
): AskFacts['tasks'] {
  if (tasks.length <= ENOUGH_TASKS) return tasks
  const blocked = new Set(blockers.map(b => b.task_id))
  const open = tasks.filter(t => t.open)
  const keep = new Set([
    ...tasks.slice(0, 20),
    ...open.filter(t => blocked.has(t.id)),
    ...open.filter(t => t.late).slice(0, 10),
    ...open.filter(t => t.status === 'working').slice(0, 8),
    ...open.filter(t => asker && t.people.includes(asker)).slice(0, 8),
    ...open.filter(t => t.people.length === 0).slice(0, 5),
    ...open
      .filter(t => t.due_on && !t.late)
      .sort((a, b) => a.due_on!.localeCompare(b.due_on!))
      .slice(0, 8),
    ...tasks
      .filter(t => t.finished_on)
      .sort((a, b) => b.finished_on!.localeCompare(a.finished_on!))
      .slice(0, 8),
  ])
  return tasks.filter(t => keep.has(t))
}

export function askFactsText(
  all: AskFacts,
  report: WorkspaceReport | null,
  asker?: string,
): { text: string; refs: References } {
  const tasks = tasksToRead(all, asker)
  const facts: AskFacts = {
    ...all,
    tasks,
    tasks_left_out: all.tasks_left_out + all.tasks.length - tasks.length,
  }
  const refs = createReferences()
  const called = shortNames(facts.people)
  const { shared } = facts
  const today = facts.now.slice(0, 10)
  for (const { id } of facts.people) refs.add('person', id, called.get(id)!)
  for (const { id, name } of facts.projects) refs.add('project', id, name)
  for (const { id, name } of facts.goals) refs.add('goal', id, name)
  for (const { id, title } of facts.tasks) refs.add('task', id, title)

  const people = (ids: string[]) =>
    ids.map(id => refs.shortOf('person', id) ?? 'a former member').join(', ')
  const line = (parts: (string | false | null | undefined)[]) =>
    parts.filter(Boolean).join(', ')
  const block = (title: string, lines: string[]) =>
    lines.length > 0 ? ['', title, ...lines.map(text => `- ${text}`)] : []
  // Said from both sides: read from the tasks alone, a model gives somebody the
  // work of others.
  const tasksOf = (id: string, open: boolean) =>
    facts.tasks
      .filter(t => t.open === open && t.people.includes(id))
      .map(t => refs.shortOf('task', t.id))
      .join(' ')
  const activity = new Map((report?.members ?? []).map(m => [m.userId, m]))
  const { totals } = facts

  const lines = [
    `The workspace ${quote(facts.workspace)}, ${shared ? 'of a team' : 'of one person'}. It is ${moment(facts.now)}, ${today.slice(0, 4)}.`,
    `Totals: ${line([
      count(totals.open, 'open task'),
      `${totals.late} late`,
      `${totals.due_in_7_days} due in the next 7 days`,
      `${totals.blocked} blocked`,
      `${totals.being_worked_on} being worked on right now`,
      shared && `${totals.without_anybody} with nobody on them`,
      `${totals.finished_last_7_days} finished in the last 7 days`,
    ])}.`,
    ...(shared
      ? block(
          'PEOPLE',
          facts.people.map(p => {
            const did = activity.get(p.id)
            return `${refs.shortOf('person', p.id)}: ${line([
              p.role,
              p.job_title && quote(p.job_title, 60),
              count(p.open, 'open task'),
              `${p.late} late`,
              `${p.due_in_7_days} due in the next 7 days`,
              tasksOf(p.id, true) && `open: ${tasksOf(p.id, true)}`,
              tasksOf(p.id, false) && `finished: ${tasksOf(p.id, false)}`,
              did &&
                `in the last 7 days ${formatHM(did.focusSeconds)} on tasks and ${did.tasksCompleted} finished`,
            ])}`
          }),
        )
      : []),
    ...block(
      'PROJECTS',
      facts.projects.map(
        p =>
          `${refs.shortOf('project', p.id)} ${quote(p.name)}: ${line([
            STATUS_LABELS[p.status].toLowerCase(),
            p.health && HEALTH[p.health],
            p.start_on && `from ${day(p.start_on)}`,
            p.due_on && dueWords(p.due_on, today),
            p.client && `for the client ${quote(p.client, 80)}`,
            p.lead && `led by ${people([p.lead])}`,
            p.people.length > 0 && `with ${people(p.people)}`,
            p.last_update && `last update: ${quote(p.last_update, 300)}`,
          ])}`,
      ),
    ),
    ...block(
      'GOALS',
      facts.goals.map(
        g =>
          `${refs.shortOf('goal', g.id)} ${quote(g.name)}: ${line([
            g.status === 'active' ? 'active' : 'reached',
            `${g.done} of ${count(g.total, 'task')} done`,
            g.target_date &&
              (g.status === 'active'
                ? dueWords(g.target_date, today)
                : `was due ${day(g.target_date)}`),
            g.project_id &&
              refs.has('project', g.project_id) &&
              `part of ${refs.shortOf('project', g.project_id)}`,
          ])}`,
      ),
    ),
    ...block(
      facts.tasks_left_out > 0
        ? `TASKS (those that fit the question best; ${facts.tasks_left_out} more are not listed)`
        : 'TASKS',
      facts.tasks.map(
        (t, at) =>
          `${refs.shortOf('task', t.id)} ${quote(t.title)}: ${line([
            // Open to whoever made it, but its Goal is put away.
            !t.open && t.status !== 'completed' && t.status !== 'skipped'
              ? 'put away with its Goal'
              : STATUS[t.status],
            t.finished_on && !t.open && `on ${day(t.finished_on)}`,
            t.priority && `${t.priority} priority`,
            t.progress !== null && t.open && `${t.progress}% done`,
            t.due_on &&
              (t.open
                ? dueWords(t.due_on, today, { late: t.late, time: t.due_time })
                : `was due ${day(t.due_on)}`),
            shared &&
              (t.people.length > 0
                ? `on it: ${people(t.people)}`
                : t.open && 'nobody on it'),
            t.goal_id &&
              refs.has('goal', t.goal_id) &&
              `for ${refs.shortOf('goal', t.goal_id)}`,
            t.parent && `a step of ${quote(t.parent, 80)}`,
            t.worked_seconds >= 60 && `${formatHM(t.worked_seconds)} worked`,
            at < NOTES && t.note && `note: ${quote(t.note)}`,
          ])}`,
      ),
    ),
    ...block(
      'WHAT BLOCKS TASKS',
      facts.blockers
        .filter(b => refs.has('task', b.task_id))
        .map(b =>
          line([
            `${refs.shortOf('task', b.task_id)}: since ${day(b.since)}`,
            daysBetween(b.since, today) > 0 &&
              count(daysBetween(b.since, today), 'day'),
            shared && `said by ${people([b.by])}`,
            b.waiting_for.length > 0 && `waiting for ${people(b.waiting_for)}`,
            `reason: ${quote(b.reason)}`,
          ]),
        ),
    ),
    ...block(
      'EVENTS IN THE NEXT 14 DAYS',
      facts.events.map(e =>
        line([
          `${moment(e.at)}: ${quote(e.title)}`,
          e.repeats !== 'none' && `repeats: ${e.repeats}`,
          shared && e.personal && 'only for the one who asks',
        ]),
      ),
    ),
    ...block(
      facts.updates.length > UPDATES
        ? 'DAILY UPDATES OF THE LAST DAYS (only the newest)'
        : 'DAILY UPDATES OF THE LAST DAYS',
      facts.updates
        .slice(0, UPDATES)
        .map(
          u =>
            `${day(u.day)}, ${people([u.person])} ${UPDATE_KINDS[u.kind]}: ${quote(u.text)}`,
        ),
    ),
    ...block(
      'IDEAS',
      facts.ideas.map(i => `${quote(i.title)}: ${i.status.replace(/_/g, ' ')}`),
    ),
  ]
  return { text: lines.join('\n'), refs }
}

// The conversation so far, in the references of these facts.
export const askHistory = (
  history: Turn[],
  names: Named[],
  people: Person[],
  refs: References,
): Turn[] =>
  history.slice(-MAX_TURNS).map(({ role, text }) => ({
    role,
    text:
      role === 'assistant'
        ? refs.toShort(text, names)
        : namePeople(text, people, id => `[[${refs.shortOf('person', id)}]]`)
            .text,
  }))
