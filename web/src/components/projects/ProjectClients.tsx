'use client'

import { FormEvent, useState } from 'react'
import { Handshake, Loader2, Settings2, UserPlus, X } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Avatar } from '@/components/ui/Avatar'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import type { useProjectClients } from '@/hooks/useProjectDetail'
import type { Outcome } from '@/hooks/useProjects'
import { CLIENT_ACCESS } from '@/lib/projects/projects'
import { showErrorToast, showSuccessToast } from '@/lib/toast'
import type {
  ClientAccess,
  ProjectClient,
  WorkspaceInvitation,
} from '@/types/workspace'

function AccessList({
  access,
  onChange,
}: {
  access: ClientAccess[]
  onChange: (access: ClientAccess[]) => void
}) {
  return (
    <fieldset>
      <legend className="text-xs font-semibold text-muted">
        They always see the name, dates, Goals, progress and updates. They may
        also:
      </legend>
      <div className="mt-2 divide-y divide-line/70 rounded-xl border border-line px-3">
        {CLIENT_ACCESS.map(({ key, label, hint }) => (
          <label
            key={key}
            className="flex cursor-pointer items-start gap-3 py-2.5"
          >
            <input
              type="checkbox"
              checked={access.includes(key)}
              onChange={event =>
                onChange(
                  event.target.checked
                    ? [...access, key]
                    : access.filter(item => item !== key),
                )
              }
              className="mt-0.5 h-4 w-4 accent-[var(--ws-accent,#375b4b)]"
            />
            <span>
              <span className="block text-xs font-semibold text-ink">
                {label}
              </span>
              <span className="mt-0.5 block text-[11px] leading-4 text-muted">
                {hint}
              </span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

function InviteClientModal({
  projectName,
  onInvite,
  onClose,
}: {
  projectName: string
  onInvite: (
    email: string,
    message: string,
    access: ClientAccess[],
  ) => Promise<{ success: boolean; error?: string; emailSent?: boolean }>
  onClose: () => void
}) {
  const [email, setEmail] = useState('')
  const [message, setMessage] = useState('')
  const [access, setAccess] = useState<ClientAccess[]>(['comment'])
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')

  const send = async (event: FormEvent) => {
    event.preventDefault()
    if (sending || !email.trim()) return
    setSending(true)
    setError('')
    const result = await onInvite(email, message, access)
    setSending(false)
    if (!result.success) {
      setError(result.error || "Couldn't send the invitation.")
      return
    }
    if (result.emailSent)
      showSuccessToast(`Invitation email sent to ${email.trim()}.`)
    else
      showErrorToast(
        "Invitation created, but the email couldn't be sent — they'll still see it when they sign in.",
      )
    onClose()
  }

  return (
    <Modal eyebrow={projectName} title="Invite a client" onClose={onClose}>
      <form onSubmit={event => void send(event)} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <p className="text-xs leading-5 text-muted">
          They see this project on a page of its own, and nothing else in the
          workspace.
        </p>
        <label className="block text-xs font-semibold text-muted">
          Email address
          <input
            required
            autoFocus
            type="email"
            value={email}
            onChange={event => setEmail(event.target.value)}
            placeholder="client@example.com"
            className="mt-2 w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <AccessList access={access} onChange={setAccess} />
        <label className="block text-xs font-semibold text-muted">
          Message
          <textarea
            value={message}
            onChange={event => setMessage(event.target.value)}
            placeholder="Optional"
            rows={2}
            className="mt-2 w-full resize-none rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <Button type="submit" className="w-full" disabled={sending}>
          {sending && <Loader2 size={14} className="animate-spin" />}
          Send invitation
        </Button>
      </form>
    </Modal>
  )
}

function ClientModal({
  client,
  onSave,
  onRemove,
  onClose,
}: {
  client: ProjectClient
  onSave: (access: ClientAccess[]) => Promise<Outcome>
  onRemove: () => Promise<Outcome>
  onClose: () => void
}) {
  const [access, setAccess] = useState(client.access)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const run = async (act: () => Promise<Outcome>) => {
    if (busy) return
    setBusy(true)
    setError('')
    const result = await act()
    setBusy(false)
    if (result.success) onClose()
    else setError(result.error)
  }
  return (
    <Modal
      eyebrow="Client"
      title={client.fullName || client.email || 'Client'}
      onClose={onClose}
    >
      <div className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <AccessList access={access} onChange={setAccess} />
        <div className="flex items-center justify-end gap-2 border-t border-line pt-4">
          <Button
            variant="danger"
            className="mr-auto"
            disabled={busy}
            onClick={() => void run(onRemove)}
          >
            Remove access
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={busy}
            onClick={() => void run(() => onSave(access))}
          >
            Save
          </Button>
        </div>
      </div>
    </Modal>
  )
}

const accessText = (access: ClientAccess[]) =>
  [
    'Progress',
    ...CLIENT_ACCESS.filter(item => access.includes(item.key)).map(
      item =>
        ({ tasks: 'tasks', team: 'team', files: 'files', comment: 'comments' })[
          item.key
        ],
    ),
  ].join(', ')

// Who from outside the team sees the project, and who was asked to.
export function ProjectClients({
  projectName,
  people,
  pending,
  mayInvite,
  onInvite,
  onCancel,
}: {
  projectName: string
  people: ReturnType<typeof useProjectClients>
  // Invitations to this project that have no answer yet.
  pending: WorkspaceInvitation[]
  mayInvite: boolean
  onInvite: Parameters<typeof InviteClientModal>[0]['onInvite']
  onCancel: (invitationId: string) => void
}) {
  const [inviting, setInviting] = useState(false)
  const [open, setOpen] = useState<ProjectClient | null>(null)
  const nobody = people.clients.length === 0 && pending.length === 0
  if (nobody && !mayInvite) return null

  return (
    <SettingsCard
      icon={Handshake}
      title="Clients"
      action={
        mayInvite ? (
          <Button
            variant="secondary"
            className="px-3 py-1.5"
            onClick={() => setInviting(true)}
          >
            <UserPlus size={13} /> Invite
          </Button>
        ) : undefined
      }
    >
      <ul className="divide-y divide-line/70 px-5">
        {people.clients.map(client => (
          <li key={client.userId} className="flex items-center gap-3 py-3">
            <Avatar person={client} className="h-8 w-8 shrink-0 text-xs" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-ink">
                {client.fullName || client.email}
              </p>
              <p className="truncate text-[11px] text-muted">
                {accessText(client.access)}
              </p>
            </div>
            {mayInvite && (
              <button
                type="button"
                aria-label={`Change what ${client.fullName || client.email} sees`}
                title="What they see"
                onClick={() => setOpen(client)}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-slate-100 hover:text-ink"
              >
                <Settings2 size={14} />
              </button>
            )}
          </li>
        ))}
        {pending.map(invitation => (
          <li key={invitation.id} className="flex items-center gap-3 py-3">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-semibold text-ink">
                {invitation.invitedEmail}
              </p>
              <p className="text-[11px] text-muted">Invited, no answer yet</p>
            </div>
            {mayInvite && (
              <button
                type="button"
                aria-label={`Cancel the invitation to ${invitation.invitedEmail}`}
                title="Cancel invitation"
                onClick={() => onCancel(invitation.id)}
                className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted transition hover:bg-coral/10 hover:text-coral"
              >
                <X size={14} />
              </button>
            )}
          </li>
        ))}
        {nobody && (
          <li className="py-6 text-center text-[11px] leading-5 text-muted">
            Invite the client to follow this project on a page of its own.
          </li>
        )}
      </ul>
      {inviting && (
        <InviteClientModal
          projectName={projectName}
          onInvite={onInvite}
          onClose={() => setInviting(false)}
        />
      )}
      {open && (
        <ClientModal
          client={open}
          onSave={access => people.setAccess(open.userId, access)}
          onRemove={() => people.removeClient(open.userId)}
          onClose={() => setOpen(null)}
        />
      )}
    </SettingsCard>
  )
}
