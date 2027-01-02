'use client'

import { FormEvent, useState } from 'react'
import { Link } from '@/components/navigation/Link'
import { ArrowUpRight, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Modal } from '@/components/ui/Modal'
import { SelectMenu } from '@/components/ui/SelectMenu'
import { TimeOfDaySelect } from '@/components/workspaces/TimeOfDaySelect'
import type { MyTask } from '@/lib/planning/myWork'
import {
  DAY_END,
  Span,
  TimeBlock,
  blockName,
  moveSpan,
  toTimeOfDay,
} from '@/lib/planning/timeline'

const minutesOf = (time: string) => {
  const [hour, minute] = time.split(':').map(Number)
  return hour * 60 + minute
}

export type TimeBlockValues = {
  taskId: string | null
  title: string | null
  span: Span
}

// Sets time aside, or changes a block: all a drag can do, and what a drag can't
// say, which is what the time is for.
export function TimeBlockDialog({
  block,
  initialSpan,
  tasks,
  onSave,
  onRemove,
  onClose,
}: {
  // Null for a new one.
  block: TimeBlock | null
  initialSpan: Span
  // What a new one can be for.
  tasks: MyTask[]
  onSave: (values: TimeBlockValues) => void
  onRemove: () => void
  onClose: () => void
}) {
  const [taskId, setTaskId] = useState(block?.taskId ?? '')
  const [title, setTitle] = useState(block?.title ?? '')
  const [span, setSpan] = useState(initialSpan)
  const name = title.trim()
  const problem =
    span.end <= span.start ? 'It has to end after it starts.' : null

  const save = (event: FormEvent) => {
    event.preventDefault()
    if (problem || (!taskId && !name)) return
    onSave({ taskId: taskId || null, title: taskId ? null : name, span })
  }

  return (
    <Modal
      eyebrow="Only you can see this"
      title={block ? 'Time block' : 'Set time aside'}
      onClose={onClose}
    >
      <form onSubmit={save} className="space-y-4">
        {block?.taskId ? (
          <p className="text-sm font-bold text-ink">
            {blockName(block)}
            {block.task && (
              <Link
                href={`/workspaces/${block.task.slug}/tasks?task=${block.taskId}`}
                className="ml-2 inline-flex items-center gap-0.5 text-xs font-semibold text-[var(--ws-accent,#375b4b)] hover:underline"
              >
                Open <ArrowUpRight size={12} aria-hidden />
              </Link>
            )}
          </p>
        ) : (
          <>
            {!block && tasks.length > 0 && (
              <div className="text-xs font-semibold text-muted">
                Task{' '}
                <span className="font-normal text-muted/80">(optional)</span>
                <SelectMenu
                  label="Task"
                  value={taskId}
                  options={[
                    { value: '', label: 'No task' },
                    ...tasks.map(({ task, workspace }) => ({
                      value: task.id,
                      label: task.name,
                      description: workspace.name,
                    })),
                  ]}
                  onChange={setTaskId}
                  className="mt-2"
                />
              </div>
            )}
            {!taskId && (
              <label className="block text-xs font-semibold text-muted">
                What is it for?
                <input
                  required
                  autoFocus
                  value={title}
                  maxLength={200}
                  onChange={event => setTitle(event.target.value)}
                  placeholder="Deep work"
                  className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/70 focus:border-[var(--ws-accent,#375b4b)] focus:ring-4 focus:ring-[var(--ws-accent-soft,#e9f0ec)]"
                />
              </label>
            )}
          </>
        )}
        <div className="grid grid-cols-2 gap-4">
          <label className="block text-xs font-semibold text-muted">
            From
            <TimeOfDaySelect
              value={toTimeOfDay(span.start)}
              // Its length stays the same.
              onChange={time =>
                setSpan(current =>
                  current.end > current.start
                    ? moveSpan(current, minutesOf(time) - current.start)
                    : { ...current, start: minutesOf(time) },
                )
              }
            />
          </label>
          <label className="block text-xs font-semibold text-muted">
            To
            <TimeOfDaySelect
              value={toTimeOfDay(span.end)}
              onChange={time =>
                setSpan(current => ({
                  ...current,
                  end: minutesOf(time) || DAY_END,
                }))
              }
            />
          </label>
        </div>
        {problem && (
          <p role="alert" className="text-xs font-semibold text-coral">
            {problem}
          </p>
        )}
        <div className="flex items-center justify-end gap-2 pt-1">
          {block && (
            <Button variant="danger" className="mr-auto" onClick={onRemove}>
              <Trash2 size={13} /> Remove
            </Button>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={problem !== null}>
            {block ? 'Save' : 'Set aside'}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
