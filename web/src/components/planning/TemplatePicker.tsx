'use client'

import { useState } from 'react'
import { ChevronDown, LayoutTemplate, Pencil, Trash2 } from 'lucide-react'
import { DropdownPanel } from '@/components/ui/DropdownPanel'
import { useTaskPlanning } from '@/components/workspaces/TaskPlanningContext'
import { useCan } from '@/components/workspaces/WorkspaceDetailContext'
import {
  TaskTemplate,
  TemplateKind,
  taskCountText,
} from '@/lib/planning/templates'
import { showErrorToast } from '@/lib/toast'

const ACTION_CLASS =
  'shrink-0 rounded-md p-1.5 text-muted transition hover:text-ink disabled:opacity-50'
const SMALL_BUTTON =
  'shrink-0 rounded-md px-2 py-1 text-[11px] font-bold transition disabled:opacity-50'

// "Start from a template", in the form for a new task or Goal. Also the place to
// rename or delete one. Renders nothing where there are no templates.
export function TemplatePicker<K extends TemplateKind>({
  kind,
  onPick,
}: {
  kind: K
  onPick: (template: Extract<TaskTemplate, { kind: K }>) => void
}) {
  const planning = useTaskPlanning()
  const can = useCan()
  const [open, setOpen] = useState(false)
  const templates = (planning?.templates.templates ?? []).filter(
    (template): template is Extract<TaskTemplate, { kind: K }> =>
      template.kind === kind,
  )
  if (!planning || templates.length === 0) return null

  return (
    <div
      className="relative"
      onKeyDown={event => {
        if (event.key !== 'Escape' || !open) return
        event.stopPropagation()
        setOpen(false)
      }}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(value => !value)}
        className="inline-flex items-center gap-1.5 rounded-lg border border-dashed border-line px-3 py-2 text-xs font-semibold text-muted outline-none transition hover:border-sage hover:text-ink focus-visible:border-sage focus-visible:ring-4 focus-visible:ring-sage/15"
      >
        <LayoutTemplate size={13} /> Start from a template
        <ChevronDown size={13} />
      </button>
      {open && (
        <DropdownPanel
          onClose={() => setOpen(false)}
          align="left"
          className="w-80 p-1.5"
        >
          <ul className="max-h-64 overflow-y-auto">
            {templates.map(template => (
              <TemplateRow
                key={template.id}
                template={template}
                canManage={
                  can('manage_library') ||
                  template.createdBy === planning.userId
                }
                onPick={() => {
                  onPick(template)
                  setOpen(false)
                }}
                onRename={name =>
                  planning.templates.renameTemplate(template.id, name)
                }
                onDelete={() => planning.templates.deleteTemplate(template.id)}
              />
            ))}
          </ul>
        </DropdownPanel>
      )}
    </div>
  )
}

function TemplateRow({
  template,
  canManage,
  onPick,
  onRename,
  onDelete,
}: {
  template: TaskTemplate
  canManage: boolean
  onPick: () => void
  onRename: (name: string) => Promise<boolean>
  onDelete: () => Promise<boolean>
}) {
  const [mode, setMode] = useState<'rename' | 'delete' | null>(null)
  const [name, setName] = useState(template.name)
  const [busy, setBusy] = useState(false)
  const run = async (action: Promise<boolean>) => {
    setBusy(true)
    const done = await action
    setBusy(false)
    if (done) setMode(null)
    else showErrorToast("Couldn't do that. Please try again.")
  }

  if (mode === 'rename')
    return (
      <li className="flex items-center gap-1.5 p-1">
        {/* Not a form: this list is already inside one. */}
        <input
          autoFocus
          aria-label={`New name for ${template.name}`}
          value={name}
          maxLength={120}
          onChange={event => setName(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter') {
              event.preventDefault()
              if (name.trim() && !busy) void run(onRename(name))
            }
            if (event.key === 'Escape') {
              event.stopPropagation()
              setMode(null)
            }
          }}
          className="min-w-0 flex-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-sage focus:ring-4 focus:ring-sage/15"
        />
        <button
          type="button"
          disabled={busy || !name.trim()}
          onClick={() => void run(onRename(name))}
          className={`${SMALL_BUTTON} bg-[var(--ws-accent,#375b4b)] text-on-accent`}
        >
          Rename
        </button>
      </li>
    )
  if (mode === 'delete')
    return (
      <li className="flex items-center gap-1.5 p-1 pl-2.5">
        <span className="min-w-0 flex-1 truncate text-xs text-muted">
          Delete {template.name}?
        </span>
        <button
          type="button"
          autoFocus
          onClick={() => setMode(null)}
          className={`${SMALL_BUTTON} text-muted hover:text-ink`}
        >
          Keep
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => void run(onDelete())}
          className={`${SMALL_BUTTON} bg-coral text-on-accent`}
        >
          Delete
        </button>
      </li>
    )
  return (
    <li className="flex items-center gap-0.5 rounded-lg pr-1 hover:bg-slate-100">
      <button
        type="button"
        onClick={onPick}
        className="min-w-0 flex-1 px-2.5 py-2 text-left"
      >
        <span className="block truncate text-xs font-semibold text-ink">
          {template.name}
        </span>
        {template.kind === 'goal' && (
          <span className="block text-[10px] text-muted">
            {taskCountText(template.taskCount)}
          </span>
        )}
      </button>
      {canManage && (
        <>
          <button
            type="button"
            aria-label={`Rename ${template.name}`}
            onClick={() => {
              setName(template.name)
              setMode('rename')
            }}
            className={ACTION_CLASS}
          >
            <Pencil size={12} />
          </button>
          <button
            type="button"
            aria-label={`Delete ${template.name}`}
            onClick={() => setMode('delete')}
            className={`${ACTION_CLASS} hover:text-coral`}
          >
            <Trash2 size={12} />
          </button>
        </>
      )}
    </li>
  )
}
