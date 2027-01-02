import { Ban, Circle, CircleCheck, CirclePlay } from 'lucide-react'
import {
  NamedLink,
  ReferencedLines,
  ReferencedText,
  namedHref,
} from '@/components/ai/ReferencedText'
import { ButtonLink } from '@/components/ai/ButtonLink'
import { TaskPlanMeta } from '@/components/tasks/TaskPlanMeta'
import { Avatar } from '@/components/ui/Avatar'
import type { AskTurn } from '@/hooks/useAsk'
import type { AnswerTask } from '@/lib/ai/answer'
import type { WorkspaceMember } from '@/types/workspace'

// The places under an answer.
const MAX_PLACES = 2

// "- [[task:…]]: most urgent of yours", or a line that is nothing but a task.
const TASK_LINE =
  /^(?:(?:[-*•]|\d+[.)])\s+)?\[\[task:([^\]]+)\]\](?:\s*[:–—-]\s*|\s+|$)(.*)$/
const LIST_LINE = /^(?:[-*•]|\d+[.)])\s/

type Shared = {
  base: string
  timeZone: string
  members: WorkspaceMember[]
  onFollow?: () => void
}

// An answer: its words, and the tasks it lists as rows that open.
export function AnswerBody({ turn, ...shared }: { turn: AskTurn } & Shared) {
  const { base, onFollow } = shared
  const blocks: ({ text: string } | { task: AnswerTask; why: string })[] = []
  for (const line of turn.text.split('\n')) {
    const match = TASK_LINE.exec(line.trim())
    const task = match && turn.tasks?.find(t => t.id === match[1])
    // In a sentence the name stays where it is.
    if (task && (LIST_LINE.test(line.trim()) || !match[2])) {
      blocks.push({ task, why: match[2] })
      continue
    }
    const last = blocks[blocks.length - 1]
    if (last && 'text' in last) last.text += `\n${line}`
    else blocks.push({ text: line })
  }
  const places = turn.names
    .filter(({ kind }) => kind === 'place')
    .filter((p, at, all) => all.findIndex(other => other.id === p.id) === at)
    .slice(0, MAX_PLACES)

  return (
    <div className="space-y-2">
      {blocks.map((block, index) =>
        'text' in block ? (
          <ReferencedLines
            key={index}
            text={block.text}
            names={turn.names}
            base={base}
            onFollow={onFollow}
          />
        ) : (
          <TaskLine
            key={index}
            task={block.task}
            why={block.why}
            names={turn.names}
            {...shared}
          />
        ),
      )}
      {places.length > 0 && (
        <div className="flex flex-wrap gap-2 pt-1">
          {places.map(place => (
            <ButtonLink
              key={place.id}
              href={namedHref(place, base) ?? base}
              onFollow={onFollow}
            >
              Open {place.name}
            </ButtonLink>
          ))}
        </div>
      )}
    </div>
  )
}

function TaskLine({
  task,
  why,
  names,
  base,
  timeZone,
  members,
  onFollow,
}: {
  task: AnswerTask
  why: string
  names: AskTurn['names']
} & Shared) {
  const people = task.people.flatMap(
    id => members.find(member => member.userId === id) ?? [],
  )
  const [Icon, state, color] = !task.open
    ? ([CircleCheck, 'Done', 'text-emerald-600'] as const)
    : task.status === 'blocked'
      ? ([Ban, 'Blocked', 'text-coral'] as const)
      : task.status === 'working'
        ? ([
            CirclePlay,
            'In progress',
            'text-[var(--ws-accent,#375b4b)]',
          ] as const)
        : ([Circle, null, 'text-muted'] as const)
  return (
    <div className="relative rounded-xl border border-line bg-surface px-3 py-2.5 transition focus-within:border-[var(--ws-accent,#375b4b)] hover:border-[var(--ws-accent,#375b4b)]">
      <div className="flex items-start gap-2">
        <Icon size={15} aria-hidden className={`mt-0.5 shrink-0 ${color}`} />
        <div className="min-w-0 flex-1">
          <NamedLink
            named={{ kind: 'task', id: task.id, name: task.title }}
            base={base}
            onFollow={onFollow}
            // The whole card opens it.
            className="text-sm font-semibold leading-5 text-ink after:absolute after:inset-0 after:rounded-xl"
          />
          {why && (
            <p className="text-xs leading-5 text-muted">
              <ReferencedText text={why} names={names} base={base} plain />
            </p>
          )}
          <div className="mt-1 flex flex-wrap items-center gap-1.5 empty:hidden">
            {state && (
              <span className={`text-tiny font-bold ${color}`}>{state}</span>
            )}
            <TaskPlanMeta
              task={{ ...task, recurrence: 'none', labelIds: [] }}
              timeZone={timeZone}
              labels={[]}
            />
          </div>
        </div>
        {people.length > 0 && (
          <span className="flex shrink-0 -space-x-1.5">
            <span className="sr-only">
              With {people.map(p => p.fullName || p.email).join(', ')}
            </span>
            {people.slice(0, 3).map(person => (
              <Avatar
                key={person.userId}
                person={person}
                title={person.fullName || person.email || undefined}
                className="h-6 w-6 text-tiny ring-2 ring-surface"
              />
            ))}
          </span>
        )}
      </div>
    </div>
  )
}
