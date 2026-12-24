'use client'

import { FormEvent, useRef, useState } from 'react'
import Link from 'next/link'
import { isAuthRetryableFetchError } from '@supabase/supabase-js'
import { Check, Loader2 } from 'lucide-react'
import {
  RequestResetForm,
  authInputClass,
} from '@/components/auth/RequestResetForm'
import { Button } from '@/components/ui/Button'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { newPasswordProblem } from '@/lib/auth/passwordReset'
import { resolvePostLoginDestination } from '@/lib/auth/postLogin'
import { createClient } from '@/lib/supabase/client'

// Where the link in a reset email leads (see api/auth/password-reset).
export function ResetPassword({ tokenHash }: { tokenHash: string | null }) {
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [linkExpired, setLinkExpired] = useState(false)
  const [done, setDone] = useState(false)
  // The link works once. After it signed the user in, trying another password
  // must not use it again.
  const signedInRef = useRef(false)

  const canChoose = tokenHash && !linkExpired

  const save = async (token: string): Promise<string | null> => {
    const { auth } = createClient()
    if (!signedInRef.current) {
      const { error: linkError } = await auth.verifyOtp({
        type: 'recovery',
        token_hash: token,
      })
      if (isAuthRetryableFetchError(linkError))
        return 'Could not reach OnTask. Check your connection and try again.'
      if (linkError?.code === 'otp_expired') {
        setLinkExpired(true)
        return null
      }
      if (linkError) return linkError.message
      signedInRef.current = true
    }
    const { error: passwordError } = await auth.updateUser({ password })
    if (passwordError) return passwordError.message

    setDone(true)
    // A full page load, so nothing from an account that was signed in here
    // before stays in memory; `replace`, so Back does not return to a used link.
    window.location.replace(await resolvePostLoginDestination())
    return null
  }

  // The link is used here and not when the page opens: mail scanners open links
  // too, and would use it up before its owner gets to it.
  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!tokenHash) return
    setError('')
    const problem = newPasswordProblem(password, confirmation)
    if (problem) {
      setError(problem)
      return
    }
    setSaving(true)
    const failure = await save(tokenHash)
    setSaving(false)
    if (failure) setError(failure)
  }

  return (
    <main className="grid min-h-screen place-items-center bg-page px-4 py-10 text-ink">
      <section className="w-full max-w-md rounded-2xl border border-line bg-panel p-6 shadow-sm">
        <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em] text-coral">
          Reset password
        </p>
        <h1 className="mb-6 text-xl font-bold tracking-tight">
          {canChoose ? 'Choose a new password' : 'Get a new reset link'}
        </h1>

        {done ? (
          <p
            role="status"
            className="flex items-center gap-2 text-sm font-semibold text-forest"
          >
            <Check size={18} /> Password updated. Opening OnTask…
          </p>
        ) : canChoose ? (
          <form onSubmit={handleSubmit} className="space-y-4">
            {error && <ErrorBanner>{error}</ErrorBanner>}
            <label className="block text-xs font-semibold text-muted">
              New password
              <input
                required
                autoFocus
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={event => setPassword(event.target.value)}
                placeholder="At least 8 characters"
                className={authInputClass}
              />
            </label>
            <label className="block text-xs font-semibold text-muted">
              Confirm new password
              <input
                required
                type="password"
                autoComplete="new-password"
                value={confirmation}
                onChange={event => setConfirmation(event.target.value)}
                className={authInputClass}
              />
            </label>
            <Button type="submit" className="w-full" disabled={saving}>
              {saving && <Loader2 size={15} className="animate-spin" />}
              Update password
            </Button>
          </form>
        ) : (
          <RequestResetForm
            initialError={
              linkExpired ? 'That link has expired or was already used.' : ''
            }
          >
            <Link
              href="/"
              className="block text-[11px] font-semibold text-forest transition hover:text-coral"
            >
              Back to OnTask
            </Link>
          </RequestResetForm>
        )}
      </section>
    </main>
  )
}
