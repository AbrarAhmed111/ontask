'use client'

import {
  KeyboardEvent,
  ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { Plus } from 'lucide-react'
import { PriorityFlag } from '@/components/development/DevelopmentBadges'
import { PanelSection } from '@/components/tasks/TaskPanelBody'
import { RichTextEditor, RichTextView } from '@/components/tasks/RichText'
import { LabelField } from '@/components/tasks/TaskPlanningFields'
import { Button } from '@/components/ui/Button'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { TimeOfDaySelect } from '@/components/workspaces/TimeOfDaySelect'
import { PRIORITIES, PRIORITY_LABELS } from '@/lib/development/tracking'
import { recurrenceOptions } from '@/lib/events'
import { labelChipClass } from '@/lib/tasks/labels'
import { changedPlan, plannedMinutesOf, taskToForm } from '@/lib/tasks/taskForm'
import type { TaskFormValues } from '@/types'
import type {
  TaskPriority,
  TaskRecurrence,
  WorkspaceTask,
} from '@/types/workspace'

// What can be changed in an open task where it stands: its name, how it is
// planned and what it says. Each is saved by itself, as soon as it is left.

export type SaveTask = (update: Partial<WorkspaceTask>) => void

const FIELD =
  'min-h-9 rounded-lg border border-transparent bg-transparent px-2 text-sm text-ink outline-none transition hover:border-line focus:border-sage focus:bg-surface focus:ring-4 focus:ring-sage/15 max-sm:min-h-11 max-sm:text-base'

// Escape leaves a field, and not the dialog around it. Modal listens on the
// document, where React listens too, so the others there are stopped as well.
function keepDialogOpen(event: KeyboardEvent) {
  event.stopPropagation()
  event.nativeEvent.stopImmediatePropagation()
}

export function TaskTitleField({
  name,
  onSave,
}: {
  name: string
  onSave: (name: string) => void
}) {
  const [draft, setDraft] = useState(name)
  const field = useRef<HTMLTextAreaElement>(null)
  const isLeaving = useRef(false)
  useEffect(() => setDraft(name), [name])
  useLayoutEffect(() => {
    const element = field.current
    if (!element) return
    element.style.height = 'auto'
    element.style.height = `${element.scrollHeight}px`
  }, [draft])
  return (
    <textarea
      ref={field}
      rows={1}
      aria-label="Task name"
      value={draft}
      onChange={event => setDraft(event.target.value.replace(/\n/g, ' '))}
      onKeyDown={event => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.currentTarget.blur()
        }
        if (event.key === 'Escape' && draft !== name) {
          keepDialogOpen(event)
          isLeaving.current = true
          setDraft(name)
          event.currentTarget.blur()
        }
      }}
      onBlur={() => {
        const wanted = draft.trim()
        if (isLeaving.current || !wanted) setDraft(name)
        else if (wanted !== name) onSave(wanted)
        isLeaving.current = false
      }}
      className="-ml-2 block w-full resize-none overflow-hidden rounded-lg border border-transparent bg-transparent px-2 py-1 text-xl font-bold leading-tight tracking-tight text-ink outline-none transition hover:border-line focus:border-sage focus:ring-4 focus:ring-sage/15"
    />
  )
}

function Row({
  label,
  isGroup = false,
  children,
}: {
  label: string
  // More than one control, or one that names itself.
  isGroup?: boolean
  children: ReactNode
}) {
  const Tag = isGroup ? 'div' : 'label'
  return (
    <Tag className="grid min-h-10 grid-cols-[6.5rem_minmax(0,1fr)] items-center gap-2 max-sm:min-h-12">
      <span className="text-xs text-muted">{label}</span>
      <span className="flex min-w-0 flex-wrap items-center gap-1.5">
        {children}
      </span>
    </Tag>
  )
}

// Saved when it is left, so that typing "45" is not first saved as 4.
function NumberField({
  value,
  max,
  label,
  onSave,
}: {
  value: string
  max?: number
  label: string
  onSave: (value: string) => void
}) {
  const [draft, setDraft] = useState(value)
  useEffect(() => setDraft(value), [value])
  return (
    <input
      type="number"
      inputMode="numeric"
      min={0}
      max={max}
      aria-label={label}
      placeholder="0"
      value={draft}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter') event.currentTarget.blur()
      }}
      onBlur={event => {
        if (!event.currentTarget.validity.valid) setDraft(value)
        else if (draft !== value) onSave(draft)
      }}
      className={`${FIELD} w-16 border-line text-right tabular-nums`}
    />
  )
}

export function TaskFields({
  task,
  canRepeat,
  people,
  parent,
  onSave,
}: {
  task: WorkspaceTask
  canRepeat: boolean
  // Who is on it. Omitted in a personal workspace.
  people?: ReactNode
  // Which task it is part of, where tasks have subtasks.
  parent?: ReactNode
  onSave: SaveTask
}) {
  const planning = useTaskPlanning()
  const [picksLabels, setPicksLabels] = useState(false)
  const form = taskToForm(task)
  const change = (patch: Partial<TaskFormValues>) => {
    const update = changedPlan({ ...form, ...patch }, task)
    if (Object.keys(update).length > 0) onSave(update)
  }
  const savePlanned = (patch: Partial<TaskFormValues>) =>
    onSave({ plannedMinutes: plannedMinutesOf({ ...form, ...patch }) })
  const labels = planning?.labels
  const own = labels?.labels.filter(label => task.labelIds?.includes(label.id))

  return (
    <div>
      {people && (
        <Row label="Assigned to" isGroup>
          {people}
        </Row>
      )}
      <Row label="Priority" isGroup>
        <SelectMenu<TaskPriority | ''>
          size="sm"
          label="Priority"
          value={form.priority ?? ''}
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
          onChange={priority => change({ priority })}
          className="w-40"
        />
      </Row>
      <Row label="Due" isGroup>
        <input
          type="date"
          aria-label="Due date"
          value={form.dueOn}
          onChange={event =>
            change({
              dueOn: event.target.value,
              // A first due date comes with a reminder, as in the form.
              ...(!form.dueOn && event.target.value
                ? { reminderOffsets: [0] }
                : {}),
            })
          }
          className={`${FIELD} border-line`}
        />
        {form.dueOn && (
          <span className="[&>select]:!mt-0 [&>select]:!py-1.5">
            <TimeOfDaySelect
              label="Due time"
              emptyLabel="Any time"
              value={form.dueTime ?? ''}
              onChange={dueTime => change({ dueTime })}
            />
          </span>
        )}
      </Row>
      <Row label="Start">
        <input
          type="date"
          value={form.startOn}
          max={form.dueOn || undefined}
          onChange={event => change({ startOn: event.target.value })}
          className={`${FIELD} border-line`}
        />
      </Row>
      <Row label="Planned time" isGroup>
        <NumberField
          label="Planned hours"
          value={form.hours}
          onSave={hours => savePlanned({ hours })}
        />
        <span className="text-xs text-muted">h</span>
        <NumberField
          label="Planned minutes"
          max={59}
          value={form.minutes}
          onSave={minutes => savePlanned({ minutes })}
        />
        <span className="text-xs text-muted">min</span>
      </Row>
      {canRepeat && form.dueOn && (
        <Row label="Repeat" isGroup>
          <SelectMenu<TaskRecurrence>
            size="sm"
            label="Repeat"
            value={form.recurrence ?? 'none'}
            options={recurrenceOptions(form.dueOn)}
            onChange={recurrence => change({ recurrence })}
            className="w-56 max-w-full"
          />
        </Row>
      )}
      {labels?.available && (
        <Row label="Labels" isGroup>
          {own?.map(label => (
            <span
              key={label.id}
              className={`max-w-[12rem] truncate rounded-full px-2 py-0.5 text-detail font-semibold ${labelChipClass(label.color)}`}
            >
              {label.name}
            </span>
          ))}
          <span className="relative">
            <button
              type="button"
              aria-expanded={picksLabels}
              onClick={() => setPicksLabels(true)}
              className="inline-flex min-h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-11"
            >
              <Plus size={13} /> {own?.length ? 'Change' : 'Add a label'}
            </button>
            {picksLabels && (
              <DropdownPanel
                align="left"
                onClose={() => setPicksLabels(false)}
                className="w-72 p-3"
              >
                <LabelField
                  labels={labels.labels}
                  selected={form.labelIds ?? []}
                  onChange={labelIds => change({ labelIds })}
                  onCreate={labels.createLabel}
                />
              </DropdownPanel>
            )}
          </span>
        </Row>
      )}
      {parent && (
        <Row label="Part of" isGroup>
          {parent}
        </Row>
      )}
    </div>
  )
}

export function TaskDescription({
  value,
  onSave,
}: {
  value: string | null | undefined
  // Omitted for who may only read it.
  onSave?: (description: string | null) => void
}) {
  // Null while it is only read.
  const [draft, setDraft] = useState<string | null>(null)
  if (!value && !onSave) return null
  if (draft === null && !value)
    return (
      <button
        type="button"
        onClick={() => setDraft('')}
        className="min-h-11 w-full rounded-lg border border-dashed border-line px-3 text-left text-sm text-muted transition hover:border-sage hover:text-ink"
      >
        Add a description
      </button>
    )
  return (
    <PanelSection
      title="Description"
      action={
        onSave &&
        draft === null && (
          <button
            type="button"
            onClick={() => setDraft(value ?? '')}
            className="min-h-8 rounded-lg px-2 text-xs font-semibold text-muted transition hover:bg-slate-100 hover:text-ink max-sm:min-h-11"
          >
            Edit
          </button>
        )
      }
    >
      {draft === null ? (
        <RichTextView
          value={value ?? ''}
          className="max-w-[70ch] text-sm leading-relaxed text-ink/90 max-sm:text-[15px]"
        />
      ) : (
        <>
          <RichTextEditor
            value={draft}
            onChange={setDraft}
            placeholder="Add details…"
          />
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setDraft(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                onSave?.(draft.trim() || null)
                setDraft(null)
              }}
            >
              Save
            </Button>
          </div>
        </>
      )}
    </PanelSection>
  )
}
