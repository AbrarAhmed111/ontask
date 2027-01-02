'use client'

import { FormEvent, useState } from 'react'
import { Loader2, Pencil } from 'lucide-react'

// One line of text that turns into a field when clicked.
export function EditableLine({
  value,
  emptyText,
  fieldLabel,
  buttonLabel,
  placeholder,
  maxLength,
  isRequired = false,
  className = 'mt-0.5 text-detail text-muted',
  onSave,
}: {
  value: string
  // Said when there is no value yet.
  emptyText: string
  fieldLabel: string
  buttonLabel: string
  placeholder?: string
  maxLength: number
  isRequired?: boolean
  className?: string
  // Omitted for somebody who may not change it.
  onSave?: (value: string) => Promise<{ success: boolean }>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === null) return
    if (draft.trim() === value) return setDraft(null)
    if (isRequired && !draft.trim()) return
    setSaving(true)
    const result = await onSave?.(draft)
    setSaving(false)
    // What was typed stays when it could not be saved.
    if (result?.success) setDraft(null)
  }

  if (draft !== null)
    return (
      <form
        onSubmit={submit}
        className="mt-1 flex flex-wrap items-center gap-1.5"
      >
        <input
          autoFocus
          aria-label={fieldLabel}
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          disabled={saving}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key !== 'Escape') return
            // Only the field, not the dialog it is in.
            event.stopPropagation()
            setDraft(null)
          }}
          className="w-56 max-w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
        />
        <button
          type="submit"
          disabled={saving || (isRequired && !draft.trim())}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--ws-accent,#375b4b)] px-2.5 py-1.5 text-detail font-bold text-on-accent disabled:opacity-50"
        >
          {saving && <Loader2 size={11} className="animate-spin" />} Save
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setDraft(null)}
          className="rounded-lg px-2 py-1.5 text-detail font-semibold text-muted hover:text-ink"
        >
          Cancel
        </button>
      </form>
    )

  if (!onSave)
    return value ? <p className={`truncate ${className}`}>{value}</p> : null

  return (
    <button
      type="button"
      onClick={() => setDraft(value)}
      aria-label={buttonLabel}
      className={`group flex max-w-full items-center gap-1.5 text-left transition hover:text-ink ${className}`}
    >
      <span className={`truncate ${value ? '' : 'italic'}`}>
        {value || emptyText}
      </span>
      <Pencil
        size={10}
        aria-hidden
        className="shrink-0 opacity-60 group-hover:opacity-100"
      />
    </button>
  )
}
