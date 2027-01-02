'use client'

import { FormEvent, ReactNode, useId, useState } from 'react'
import { Check, ChevronDown, ChevronRight, UserRound, X } from 'lucide-react'
import type { MayAssign } from '@/lib/access'
import { TaskFormValues } from '@/types'
import { Idea, WorkspaceMember } from '@/types/workspace'
import { Button } from '@/components/ui/Button'
import { Avatar } from '@/components/ui/Avatar'
import { IdeaSelect } from '@/components/ideas/IdeaSelect'
import { RichTextEditor } from '@/components/tasks/RichText'

function memberName(member: WorkspaceMember) {
  return member.fullName || member.email || 'Member'
}

type Assignment = {
  members: WorkspaceMember[]
  assignedTo: string[]
  onChange: (userIds: string[]) => void
  // Whom this person may add or take off; the others are shown as they are.
  mayAssign: MayAssign
}

function AssignmentField({ assignment }: { assignment: Assignment }) {
  const { mayAssign, assignedTo: selectedIds } = assignment
  const choices = assignment.members.filter(
    member => mayAssign(member.userId) || selectedIds.includes(member.userId),
  )
  const selectedMembers = assignment.members.filter(member =>
    selectedIds.includes(member.userId),
  )

  return (
    <div className="block text-xs font-semibold text-muted">
      <div className="mb-2 flex items-center justify-between gap-3">
        <span>Assign to</span>
        {selectedIds.length > 0 && selectedIds.every(mayAssign) && (
          <button
            type="button"
            onClick={() => assignment.onChange([])}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 text-tiny font-bold text-muted transition hover:bg-slate-100 hover:text-coral"
          >
            <X size={11} /> Clear
          </button>
        )}
      </div>
      <details className="group rounded-lg border border-line bg-surface">
        <summary className="flex min-h-[46px] cursor-pointer list-none items-center justify-between gap-3 px-3 py-2 text-sm text-ink outline-none transition focus-visible:ring-4 focus-visible:ring-sage/15 group-open:border-b group-open:border-line [&::-webkit-details-marker]:hidden">
          <span className="min-w-0 flex-1">
            {selectedMembers.length === 0 ? (
              <span className="text-muted">Choose assignees</span>
            ) : (
              <span className="flex flex-wrap gap-1.5">
                {selectedMembers.slice(0, 3).map(member => (
                  <span
                    key={member.userId}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-[var(--ws-accent-soft,#e9f0ec)] py-1 pl-1 pr-2 text-tiny font-bold text-[var(--ws-accent,#375b4b)]"
                  >
                    <Avatar person={member} className="h-5 w-5 text-[8px]" />
                    <span className="max-w-[8rem] truncate">
                      {memberName(member)}
                    </span>
                  </span>
                ))}
                {selectedMembers.length > 3 && (
                  <span className="rounded-full bg-slate-100 px-2 py-1 text-tiny font-bold text-muted">
                    +{selectedMembers.length - 3}
                  </span>
                )}
              </span>
            )}
          </span>
          <ChevronDown
            size={16}
            className="shrink-0 text-muted transition group-open:rotate-180"
          />
        </summary>
        <div className="grid max-h-52 origin-top gap-1 overflow-y-auto p-2 pr-1 animate-[dropdownIn_160ms_ease-out] sm:grid-cols-2">
          {choices.map(member => {
            const selected = selectedIds.includes(member.userId)
            return (
              <button
                type="button"
                key={member.userId}
                disabled={!mayAssign(member.userId)}
                onClick={() =>
                  assignment.onChange(
                    selected
                      ? selectedIds.filter(id => id !== member.userId)
                      : [...selectedIds, member.userId],
                  )
                }
                className={`flex min-w-0 items-center gap-2 rounded-lg border px-2 py-2 text-left transition disabled:cursor-not-allowed disabled:opacity-60 ${
                  selected
                    ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)] shadow-sm'
                    : 'border-transparent text-ink hover:border-line hover:bg-slate-50'
                }`}
              >
                <Avatar
                  person={member}
                  className="h-7 w-7 shrink-0 text-tiny"
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-bold">
                    {memberName(member)}
                  </span>
                  {(member.jobTitle || (member.email && member.fullName)) && (
                    <span className="block truncate text-tiny font-medium text-muted">
                      {member.jobTitle || member.email}
                    </span>
                  )}
                </span>
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full border ${
                    selected
                      ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent,#375b4b)] text-on-accent'
                      : 'border-line text-transparent'
                  }`}
                >
                  <Check size={12} />
                </span>
              </button>
            )
          })}
          {choices.length === 0 && (
            <div className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-3 text-xs text-muted">
              <UserRound size={14} />
              No members yet
            </div>
          )}
        </div>
      </details>
    </div>
  )
}

// The one form for creating or editing a task — the guest's local tasks and
// every kind of workspace task have the same fields. The only structural
// difference is handing a task to someone else, so that's the one optional
// slot; the wording differs a little between a guest's "today" and a
// workspace's plan, so that's two strings.
export function TaskForm({
  id,
  values,
  setValues,
  submitLabel,
  onSubmit,
  onCancel,
  top,
  assignment,
  planning,
  morePlanning,
  isMoreOpen = false,
  ideas,
  targetLabel = "Today's target",
  namePlaceholder = 'e.g. Project Development',
}: {
  // Given when the dialog sends the form from its top on a phone (`phoneSubmit`
  // of Modal); the buttons below are then left out there.
  id?: string
  values: TaskFormValues
  setValues: (values: TaskFormValues) => void
  submitLabel: string
  onSubmit: (event: FormEvent) => void
  onCancel: () => void
  // Under the name: something to start from.
  top?: ReactNode
  // Present only where a task can be given to someone else (a shared
  // workspace). Omit it for the guest dashboard and a personal workspace.
  assignment?: Assignment
  // Priority and due date: workspace tasks only.
  planning?: ReactNode
  // Start date, labels and repeat, under "More options".
  morePlanning?: ReactNode
  // Whether "More options" starts open, as when something is filled in there.
  isMoreOpen?: boolean
  ideas?: Idea[]
  targetLabel?: string
  namePlaceholder?: string
}) {
  const descriptionLabelId = useId()
  const [showsMore, setShowsMore] = useState(isMoreOpen)
  const update = (key: keyof TaskFormValues, value: string | boolean) =>
    setValues({ ...values, [key]: value })
  return (
    <form id={id} onSubmit={onSubmit} className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
        <label className="block text-xs font-semibold text-muted">
          Task name
          <input
            required
            value={values.name}
            onChange={event => update('name', event.target.value)}
            placeholder={namePlaceholder}
            className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        {top}
        {assignment && <AssignmentField assignment={assignment} />}
        {planning}
        <button
          type="button"
          aria-expanded={showsMore}
          onClick={() => setShowsMore(!showsMore)}
          className="flex min-h-9 items-center gap-1.5 text-xs font-semibold text-ink max-sm:min-h-11"
        >
          <ChevronRight
            size={14}
            aria-hidden
            className={`text-muted transition-transform ${showsMore ? 'rotate-90' : ''}`}
          />
          More options
          {!showsMore && (
            <span className="font-normal text-muted max-sm:hidden">
              Description, {morePlanning && 'repeat, labels, '}
              {targetLabel.toLowerCase()}
            </span>
          )}
        </button>
        {showsMore && (
          <>
            <div className="block text-xs font-semibold text-muted">
              <span id={descriptionLabelId}>Description</span>{' '}
              <span className="font-normal text-muted/80">(optional)</span>
              <RichTextEditor
                value={values.description || ''}
                onChange={description => update('description', description)}
                placeholder="Add details or notes..."
                labelledBy={descriptionLabelId}
              />
            </div>
            {morePlanning}
            {ideas && (
              <IdeaSelect
                ideas={ideas}
                value={values.ideaId || ''}
                onChange={ideaId => update('ideaId', ideaId)}
              />
            )}
            <label className="block text-xs font-semibold text-muted">
              {targetLabel}{' '}
              <span className="font-normal text-muted/80">(optional)</span>
              <div className="mt-2 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-2">
                <input
                  type="number"
                  min="0"
                  value={values.hours}
                  onChange={event => update('hours', event.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
                />
                <span className="text-detail font-normal">hours</span>
                <input
                  type="number"
                  min="0"
                  max="59"
                  value={values.minutes}
                  onChange={event => update('minutes', event.target.value)}
                  placeholder="0"
                  className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
                />
                <span className="text-detail font-normal">minutes</span>
              </div>
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={values.trackGoal}
                onChange={event => update('trackGoal', event.target.checked)}
                className="h-4 w-4 accent-forest"
              />{' '}
              Track overall goal
            </label>
            {values.trackGoal && (
              <div className="grid gap-3 sm:grid-cols-[1fr_100px]">
                <label className="block text-xs font-semibold text-muted">
                  Goal name
                  <input
                    value={values.goal}
                    onChange={event => update('goal', event.target.value)}
                    placeholder="Optional goal"
                    className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
                  />
                </label>
                <label className="block text-xs font-semibold text-muted">
                  Progress
                  <div className="mt-2 flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      value={values.progress}
                      onChange={event => update('progress', event.target.value)}
                      className="w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
                    />
                    <span className="text-forest">%</span>
                  </div>
                </label>
              </div>
            )}
          </>
        )}
      </div>
      <div
        className={`mt-4 flex shrink-0 justify-end gap-2 border-t border-line pb-6 pt-4 max-sm:pb-0 ${id ? 'max-sm:hidden' : ''}`}
      >
        <Button type="button" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button type="submit">{submitLabel}</Button>
      </div>
    </form>
  )
}
