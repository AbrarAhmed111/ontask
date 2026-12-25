'use client'

import { FormEvent, useState } from 'react'
import { Loader2, Pencil } from 'lucide-react'
import type { WorkspaceMember } from '@/types/workspace'

export const JOB_TITLE_MAX = 60

// What somebody does here, in their own words. It gives them no rights.
export function JobTitle({
  member,
  isMe,
  onSave,
}: {
  member: WorkspaceMember
  isMe: boolean
  // Omitted for somebody who may not change it.
  onSave?: (title: string) => Promise<{ success: boolean }>
}) {
  const [draft, setDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const title = member.jobTitle ?? ''
  const name = member.fullName || member.email || 'this member'

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (draft === null) return
    if (draft.trim() === title) return setDraft(null)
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
          aria-label={isMe ? 'Your job title' : `Job title of ${name}`}
          value={draft}
          maxLength={JOB_TITLE_MAX}
          placeholder="Software Engineer"
          disabled={saving}
          onChange={event => setDraft(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Escape') setDraft(null)
          }}
          className="w-56 max-w-full rounded-lg border border-line bg-surface px-2.5 py-1.5 text-xs text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
        />
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-1 rounded-lg bg-[var(--ws-accent,#375b4b)] px-2.5 py-1.5 text-[11px] font-bold text-on-accent disabled:opacity-50"
        >
          {saving && <Loader2 size={11} className="animate-spin" />} Save
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => setDraft(null)}
          className="rounded-lg px-2 py-1.5 text-[11px] font-semibold text-muted hover:text-ink"
        >
          Cancel
        </button>
      </form>
    )

  if (!onSave)
    return title ? (
      <p className="mt-0.5 truncate text-[11px] text-muted">{title}</p>
    ) : null

  return (
    <button
      type="button"
      onClick={() => setDraft(title)}
      aria-label={
        isMe ? 'Change your job title' : `Change job title of ${name}`
      }
      className="group mt-0.5 flex max-w-full items-center gap-1.5 text-left text-[11px] text-muted transition hover:text-ink"
    >
      <span className={`truncate ${title ? '' : 'italic'}`}>
        {title || (isMe ? 'Add your job title' : 'No job title')}
      </span>
      <Pencil
        size={10}
        aria-hidden
        className="shrink-0 opacity-60 group-hover:opacity-100"
      />
    </button>
  )
}
