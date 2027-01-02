import type { AskFacts } from '@/lib/ai/ask'
import { Named, References, lastingReference } from '@/lib/ai/references'
import { daysBetween } from '@/lib/tasks/planning'
import type { TaskPriority, WorkspaceTaskStatus } from '@/types/workspace'

// What comes back from a question: lines of text, the tasks they name, questions
// to go on with, and what the assistant proposes to do. It travels as one JSON
// object per line (api/ask) and is never acted on by itself.

// A task as the facts had it, for a row under the answer.
export type AnswerTask = {
  id: string
  title: string
  status: WorkspaceTaskStatus
  open: boolean
  priority: TaskPriority | null
  dueOn: string | null
  dueTime: string | null
  people: string[]
}

type Choice = { id: string; name: string }

export type Proposal =
  | {
      kind: 'add_task'
      title: string
      dueOn: string | null
      dueTime: string | null
      remind: boolean
      people: string[]
      priority: TaskPriority | null
      goalId: string | null
      // The Goals it could go to.
      goals: Choice[]
    }
  | {
      kind: 'change_date'
      task: AnswerTask
      dueOn: string
      // Null leaves the time as it is.
      dueTime: string | null
    }
  // `people`: everybody who is on it afterwards.
  | { kind: 'assign'; task: AnswerTask; people: string[] }
  | { kind: 'finish'; task: AnswerTask }

export type AskEvent =
  | { type: 'text'; text: string; names: Named[]; tasks: AnswerTask[] }
  | {
      type: 'end'
      followUps: string[]
      proposal: Proposal | null
      // False when it stopped before its end.
      complete: boolean
    }
  | { type: 'error'; error: string }

// What the service sends (llm/src/app/services/ask_service.py), in references.
export type ServiceAction =
  | {
      kind: 'add_task'
      title: string
      due_on?: string | null
      due_time?: string | null
      remind?: boolean
      people?: string[]
      priority?: TaskPriority | null
      goal?: string | null
    }
  | {
      kind: 'change_date'
      task: string
      due_on: string
      due_time?: string | null
    }
  | { kind: 'assign'; task: string; people: string[]; instead_of?: string[] }
  | { kind: 'finish'; task: string }

export type ServiceEvent =
  | { type: 'text'; text: string }
  | {
      type: 'end'
      follow_ups?: string[]
      action?: ServiceAction | null
      action_failed?: boolean
      complete?: boolean
    }
  | { type: 'none' }

export const answerTask = (task: AskFacts['tasks'][number]): AnswerTask => ({
  id: task.id,
  title: task.title,
  status: task.status,
  open: task.open,
  priority: task.priority,
  dueOn: task.due_on,
  dueTime: task.due_time,
  people: task.people,
})

export const COULD_NOT =
  'I could not prepare that. You can do it on the task itself, or tell me a little more.'

// What the assistant wants to do, with real tasks and people. `refused` is what
// to say instead when it can't be done.
export function readProposal(
  action: ServiceAction,
  facts: AskFacts,
  refs: References,
  asker: string,
): { proposal: Proposal } | { refused: string } {
  const idOf = (kind: Named['kind'], short: string | null | undefined) => {
    const named = short ? refs.named(short) : undefined
    return named?.kind === kind ? named.id : null
  }
  const people = ('people' in action ? (action.people ?? []) : []).flatMap(
    short => idOf('person', short) ?? [],
  )
  if (action.kind === 'add_task') {
    // A title names people and tasks in words.
    const title = action.title
      .replace(/\[\[([^\]]*)\]\]/g, (_, short) => refs.named(short)?.name ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200)
    if (!title) return { refused: COULD_NOT }
    const today = facts.now.slice(0, 10)
    const dueOn = isDay(action.due_on, today) ? action.due_on : null
    const goals = facts.goals
      .filter(goal => goal.status === 'active')
      .map(({ id, name }) => ({ id, name }))
    const goalId = idOf('goal', action.goal)
    return {
      proposal: {
        kind: 'add_task',
        title,
        dueOn,
        dueTime: dueOn ? (action.due_time ?? null) : null,
        remind: Boolean(dueOn && action.remind),
        // In a workspace of one person nobody is named on a task.
        people: !facts.shared ? [] : people.length > 0 ? people : [asker],
        priority: action.priority ?? null,
        goalId: goals.some(goal => goal.id === goalId) ? goalId : null,
        goals,
      },
    }
  }

  const found = facts.tasks.find(t => t.id === idOf('task', action.task))
  if (!found) return { refused: COULD_NOT }
  const task = answerTask(found)
  if (!task.open) return { refused: 'That task is finished already.' }
  switch (action.kind) {
    case 'change_date':
      if (!isDay(action.due_on, facts.now.slice(0, 10)))
        return { refused: COULD_NOT }
      // A day was not said, or it is the one it has.
      if (
        action.due_on === task.dueOn &&
        (action.due_time ?? task.dueTime) === task.dueTime
      )
        return { refused: 'It is due then already. Which day should it be?' }
      return {
        proposal: {
          kind: 'change_date',
          task,
          dueOn: action.due_on,
          dueTime: action.due_time ?? null,
        },
      }
    case 'assign': {
      const off = (action.instead_of ?? []).map(short => idOf('person', short))
      const after = [
        ...new Set([...task.people.filter(id => !off.includes(id)), ...people]),
      ]
      if (people.length === 0) return { refused: COULD_NOT }
      if (
        after.length === task.people.length &&
        after.every(id => task.people.includes(id))
      )
        return { refused: 'That is who is on it already.' }
      return { proposal: { kind: 'assign', task, people: after } }
    }
    case 'finish':
      if (task.status === 'blocked')
        return {
          refused:
            'This task is blocked. Its blocker has to be resolved before it can be finished.',
        }
      return { proposal: { kind: 'finish', task } }
    default:
      return { refused: COULD_NOT }
  }
}

function isDay(
  value: string | null | undefined,
  today: string,
): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(value)) &&
    daysBetween(today, value) >= 0
  )
}

// A proposal in words, with lasting references, for the next question.
export function proposalWords(proposal: Proposal): string {
  const at = (day: string | null, time: string | null) =>
    day ? `, due ${day}${time ? ` ${time.slice(0, 5)}` : ''}` : ''
  const people = (ids: string[]) =>
    ids.map(id => lastingReference({ kind: 'person', id })).join(', ')
  switch (proposal.kind) {
    case 'add_task':
      return `You proposed a new task "${proposal.title}"${at(proposal.dueOn, proposal.dueTime)}${
        proposal.people.length > 0 ? `, for ${people(proposal.people)}` : ''
      }.`
    case 'change_date':
      return `You proposed another date for ${lastingReference({ kind: 'task', id: proposal.task.id })}${at(proposal.dueOn, proposal.dueTime)}.`
    case 'assign':
      return `You proposed who is on ${lastingReference({ kind: 'task', id: proposal.task.id })}: ${people(proposal.people)}.`
    case 'finish':
      return `You proposed to mark ${lastingReference({ kind: 'task', id: proposal.task.id })} as done.`
  }
}

export const proposalNames = (proposal: Proposal): Named[] =>
  'task' in proposal
    ? [{ kind: 'task', id: proposal.task.id, name: proposal.task.title }]
    : []

// ── one JSON object per line ────────────────────────────────────────────────

// The objects of a stream as they come in. One that is no JSON is skipped: it
// is a line that was cut off.
export async function* readLines<T>(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<T> {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let rest = ''
  const parse = (line: string): T[] => {
    try {
      return line.trim() ? [JSON.parse(line) as T] : []
    } catch {
      return []
    }
  }
  try {
    for (;;) {
      const { done, value } = await reader.read()
      rest += decoder.decode(value, { stream: !done })
      const lines = rest.split('\n')
      rest = lines.pop() ?? ''
      for (const line of lines) yield* parse(line)
      if (done) break
    }
    yield* parse(rest)
  } finally {
    // Nobody reads on: whoever writes may stop.
    await reader.cancel().catch(() => {})
  }
}

// ── which questions are worth the larger model ──────────────────────────────

const HARD =
  /\b(why|plan|prioriti[sz]e|compare|comparison|versus|vs|summar(y|i[sz]e)|overview of|risks?|at risk|strategy|trade-?offs?|recommend|suggest|advi[cs]e|should (i|we)|what (do|would) you think|focus on|most important|catch up|on track|bottlenecks?|re-?balance|overloaded|too much)\b|\bfirst\b.*\?/i

// Judged by its words, which costs no call. The fast model can still hand on a
// question that these miss.
export const isHard = (question: string) =>
  !/^\s*how (do|can|to)\b/i.test(question) && HARD.test(question)
