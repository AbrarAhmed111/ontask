'use client'

import { FormEvent, useState } from 'react'
import { Loader2, Plus, Stamp } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import type { Outcome } from '@/hooks/useProjects'
import { Approval, useProjectApprovals } from '@/hooks/useProjectApprovals'
import { timeAgo } from '@/lib/time'
import { showErrorToast } from '@/lib/toast'

const FIELD_CLASS =
  'mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15'
const OLDER = 3

const STATUS: Record<Approval['status'], { label: string; className: string }> =
  {
    pending: {
      label: 'Waiting for an answer',
      className: 'bg-slate-100 text-ink',
    },
    approved: {
      label: 'Approved',
      className:
        'bg-[var(--ws-accent-soft,#e9f0ec)] text-[var(--ws-accent,#375b4b)]',
    },
    changes_requested: {
      label: 'Changes asked for',
      className: 'bg-coral/10 text-coral',
    },
    withdrawn: { label: 'Taken back', className: 'bg-slate-100 text-muted' },
  }

function AskModal({
  onAsk,
  onClose,
}: {
  onAsk: (title: string, details: string) => Promise<Outcome>
  onClose: () => void
}) {
  const [title, setTitle] = useState('')
  const [details, setDetails] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !title.trim()) return
    setBusy(true)
    const result = await onAsk(title.trim(), details.trim())
    setBusy(false)
    if (result.success) onClose()
    else setError(result.error)
  }
  return (
    <Modal eyebrow="Project" title="Ask for approval" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <p className="text-xs leading-5 text-muted">
          Every client of this project is asked. The first answer counts.
        </p>
        <label className="block text-xs font-semibold text-muted">
          What should they agree to?
          <input
            autoFocus
            required
            value={title}
            maxLength={200}
            placeholder="The final homepage design"
            onChange={event => setTitle(event.target.value)}
            className={FIELD_CLASS}
          />
        </label>
        <label className="block text-xs font-semibold text-muted">
          Details <span className="font-normal">(optional)</span>
          <textarea
            value={details}
            maxLength={4000}
            rows={4}
            onChange={event => setDetails(event.target.value)}
            className={FIELD_CLASS}
          />
        </label>
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" disabled={busy || !title.trim()}>
            {busy && <Loader2 size={13} className="animate-spin" />} Ask
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function AnswerForm({
  onAnswer,
}: {
  onAnswer: (approve: boolean, note: string) => Promise<Outcome>
}) {
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const answer = async (approve: boolean) => {
    if (busy) return
    if (!approve && !note.trim()) {
      setError('Say what has to change.')
      return
    }
    setBusy(true)
    setError('')
    const result = await onAnswer(approve, note.trim())
    setBusy(false)
    if (!result.success) setError(result.error)
  }
  return (
    <div className="mt-3">
      <textarea
        aria-label="Your comment"
        placeholder="Add a comment. To ask for changes, say what has to change."
        value={note}
        maxLength={2000}
        rows={2}
        onChange={event => setNote(event.target.value)}
        className={`${FIELD_CLASS} mt-0`}
      />
      {error && (
        <p role="alert" className="mt-1 text-xs text-coral">
          {error}
        </p>
      )}
      <div className="mt-2 flex flex-wrap gap-2">
        <Button disabled={busy} onClick={() => void answer(true)}>
          Approve
        </Button>
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void answer(false)}
        >
          Ask for changes
        </Button>
      </div>
    </div>
  )
}

// What the clients are asked to agree to, and what they said. The team asks and
// takes back; a client answers. For a client there is no card until there is
// something in it.
export function ProjectApprovals({
  projectId,
  userId,
  isClient = false,
  mayAsk = false,
  mayTakeBackAny = false,
  hasClients = false,
}: {
  projectId: string
  userId: string
  isClient?: boolean
  mayAsk?: boolean
  mayTakeBackAny?: boolean
  hasClients?: boolean
}) {
  const { approvals, failed, request, answer, withdraw } = useProjectApprovals(
    projectId,
    userId,
  )
  const [asking, setAsking] = useState(false)
  const [all, setAll] = useState(false)
  const pending = approvals?.filter(one => one.status === 'pending') ?? []
  const answered = approvals?.filter(one => one.status !== 'pending') ?? []
  if (approvals?.length === 0 && (isClient || !hasClients)) return null
  if (!approvals && !failed) return null

  const row = (one: Approval) => {
    const status = STATUS[one.status]
    return (
      <li key={one.id} className="px-5 py-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <p className="min-w-0 break-words text-[13px] font-semibold text-ink">
            {one.title}
          </p>
          <span
            className={`shrink-0 rounded-full px-2 py-0.5 text-tiny font-semibold ${status.className}`}
          >
            {isClient && one.status === 'pending'
              ? 'Waiting for your answer'
              : status.label}
          </span>
        </div>
        {one.details && (
          <p className="mt-1 whitespace-pre-wrap break-words text-xs leading-5 text-ink">
            {one.details}
          </p>
        )}
        <p className="mt-1 text-xs text-muted">
          {one.answeredAt
            ? `Answered by ${one.answeredByName ?? 'a client'}, ${timeAgo(one.answeredAt)}`
            : `Asked by ${one.requestedByName}, ${timeAgo(one.requestedAt)}`}
        </p>
        {one.answerNote && (
          <p className="mt-2 whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-xs leading-5 text-ink">
            {one.answerNote}
          </p>
        )}
        {one.status === 'pending' &&
          (isClient ? (
            <AnswerForm
              onAnswer={(approve, note) => answer(one.id, approve, note)}
            />
          ) : (
            (mayTakeBackAny || one.requestedBy === userId) && (
              <button
                type="button"
                onClick={() =>
                  void withdraw(one.id).then(result => {
                    if (!result.success) showErrorToast(result.error)
                  })
                }
                className="mt-1 min-h-8 text-xs font-semibold text-muted underline hover:text-ink"
              >
                Take back
              </button>
            )
          ))}
      </li>
    )
  }

  return (
    <SettingsCard
      icon={Stamp}
      title="Approvals"
      action={
        mayAsk &&
        hasClients && (
          <Button variant="secondary" onClick={() => setAsking(true)}>
            <Plus size={13} /> Ask
          </Button>
        )
      }
    >
      {failed && (
        <p role="alert" className="px-5 pt-4 text-xs text-coral">
          Couldn&rsquo;t load the approvals. Check your connection.
        </p>
      )}
      {approvals?.length === 0 ? (
        <p className="px-5 py-6 text-center text-xs text-muted">
          Ask the clients of this project to agree to something, and keep their
          answer here.
        </p>
      ) : (
        <ul className="divide-y divide-line/70">
          {pending.map(row)}
          {(all ? answered : answered.slice(0, OLDER)).map(row)}
        </ul>
      )}
      {answered.length > OLDER && (
        <button
          type="button"
          aria-expanded={all}
          onClick={() => setAll(current => !current)}
          className="min-h-9 px-5 pb-3 text-xs font-semibold text-muted hover:text-ink"
        >
          {all ? 'Show less' : `Show ${answered.length - OLDER} more`}
        </button>
      )}
      {asking && <AskModal onAsk={request} onClose={() => setAsking(false)} />}
    </SettingsCard>
  )
}
