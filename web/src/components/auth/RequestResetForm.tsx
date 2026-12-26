'use client'

import { FormEvent, ReactNode, useState } from 'react'
import { Check, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { requestPasswordReset } from '@/lib/auth/passwordReset'

export const authInputClass =
  // 16px on phones: iOS zooms into anything smaller.
  'mt-1.5 h-11 w-full rounded-lg border border-line bg-surface px-3 text-base sm:text-sm text-ink outline-none transition placeholder:text-muted/60 focus:border-sage focus:ring-4 focus:ring-sage/15'

// "We sent you an email", for the sign-in dialogs and the reset page.
export function SentNotice({
  title,
  message,
  onDone,
}: {
  title: string
  message: string
  onDone?: () => void
}) {
  return (
    <div role="status">
      <div className="flex items-start gap-3 rounded-xl border border-sage/40 bg-sage/10 p-4">
        <Check size={18} className="mt-0.5 shrink-0 text-forest" />
        <div>
          <p className="text-sm font-semibold text-forest">{title}</p>
          <p className="mt-1 text-xs leading-5 text-muted">{message}</p>
        </div>
      </div>
      {onDone && (
        <Button type="button" className="mt-5 w-full" onClick={onDone}>
          Done
        </Button>
      )}
    </div>
  )
}

export function RequestResetForm({
  initialEmail = '',
  initialError = '',
  onDone,
  onSent,
  children,
}: {
  initialEmail?: string
  // Why the person is here, until they ask for a new link.
  initialError?: string
  onDone?: () => void
  onSent?: () => void
  // Shown under the button, e.g. a way back to sign in.
  children?: ReactNode
}) {
  const [email, setEmail] = useState(initialEmail)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState(initialError)
  const [sent, setSent] = useState(false)

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setSending(true)
    const problem = await requestPasswordReset(email)
    setSending(false)
    if (problem) setError(problem)
    else {
      setSent(true)
      onSent?.()
    }
  }

  if (sent)
    return (
      <SentNotice
        title="Check your inbox"
        message={`If ${email} has an OnTask account, a reset link is on its way. It works for an hour. Can't find it? Look in your spam folder.`}
        onDone={onDone}
      />
    )

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {error && <ErrorBanner>{error}</ErrorBanner>}
      <p className="text-sm leading-6 text-muted">
        Enter your account email and we&apos;ll send you a link to reset your
        password.
      </p>
      <label className="block text-xs font-semibold text-ink">
        Email
        <input
          required
          autoFocus
          type="email"
          autoComplete="email"
          value={email}
          onChange={event => setEmail(event.target.value)}
          placeholder="you@example.com"
          className={authInputClass}
        />
      </label>
      <Button type="submit" className="h-11 w-full !text-sm" disabled={sending}>
        {sending && <Loader2 size={15} className="animate-spin" />}
        Send reset link
      </Button>
      {children}
    </form>
  )
}
