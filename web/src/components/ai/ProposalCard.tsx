'use client'

import { ReactNode, useState } from 'react'
import { Bell, Check, Loader2 } from 'lucide-react'
import { PriorityFlag } from '@/components/development/DevelopmentBadges'
import { NamedLink } from '@/components/ai/ReferencedText'
import { Button } from '@/components/ui/Button'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { AssigneePicker } from '@/components/workspaces/AssigneePicker'
import { TimeOfDaySelect } from '@/components/workspaces/TimeOfDaySelect'
import { useWorkspaceDetail } from '@/components/workspaces/WorkspaceDetailContext'
import type { AskTurn } from '@/hooks/useAsk'
import { saveProposal } from '@/lib/ai/actions'
import type { Proposal } from '@/lib/ai/answer'
import { assignRule } from '@/lib/access'
import { formatTimeOfDay } from '@/lib/dailyReportWindow'
import { PRIORITIES, PRIORITY_LABELS } from '@/lib/development/tracking'
import type { TaskPriority } from '@/types/workspace'

const FIELD_CLASS =
  'mt-2 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-base text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15 sm:text-sm'

const TITLES: Record<Proposal['kind'], string> = {
  add_task: 'New task',
  change_date: 'Another due date',
  assign: 'Who is on it',
  finish: 'Mark as done',
}
const BUTTONS: Record<Proposal['kind'], string> = {
  add_task: 'Add task',
  change_date: 'Change date',
  assign: 'Assign',
  finish: 'Mark done',
}
const DONE: Record<Proposal['kind'], string> = {
  add_task: 'Added:',
  change_date: 'Date changed:',
  assign: 'People changed:',
  finish: 'Marked as done:',
}

// "Fri, Jan 8, 2027, 3:00 PM"
function fullDate(day: string | null, time: string | null): string {
  if (!day) return 'No due date'
  const date = new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(`${day}T00:00:00Z`))
  return time ? `${date}, ${formatTimeOfDay(time.slice(0, 5))}` : date
}

// What Ask OnTask wants to do. Nothing of it happens before the button is
// pressed, and the card shows everything that will be saved.
export function ProposalCard({
  turn,
  proposal,
  base,
  onFollow,
  onSettle,
}: {
  turn: AskTurn
  proposal: Proposal
  base: string
  onFollow?: () => void
  onSettle: (change: Pick<AskTurn, 'state' | 'savedAs' | 'proposal'>) => void
}) {
  const { workspaceId, members, isPersonal, user, can } = useWorkspaceDetail()
  const [draft, setDraft] = useState(proposal)
  const [newId] = useState(() => crypto.randomUUID())
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  if (turn.state !== 'open')
    return (
      <p className="flex items-start gap-2 rounded-xl border border-line bg-surface px-3 py-2.5 text-sm leading-5">
        {turn.state === 'saved' && turn.savedAs ? (
          <>
            <Check size={15} className="mt-0.5 shrink-0 text-emerald-600" />
            <span className="min-w-0">
              {DONE[proposal.kind]}{' '}
              <NamedLink named={turn.savedAs} base={base} onFollow={onFollow} />
            </span>
          </>
        ) : (
          <span className="text-muted">
            {TITLES[proposal.kind]}:{' '}
            {turn.state === 'expired'
              ? 'not saved, and too old by now. Ask again if you still want it.'
              : 'not saved.'}
          </span>
        )}
      </p>
    )

  const nameOf = (id: string) => {
    if (id === user.id) return 'You'
    const member = members.find(m => m.userId === id)
    return member?.fullName || member?.email || 'Somebody else'
  }
  const list = (ids: string[]) =>
    ids.length > 0 ? ids.map(nameOf).join(', ') : 'Nobody'

  const save = async () => {
    if (saving) return
    setSaving(true)
    setNote(null)
    setError(null)
    const outcome = await saveProposal(draft, {
      workspaceId,
      userId: user.id,
      newId,
    }).catch(() => ({
      error: 'Couldn’t reach OnTask. Check your connection and try again.',
    }))
    setSaving(false)
    if ('done' in outcome)
      onSettle({
        state: 'saved',
        proposal: draft,
        savedAs: { kind: 'task', ...outcome.done },
      })
    else if ('changed' in outcome) {
      setDraft(outcome.changed)
      setNote(
        'This task was changed in the meantime. Here is how it is now: check it and confirm again.',
      )
    } else setError(outcome.error)
  }

  const nothingToAssign =
    draft.kind === 'assign' &&
    [...draft.people].sort().join() === [...draft.task.people].sort().join()

  return (
    <section
      aria-label={TITLES[draft.kind]}
      className="space-y-3 rounded-2xl border border-[var(--ws-accent,#375b4b)]/40 bg-surface p-3.5"
    >
      <p className="text-xs font-bold text-[var(--ws-accent,#375b4b)]">
        {TITLES[draft.kind]}
      </p>

      {draft.kind === 'add_task' ? (
        <NewTaskFields draft={draft} onChange={setDraft}>
          {!isPersonal && (
            <div className="text-xs font-semibold text-muted">
              People
              <div className="mt-2">
                <AssigneePicker
                  assignee={undefined}
                  assignees={members.filter(m =>
                    draft.people.includes(m.userId),
                  )}
                  members={members}
                  onReassign={() => {}}
                  onReassignMany={people => setDraft({ ...draft, people })}
                  mayAssign={assignRule(user.id, can)}
                />
              </div>
            </div>
          )}
        </NewTaskFields>
      ) : (
        <>
          <p className="text-sm font-semibold leading-5">
            <NamedLink
              named={{
                kind: 'task',
                id: draft.task.id,
                name: draft.task.title,
              }}
              base={base}
              onFollow={onFollow}
            />
          </p>
          {draft.kind === 'change_date' ? (
            <BeforeAfter
              before={fullDate(draft.task.dueOn, draft.task.dueTime)}
              after={fullDate(draft.dueOn, draft.dueTime ?? draft.task.dueTime)}
            />
          ) : draft.kind === 'assign' ? (
            <BeforeAfter
              before={list(draft.task.people)}
              after={list(draft.people)}
            />
          ) : (
            draft.task.people.some(id => id !== user.id) && (
              <p className="text-xs leading-5 text-muted">
                This finishes your part. Also on it:{' '}
                {list(draft.task.people.filter(id => id !== user.id))}.
              </p>
            )
          )}
        </>
      )}

      {note && (
        <p role="status" className="text-xs leading-5 text-ink">
          {note}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs leading-5 text-coral">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          onClick={() => void save()}
          disabled={
            saving ||
            nothingToAssign ||
            (draft.kind === 'add_task' && !draft.title.trim())
          }
        >
          {saving && <Loader2 size={13} className="animate-spin" />}
          {BUTTONS[draft.kind]}
        </Button>
        <Button
          variant="secondary"
          disabled={saving}
          onClick={() => onSettle({ state: 'dropped' })}
        >
          Cancel
        </Button>
      </div>
    </section>
  )
}

const BeforeAfter = ({ before, after }: { before: string; after: string }) => (
  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm leading-5">
    <dt className="text-muted">Now</dt>
    <dd className="text-muted">{before}</dd>
    <dt className="text-muted">Then</dt>
    <dd className="font-semibold text-ink">{after}</dd>
  </dl>
)

type NewTask = Extract<Proposal, { kind: 'add_task' }>

function NewTaskFields({
  draft,
  onChange,
  children,
}: {
  draft: NewTask
  onChange: (next: NewTask) => void
  children: ReactNode
}) {
  const change = (patch: Partial<NewTask>) => onChange({ ...draft, ...patch })
  return (
    <>
      <label className="block text-xs font-semibold text-muted">
        Name
        <input
          value={draft.title}
          maxLength={200}
          onChange={event => change({ title: event.target.value })}
          className={FIELD_CLASS}
        />
      </label>
      <div className="grid grid-cols-2 gap-3">
        <label className="block text-xs font-semibold text-muted">
          Due date
          <input
            type="date"
            value={draft.dueOn ?? ''}
            onChange={event => change({ dueOn: event.target.value || null })}
            className={FIELD_CLASS}
          />
        </label>
        {draft.dueOn && (
          <label className="block text-xs font-semibold text-muted">
            Time
            <TimeOfDaySelect
              emptyLabel="Any time"
              value={draft.dueTime ?? ''}
              onChange={time => change({ dueTime: time || null })}
            />
          </label>
        )}
      </div>
      {draft.dueOn && (
        <>
          <p className="!mt-1.5 text-detail text-muted">
            {fullDate(draft.dueOn, draft.dueTime)}
          </p>
          <label className="flex items-center gap-2 text-sm text-ink">
            <input
              type="checkbox"
              checked={draft.remind}
              onChange={event => change({ remind: event.target.checked })}
              className="h-4 w-4 accent-[var(--ws-accent,#375b4b)]"
            />
            <Bell size={13} aria-hidden className="text-muted" />
            {draft.dueTime ? 'Remind me at that time' : 'Remind me that day'}
          </label>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        {children}
        <div className="text-xs font-semibold text-muted">
          Priority
          <SelectMenu<TaskPriority | ''>
            label="Priority"
            value={draft.priority ?? ''}
            options={[
              {
                value: '',
                label: 'No priority',
                icon: <PriorityFlag priority={null} />,
              },
              ...[...PRIORITIES].reverse().map(priority => ({
                value: priority,
                label: PRIORITY_LABELS[priority],
                icon: <PriorityFlag priority={priority} />,
              })),
            ]}
            onChange={priority => change({ priority: priority || null })}
            className="mt-2"
          />
        </div>
      </div>
      {draft.goals.length > 0 && (
        <div className="text-xs font-semibold text-muted">
          Goal
          <SelectMenu<string>
            label="Goal"
            value={draft.goalId ?? ''}
            options={[
              { value: '', label: 'No Goal' },
              ...draft.goals.map(({ id, name }) => ({
                value: id,
                label: name,
              })),
            ]}
            onChange={goalId => change({ goalId: goalId || null })}
            className="mt-2"
          />
        </div>
      )}
    </>
  )
}
