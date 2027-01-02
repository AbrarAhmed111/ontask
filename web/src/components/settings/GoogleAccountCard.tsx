'use client'

import { useState } from 'react'
import { CalendarDays, Loader2, Lock, Video } from 'lucide-react'
import { SettingsCard } from '@/components/settings/SettingsCard'
import { Button } from '@/components/ui/Button'
import { ConfirmModal } from '@/components/ui/ConfirmModal'
import type { GoogleStatus } from '@/lib/google/meetings'
import { showErrorToast, showSuccessToast } from '@/lib/toast'

const LINK_BUTTON =
  'inline-flex items-center justify-center rounded-lg bg-[var(--ws-accent,#375b4b)] px-4 py-2.5 text-xs font-semibold text-on-accent shadow-sm transition hover:opacity-90'

// The signed-in person's own Google account. The same in every workspace, and
// nobody else in one gets anything through it.
export function GoogleAccountCard({
  connection,
  returnTo,
  onDisconnect,
}: {
  connection: GoogleStatus['connection']
  // The settings page this is on.
  returnTo: string
  onDisconnect: () => Promise<{ ok: true } | { ok: false; error: string }>
}) {
  const [confirming, setConfirming] = useState(false)
  const [busy, setBusy] = useState(false)
  // A page of Google's, so a link and not a request.
  const connect = `/api/integrations/google/connect?${new URLSearchParams({
    next: `${returnTo}?integrations-settings`,
  })}`
  const missing = connection && (!connection.calendar || !connection.meet)

  const disconnect = async () => {
    setConfirming(false)
    setBusy(true)
    const result = await onDisconnect()
    setBusy(false)
    if (result.ok) showSuccessToast('Google disconnected.')
    else showErrorToast(result.error)
  }

  return (
    <SettingsCard
      icon={CalendarDays}
      title="Your Google account"
      action={
        <span className="inline-flex items-center gap-1 text-detail font-semibold text-muted">
          <Lock size={11} /> Only you
        </span>
      }
    >
      <div className="space-y-4 px-5 py-4">
        {connection && !connection.expired ? (
          <p className="text-xs text-muted">
            Connected as{' '}
            <span className="font-semibold text-ink">{connection.email}</span>
          </p>
        ) : (
          <p className="text-xs text-muted">
            {connection
              ? `Google signed OnTask out of ${connection.email}. Connect again to go on.`
              : 'Connect Google to see your meetings here and to make Meet links.'}
          </p>
        )}
        <ul className="space-y-2 text-xs leading-5 text-ink">
          <li className="flex gap-2">
            <CalendarDays size={14} className="mt-0.5 shrink-0 text-muted" />
            <span>
              Your next Google Calendar meetings on Today and on your Personal
              Events page. OnTask reads them when you look and keeps nothing.
            </span>
          </li>
          <li className="flex gap-2">
            <Video size={14} className="mt-0.5 shrink-0 text-muted" />
            <span>
              A new Google Meet link for an event with one press. Only the
              people the event is for see it.
            </span>
          </li>
        </ul>
        {missing && !connection.expired && (
          <p className="rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-700">
            Google was not allowed to share{' '}
            {[
              !connection.calendar && 'your calendar',
              !connection.meet && 'Meet links',
            ]
              .filter(Boolean)
              .join(' and ')}
            . Connect again and tick every box to use that.
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          {(!connection || connection.expired || missing) && (
            <a href={connect} className={LINK_BUTTON}>
              {connection ? 'Connect again' : 'Connect Google'}
            </a>
          )}
          {connection && (
            <Button
              type="button"
              variant="secondary"
              disabled={busy}
              onClick={() => setConfirming(true)}
            >
              {busy && <Loader2 size={13} className="animate-spin" />}
              Disconnect
            </Button>
          )}
        </div>
      </div>
      {confirming && (
        <ConfirmModal
          title="Disconnect Google?"
          message="Your Google meetings disappear from OnTask. Meet links already on events keep working."
          confirmLabel="Disconnect"
          onConfirm={() => void disconnect()}
          onClose={() => setConfirming(false)}
        />
      )}
    </SettingsCard>
  )
}
