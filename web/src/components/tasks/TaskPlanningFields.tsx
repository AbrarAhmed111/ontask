'use client'

import { useEffect, useRef, useState } from 'react'
import { Bell, Check, Plus } from 'lucide-react'
import { PriorityFlag } from '@/components/development/DevelopmentBadges'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { TimeOfDaySelect } from '@/components/workspaces/TimeOfDaySelect'
import type { LabelResult } from '@/hooks/useWorkspaceLabels'
import { PRIORITIES, PRIORITY_LABELS } from '@/lib/development/tracking'
import { recurrenceOptions } from '@/lib/events'
import { shiftDay } from '@/lib/dailyUpdates'
import {
  LABEL_NAME_MAX,
  labelChipClass,
  labelDotClass,
} from '@/lib/tasks/labels'
import { reminderOffsetsFor, taskReminderLabel } from '@/lib/tasks/planning'
import type { TaskFormValues } from '@/types'
import type {
  TaskPriority,
  TaskRecurrence,
  WorkspaceLabel,
} from '@/types/workspace'

const FIELD_CLASS =
  'mt-2 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15'

const QUICK_DATES = [
  ['Today', 0],
  ['Tomorrow', 1],
  ['Next week', 7],
] as const

// Priority, due date, reminders, repeat and labels, for the workspace task
// form. Reminders and repeat only mean something once there is a due date, so
// they appear with one.
export function TaskPlanningFields({
  values,
  onChange,
  canRepeat = true,
  labels,
  onCreateLabel,
  today,
  part,
}: {
  values: TaskFormValues
  onChange: (patch: Partial<TaskFormValues>) => void
  canRepeat?: boolean
  // Omitted where labels aren't available; the field is then left out.
  labels?: WorkspaceLabel[]
  onCreateLabel?: (name: string) => Promise<LabelResult>
  // The workspace's day. With it a phone offers the usual dates as buttons.
  today?: string
  // The first two fields, or the others; both when left out.
  part?: 'main' | 'more'
}) {
  const dueOn = values.dueOn ?? ''
  const hasTime = Boolean(values.dueTime)
  const reminders = values.reminderOffsets ?? []

  const setDueOn = (day: string) =>
    onChange({
      dueOn: day,
      // A first due date comes with a reminder; one already set keeps
      // whatever was chosen, none included.
      ...(!dueOn && day ? { reminderOffsets: [0] } : {}),
    })

  return (
    <>
      {part !== 'more' && (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="text-xs font-semibold text-muted">
              Priority
              <SelectMenu<TaskPriority | ''>
                label="Priority"
                value={values.priority ?? ''}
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
                onChange={priority => onChange({ priority })}
                className="mt-2"
              />
            </div>
            <label className="block text-xs font-semibold text-muted">
              Due date{' '}
              <span className="font-normal text-muted/80">(optional)</span>
              <input
                type="date"
                value={dueOn}
                onChange={event => setDueOn(event.target.value)}
                className={FIELD_CLASS}
              />
            </label>
          </div>
          {today && (
            <div className="!mt-2.5 flex gap-2 sm:hidden">
              {QUICK_DATES.map(([name, days]) => {
                const day = shiftDay(today, days)
                const on = dueOn === day
                return (
                  <button
                    key={name}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setDueOn(on ? '' : day)}
                    className={`min-h-11 flex-1 rounded-xl border text-sm font-semibold ${
                      on
                        ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]'
                        : 'border-line text-ink'
                    }`}
                  >
                    {name}
                  </button>
                )
              })}
            </div>
          )}
        </>
      )}
      {part !== 'main' && (
        <>
          <label className="block text-xs font-semibold text-muted">
            Start date{' '}
            <span className="font-normal text-muted/80">(optional)</span>
            <input
              type="date"
              value={values.startOn ?? ''}
              max={dueOn || undefined}
              onChange={event => onChange({ startOn: event.target.value })}
              className={FIELD_CLASS}
            />
          </label>

          {dueOn && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block text-xs font-semibold text-muted">
                  Due time
                  <TimeOfDaySelect
                    emptyLabel="Any time that day"
                    value={values.dueTime ?? ''}
                    onChange={dueTime => onChange({ dueTime })}
                  />
                </label>
                {canRepeat && (
                  <div className="text-xs font-semibold text-muted">
                    Repeat
                    <SelectMenu<TaskRecurrence>
                      label="Repeat"
                      value={values.recurrence ?? 'none'}
                      options={recurrenceOptions(dueOn)}
                      onChange={recurrence => onChange({ recurrence })}
                      className="mt-2"
                    />
                  </div>
                )}
              </div>
              {canRepeat && (values.recurrence ?? 'none') !== 'none' && (
                <p className="!mt-1.5 text-detail text-muted">
                  Finishing or skipping this task creates the next one.
                </p>
              )}

              <fieldset>
                <legend className="flex items-center gap-1.5 text-xs font-semibold text-muted">
                  <Bell size={12} /> Remind
                </legend>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {reminderOffsetsFor(hasTime).map(offset => {
                    const on = reminders.includes(offset)
                    return (
                      <button
                        key={offset}
                        type="button"
                        aria-pressed={on}
                        onClick={() =>
                          onChange({
                            reminderOffsets: on
                              ? reminders.filter(o => o !== offset)
                              : [...reminders, offset],
                          })
                        }
                        className={`rounded-full border px-2.5 py-1 text-detail font-semibold transition ${
                          on
                            ? 'border-[var(--ws-accent,#375b4b)] bg-[var(--ws-accent,#375b4b)] text-on-accent'
                            : 'border-line text-muted hover:border-sage hover:text-ink'
                        }`}
                      >
                        {taskReminderLabel(offset, hasTime)}
                      </button>
                    )
                  })}
                </div>
                <p className="mt-1.5 text-detail text-muted">
                  {hasTime
                    ? 'Also sent once if it is an hour overdue.'
                    : 'Sent at 9:00 AM, and once more if it is overdue the next day.'}
                </p>
              </fieldset>
            </>
          )}

          {labels && (
            <LabelField
              labels={labels}
              selected={values.labelIds ?? []}
              onChange={labelIds => onChange({ labelIds })}
              onCreate={onCreateLabel}
            />
          )}
        </>
      )}
    </>
  )
}

export function LabelField({
  labels,
  selected,
  onChange,
  onCreate,
}: {
  labels: WorkspaceLabel[]
  selected: string[]
  onChange: (labelIds: string[]) => void
  onCreate?: (name: string) => Promise<LabelResult>
}) {
  const [name, setName] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // The form can change while a new label is being saved; adding it must build
  // on what the form holds by then, not on what it held at the click.
  const latest = useRef({ selected, onChange })
  useEffect(() => {
    latest.current = { selected, onChange }
  })

  const add = async () => {
    if (!onCreate || saving || !name.trim()) return
    // Typing the name of one that exists just picks it.
    const existing = labels.find(
      label => label.name.toLowerCase() === name.trim().toLowerCase(),
    )
    if (existing) {
      if (!selected.includes(existing.id)) onChange([...selected, existing.id])
      setName('')
      setError(null)
      return
    }
    setSaving(true)
    const result = await onCreate(name)
    setSaving(false)
    if (!result.ok) {
      setError(result.error)
      return
    }
    setError(null)
    setName('')
    latest.current.onChange([...latest.current.selected, result.label.id])
  }

  return (
    <fieldset>
      <legend className="text-xs font-semibold text-muted">
        Labels <span className="font-normal text-muted/80">(optional)</span>
      </legend>
      <div className="mt-2 flex max-h-32 flex-wrap items-center gap-1.5 overflow-y-auto">
        {labels.map(label => {
          const on = selected.includes(label.id)
          return (
            <button
              key={label.id}
              type="button"
              aria-pressed={on}
              onClick={() =>
                onChange(
                  on
                    ? selected.filter(id => id !== label.id)
                    : [...selected, label.id],
                )
              }
              className={`inline-flex max-w-full items-center gap-1.5 rounded-full border px-2.5 py-1 text-detail font-semibold transition ${
                on
                  ? `border-current ${labelChipClass(label.color)}`
                  : 'border-line text-muted hover:border-sage hover:text-ink'
              }`}
            >
              {on ? (
                <Check size={11} className="shrink-0" />
              ) : (
                <span
                  aria-hidden
                  className={`h-2 w-2 shrink-0 rounded-full ${labelDotClass(label.color)}`}
                />
              )}
              <span className="truncate">{label.name}</span>
            </button>
          )
        })}
      </div>
      {onCreate && (
        <div className="mt-2 flex gap-2">
          <input
            aria-label="New label"
            value={name}
            maxLength={LABEL_NAME_MAX}
            onChange={event => {
              setName(event.target.value)
              setError(null)
            }}
            onKeyDown={event => {
              // Enter adds the label instead of saving the task.
              if (event.key !== 'Enter') return
              event.preventDefault()
              void add()
            }}
            placeholder="New label"
            className="min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 py-1.5 text-xs text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
          <button
            type="button"
            onClick={() => void add()}
            disabled={saving || !name.trim()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-line px-2.5 py-1.5 text-detail font-semibold text-muted transition hover:border-sage hover:text-ink disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus size={12} /> Add
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-1.5 text-detail font-semibold text-coral">
          {error}
        </p>
      )}
    </fieldset>
  )
}
