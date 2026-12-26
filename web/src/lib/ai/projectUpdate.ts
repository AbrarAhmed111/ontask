import { STATUS_LABELS } from '@/lib/projects/projects'
import { createReferences, quote } from '@/lib/ai/references'
import { count, day, dueWords, listed } from '@/lib/ai/words'
import type { ProjectHealth, ProjectStatus } from '@/types/workspace'

// A drafted update of a Project: what changed since the last one
// (project_update_facts, supabase/migrations/20261231120000_ai.sql), worded by a
// model or, without one, by the sentences below. The author corrects and posts it.

export type ProjectUpdateFacts = {
  workspace_id: string
  name: string
  status: ProjectStatus
  health: ProjectHealth | null
  due_on: string | null
  since: string
  today: string
  // Clients read the updates too.
  has_clients: boolean
  total: number
  done: number
  // Names and titles from here on.
  finished_goals: string[]
  finished: string[]
  working: string[]
  late: string[]
  soon: string[]
  blocked: { title: string; reason: string }[]
}

export function projectUpdateText(facts: ProjectUpdateFacts) {
  const refs = createReferences()
  // They are only titles here, so the title is what tells them apart; its place
  // stands in for an id.
  const all = [
    ...facts.finished_goals,
    ...facts.finished,
    ...facts.working,
    ...facts.soon,
    ...facts.late,
    ...facts.blocked.map(b => b.title),
  ]
  const named = (kind: 'task' | 'goal', title: string) =>
    `${refs.add(kind, String(all.indexOf(title)), title)} ${quote(title)}`
  const task = (title: string) => named('task', title)
  const block = (title: string, lines: string[]) =>
    lines.length > 0 ? [`${title}:`, ...lines.map(line => `- ${line}`)] : []
  const text = [
    `The Project ${quote(facts.name)}: ${STATUS_LABELS[facts.status].toLowerCase()}${
      facts.due_on ? `, ${dueWords(facts.due_on, facts.today)}` : ''
    }, ${facts.done} of ${count(facts.total, 'task')} done.`,
    `Since the last update (${day(facts.since.slice(0, 10))}):`,
    ...block(
      'Goals reached',
      facts.finished_goals.map(name => named('goal', name)),
    ),
    ...block('Finished', facts.finished.map(task)),
    ...(facts.finished_goals.length + facts.finished.length === 0
      ? ['Nothing was finished.']
      : []),
    ...block('Being worked on', facts.working.map(task)),
    ...block('Due in the next 7 days', facts.soon.map(task)),
    ...block('Late', facts.late.map(task)),
    // Why something does not move is the team's own business.
    ...block(
      'Blocked',
      facts.has_clients
        ? []
        : facts.blocked.map(
            b => `${task(b.title)}, reason: ${quote(b.reason)}`,
          ),
    ),
  ].join('\n')
  return { text, refs }
}

export function ruleProjectUpdate(facts: ProjectUpdateFacts): string {
  const titles = (items: string[], most = 5) => {
    const shown = items.slice(0, most).map(title => `“${title}”`)
    const more = items.length - shown.length
    return more > 0 ? `${shown.join(', ')} and ${more} more` : listed(shown)
  }
  const next = facts.soon.filter(title => !facts.working.includes(title))
  return [
    facts.finished_goals.length > 0 &&
      `Goals reached: ${titles(facts.finished_goals)}.`,
    facts.finished.length > 0
      ? `Done since the last update: ${titles(facts.finished)}.`
      : facts.finished_goals.length === 0 &&
        'Nothing was finished since the last update.',
    facts.working.length > 0 && `In progress: ${titles(facts.working)}.`,
    next.length > 0 && `Next: ${titles(next)}.`,
    facts.late.length > 0 &&
      `${facts.has_clients ? 'Taking longer than planned' : 'Late'}: ${titles(facts.late)}.`,
    !facts.has_clients &&
      facts.blocked.length > 0 &&
      `In the way: ${listed(facts.blocked.map(b => `“${b.title}” (${b.reason.replace(/\s+/g, ' ').trim()})`))}.`,
  ]
    .filter(Boolean)
    .join('\n')
}
