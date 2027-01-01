'use client'

import { FormEvent, useState } from 'react'
import { AlertTriangle, Download, Loader2, Trash2 } from 'lucide-react'
import { ProfileSection } from '@/components/profile/ProfileParts'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { Modal } from '@/components/ui/Modal'
import { clearAllCache } from '@/lib/cache/cacheStore'
import { forgetPages } from '@/lib/offline/lastUser'
import { createClient } from '@/lib/supabase/client'

const FAILED = "Couldn't delete your account. Nothing was changed. Try again."

function DeleteAccountModal({
  email,
  onClose,
}: {
  email: string
  onClose: () => void
}) {
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const confirmed = typed.trim().toLowerCase() === email.toLowerCase()

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!confirmed || busy) return
    setBusy(true)
    setError(null)
    const problem = await fetch('/api/account-delete', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: typed }),
    })
      .then(async response =>
        response.ok
          ? null
          : ((await response.json().catch(() => null))?.error ?? FAILED),
      )
      .catch(() => FAILED)
    if (problem) {
      setBusy(false)
      setError(problem)
      return
    }
    // There is no account left to sign out of: only this device is cleared.
    await Promise.allSettled([
      createClient().auth.signOut({ scope: 'local' }),
      clearAllCache(),
      forgetPages(),
    ])
    window.location.assign('/')
  }

  return (
    <Modal
      eyebrow="Please confirm"
      title="Delete your account?"
      onClose={busy ? () => {} : onClose}
    >
      <form onSubmit={submit} className="space-y-4">
        {error && <ErrorBanner>{error}</ErrorBanner>}
        <div className="flex items-start gap-3 rounded-xl border border-coral/20 bg-coral/5 p-3">
          <AlertTriangle size={18} className="mt-0.5 shrink-0 text-coral" />
          <div className="space-y-2 text-xs leading-5 text-muted">
            <p>
              Your Personal Workspace, to-dos, private notes, calendar plan and
              notifications are deleted. This can&apos;t be undone.
            </p>
            <p>
              What you did in shared workspaces stays with the team, under
              &ldquo;Former member&rdquo;. Reports already written may still
              name you.
            </p>
          </div>
        </div>
        <label className="block text-xs font-semibold text-muted">
          Type <span className="text-ink">{email}</span> to confirm
          <input
            value={typed}
            onChange={event => setTyped(event.target.value)}
            autoComplete="off"
            autoCapitalize="none"
            disabled={busy}
            className="mt-2 min-h-[42px] w-full rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-sage focus:ring-4 focus:ring-sage/15"
          />
        </label>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="ghost"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </Button>
          <Button type="submit" variant="danger" disabled={!confirmed || busy}>
            {busy && <Loader2 size={13} className="animate-spin" />}
            Delete my account
          </Button>
        </div>
      </form>
    </Modal>
  )
}

// Taking one's data along, and leaving.
export function MyData({ email }: { email: string }) {
  const [deleting, setDeleting] = useState(false)
  return (
    <ProfileSection title="Your data">
      <div className="flex flex-wrap gap-2">
        <a
          href="/api/account-export"
          download
          className="inline-flex min-h-[38px] items-center gap-2 rounded-lg border border-line bg-surface px-3.5 py-2.5 text-xs font-semibold text-ink transition hover:bg-slate-100 max-sm:min-h-11"
        >
          <Download size={14} /> Download my data
        </a>
        <Button variant="ghost" onClick={() => setDeleting(true)}>
          <Trash2 size={14} /> Delete my account
        </Button>
      </div>
      {deleting && (
        <DeleteAccountModal email={email} onClose={() => setDeleting(false)} />
      )}
    </ProfileSection>
  )
}
