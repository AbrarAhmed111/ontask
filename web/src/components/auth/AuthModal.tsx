'use client'

import { FormEvent, useState } from 'react'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { FcGoogle } from 'react-icons/fc'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import {
  RequestResetForm,
  SentNotice,
  authInputClass as inputClass,
} from '@/components/auth/RequestResetForm'
import { newPasswordProblem } from '@/lib/auth/passwordReset'
import { createClient } from '@/lib/supabase/client'

export type AuthStep = 'login' | 'signup' | 'forgot'

const STEP_COPY: Record<AuthStep, { eyebrow: string; title: string }> = {
  login: { eyebrow: 'Welcome back', title: 'Sign in to OnTask' },
  signup: { eyebrow: 'Create your account', title: 'Join OnTask' },
  forgot: { eyebrow: 'Reset password', title: 'Forgot your password?' },
}

export function AuthModal({
  initialStep = 'login',
  inviteId,
  inviteWorkspaceName,
  prefillEmail,
  subtitle,
  onClose,
  onAuthenticated,
}: {
  initialStep?: AuthStep
  // Set when this modal was opened from a workspace invitation link — swaps
  // the generic login/signup copy for something that tells the visitor why
  // they're being asked to sign in at all, and (for signup, see
  // handleSignup) survives the email-confirmation round trip so a brand-new
  // account still lands back on the invitation afterward.
  inviteId?: string
  inviteWorkspaceName?: string
  // Known-correct address for this flow (e.g. the address a workspace
  // invitation was sent to) — saves retyping it and steers a visitor away
  // from accidentally authenticating with the wrong account.
  prefillEmail?: string
  // A short explanatory line shown above the login/signup form, for contexts
  // where it isn't obvious why sign-in is required (e.g. a guest bounced off
  // /workspaces). Ignored when inviteWorkspaceName's own copy is showing.
  subtitle?: string
  onClose: () => void
  onAuthenticated: () => void
}) {
  const [step, setStep] = useState<AuthStep>(initialStep)
  const [email, setEmail] = useState(prefillEmail ?? '')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState<{
    title: string
    message: string
  } | null>(null)

  const switchStep = (next: AuthStep) => {
    setError('')
    setSuccess(null)
    setStep(next)
  }

  const handleGoogle = async () => {
    setError('')
    setGoogleLoading(true)
    const supabase = createClient()
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: `${window.location.origin}/` },
    })
    if (oauthError) {
      setError(oauthError.message)
      setGoogleLoading(false)
    }
    // On success the browser navigates to Google, so no further state
    // update happens here — the component unmounts.
  }

  const handleLogin = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    setLoading(true)
    const supabase = createClient()
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email,
      password,
    })
    setLoading(false)
    if (signInError) {
      setError(signInError.message)
      return
    }
    onAuthenticated()
  }

  const handleSignup = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const problem = newPasswordProblem(password, confirmPassword)
    if (problem) {
      setError(problem)
      return
    }
    setLoading(true)
    const supabase = createClient()
    const emailRedirectTo = inviteId
      ? `${window.location.origin}/?${new URLSearchParams({ invite: inviteId, workspace: inviteWorkspaceName || '' }).toString()}`
      : undefined
    const { data, error: signUpError } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { full_name: fullName.trim() || undefined },
        emailRedirectTo,
      },
    })
    setLoading(false)
    if (signUpError) {
      setError(signUpError.message)
      return
    }
    if (data.session) {
      onAuthenticated()
      return
    }
    setSuccess({
      title: 'Check your inbox',
      message: `We sent a confirmation link to ${email}. Confirm your email to finish creating your account.`,
    })
  }

  const copy =
    inviteWorkspaceName && (step === 'login' || step === 'signup')
      ? {
          eyebrow: "You've been invited",
          title:
            step === 'login'
              ? `Log in to join ${inviteWorkspaceName}`
              : `Create an account to join ${inviteWorkspaceName}`,
        }
      : STEP_COPY[step]

  return (
    <Modal eyebrow={copy.eyebrow} title={copy.title} onClose={onClose}>
      {inviteWorkspaceName && (step === 'login' || step === 'signup') ? (
        <p className="mb-4 text-xs leading-5 text-muted">
          Once you&apos;re signed in, you&apos;ll be connected to{' '}
          <strong className="font-semibold text-ink">
            {inviteWorkspaceName}
          </strong>
          .
        </p>
      ) : (
        subtitle &&
        (step === 'login' || step === 'signup') && (
          <p className="mb-4 text-xs leading-5 text-muted">{subtitle}</p>
        )
      )}
      {error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}

      {success ? (
        <SentNotice {...success} onDone={onClose} />
      ) : (
        <div className="space-y-4">
          {step !== 'forgot' && (
            <>
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={handleGoogle}
                disabled={loading || googleLoading}
              >
                {googleLoading ? (
                  <Loader2 size={16} className="animate-spin" />
                ) : (
                  <FcGoogle size={16} />
                )}{' '}
                Continue with Google
              </Button>
              <div className="flex items-center gap-3 text-[10px] font-semibold uppercase tracking-[0.14em] text-muted">
                <span className="h-px flex-1 bg-line" />
                or
                <span className="h-px flex-1 bg-line" />
              </div>
            </>
          )}

          {step === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <label className="block text-xs font-semibold text-muted">
                Email
                <input
                  required
                  autoFocus
                  type="email"
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className={inputClass}
                />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Password
                <input
                  required
                  type="password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  className={inputClass}
                />
              </label>
              <button
                type="button"
                onClick={() => switchStep('forgot')}
                className="text-[11px] font-semibold text-forest transition hover:text-coral"
              >
                Forgot password?
              </button>
              <Button
                type="submit"
                className="w-full"
                disabled={loading || googleLoading}
              >
                {loading && <Loader2 size={15} className="animate-spin" />}
                Sign in
              </Button>
              <p className="text-center text-[11px] text-muted">
                New to OnTask?{' '}
                <button
                  type="button"
                  onClick={() => switchStep('signup')}
                  className="font-semibold text-forest transition hover:text-coral"
                >
                  Create an account
                </button>
              </p>
            </form>
          )}

          {step === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-4">
              <label className="block text-xs font-semibold text-muted">
                Name
                <input
                  autoFocus
                  value={fullName}
                  onChange={event => setFullName(event.target.value)}
                  placeholder="Optional"
                  className={inputClass}
                />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Email
                <input
                  required
                  type="email"
                  value={email}
                  onChange={event => setEmail(event.target.value)}
                  placeholder="you@example.com"
                  className={inputClass}
                />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Password
                <input
                  required
                  type="password"
                  value={password}
                  onChange={event => setPassword(event.target.value)}
                  placeholder="At least 8 characters"
                  className={inputClass}
                />
              </label>
              <label className="block text-xs font-semibold text-muted">
                Confirm password
                <input
                  required
                  type="password"
                  value={confirmPassword}
                  onChange={event => setConfirmPassword(event.target.value)}
                  className={inputClass}
                />
              </label>
              <Button
                type="submit"
                className="w-full"
                disabled={loading || googleLoading}
              >
                {loading && <Loader2 size={15} className="animate-spin" />}
                Create account
              </Button>
              <p className="text-center text-[11px] leading-5 text-muted">
                By creating an account you agree to the{' '}
                <a
                  href="/terms"
                  target="_blank"
                  className="font-semibold text-forest underline"
                >
                  Terms
                </a>{' '}
                and the{' '}
                <a
                  href="/privacy"
                  target="_blank"
                  className="font-semibold text-forest underline"
                >
                  Privacy Policy
                </a>
                .
              </p>
              <p className="text-center text-[11px] text-muted">
                Already have an account?{' '}
                <button
                  type="button"
                  onClick={() => switchStep('login')}
                  className="font-semibold text-forest transition hover:text-coral"
                >
                  Sign in
                </button>
              </p>
            </form>
          )}

          {step === 'forgot' && (
            <RequestResetForm initialEmail={email} onDone={onClose}>
              <button
                type="button"
                onClick={() => switchStep('login')}
                className="flex items-center gap-1.5 text-[11px] font-semibold text-forest transition hover:text-coral"
              >
                <ArrowLeft size={13} /> Back to sign in
              </button>
            </RequestResetForm>
          )}
        </div>
      )}
    </Modal>
  )
}
