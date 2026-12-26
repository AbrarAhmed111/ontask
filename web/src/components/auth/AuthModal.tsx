'use client'

import { FormEvent, useState } from 'react'
import { ArrowLeft, Loader2 } from 'lucide-react'
import { ErrorBanner } from '@/components/ui/ErrorBanner'
import { FcGoogle } from 'react-icons/fc'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { AuthPanel, AuthTask } from '@/components/auth/AuthPanel'
import { PasswordField } from '@/components/auth/PasswordField'
import {
  RequestResetForm,
  SentNotice,
  authInputClass as inputClass,
} from '@/components/auth/RequestResetForm'
import {
  MIN_PASSWORD_LENGTH,
  newPasswordProblem,
} from '@/lib/auth/passwordReset'
import { signInErrorText } from '@/lib/auth/signInError'
import { createClient } from '@/lib/supabase/client'

export type AuthStep = 'login' | 'signup' | 'forgot'

const STEP_COPY: Record<AuthStep, { title: string; headline: string }> = {
  login: { title: 'Sign in to OnTask', headline: 'Your first task today.' },
  signup: { title: 'Create your account', headline: 'Your first three tasks.' },
  forgot: {
    title: 'Forgot your password?',
    headline: 'Back in, in three tasks.',
  },
}

const linkClass =
  'font-semibold text-forest underline-offset-4 transition hover:underline'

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
  const [fullName, setFullName] = useState('')
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [resetSent, setResetSent] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState<{
    title: string
    message: string
  } | null>(null)

  const switchStep = (next: AuthStep) => {
    setError('')
    setSuccess(null)
    setResetSent(false)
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
      setError(signInErrorText(oauthError))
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
      setError(signInErrorText(signInError))
      return
    }
    onAuthenticated()
  }

  const handleSignup = async (event: FormEvent) => {
    event.preventDefault()
    setError('')
    const problem = newPasswordProblem(password, password)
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
      setError(signInErrorText(signUpError))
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

  const joining = step !== 'forgot' ? inviteWorkspaceName : undefined
  const title = !joining
    ? STEP_COPY[step].title
    : step === 'login'
      ? `Log in to join ${joining}`
      : `Create an account to join ${joining}`

  const hasEmail = /^\S+@\S+\.\S+$/.test(email)
  const tasks: AuthTask[] =
    step === 'forgot'
      ? [
          { name: 'Ask for a link', done: resetSent },
          { name: 'Open it in your email', done: false },
          { name: 'Choose a new password', done: false },
        ]
      : [
          { name: 'Enter your email', done: hasEmail },
          step === 'login'
            ? { name: 'Enter your password', done: password.length > 5 }
            : {
                name: 'Choose a password',
                done: password.length >= MIN_PASSWORD_LENGTH,
              },
          success
            ? { name: 'Confirm your email', done: false }
            : {
                name: joining ? `Join ${joining}` : 'Open your workspaces',
                done: false,
              },
        ]

  const busy = loading || googleLoading
  const emailField = (autoFocus: boolean) => (
    <label className="block text-xs font-semibold text-ink">
      Email
      <input
        required
        autoFocus={autoFocus}
        type="email"
        autoComplete="email"
        value={email}
        onChange={event => setEmail(event.target.value)}
        placeholder="you@example.com"
        className={inputClass}
      />
    </label>
  )

  return (
    <Modal
      title={title}
      onClose={onClose}
      aside={
        <AuthPanel
          headline={
            joining
              ? `${joining} is waiting for you.`
              : STEP_COPY[step].headline
          }
          tasks={tasks}
          busy={busy}
        />
      }
    >
      {subtitle && !joining && step !== 'forgot' && (
        <p className="mb-5 text-sm leading-6 text-muted">{subtitle}</p>
      )}
      {error && <ErrorBanner className="mb-4">{error}</ErrorBanner>}

      {success ? (
        <SentNotice {...success} onDone={onClose} />
      ) : step === 'forgot' ? (
        <RequestResetForm
          initialEmail={email}
          onDone={onClose}
          onSent={() => setResetSent(true)}
        >
          <button
            type="button"
            onClick={() => switchStep('login')}
            className={`flex items-center gap-1.5 text-xs ${linkClass}`}
          >
            <ArrowLeft size={13} /> Back to sign in
          </button>
        </RequestResetForm>
      ) : (
        <>
          <button
            type="button"
            onClick={handleGoogle}
            disabled={busy}
            className="flex h-11 w-full items-center justify-center gap-2.5 rounded-lg border border-line bg-surface text-sm font-semibold text-ink transition hover:border-sage hover:bg-sage/5 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {googleLoading ? (
              <Loader2 size={18} className="animate-spin" />
            ) : (
              <FcGoogle size={18} />
            )}
            Continue with Google
          </button>
          <div className="my-5 flex items-center gap-3 text-xs text-muted">
            <span className="h-px flex-1 bg-line" />
            or with your email
            <span className="h-px flex-1 bg-line" />
          </div>

          <form
            key={step}
            onSubmit={step === 'login' ? handleLogin : handleSignup}
            className="space-y-4"
          >
            {step === 'signup' && (
              <label className="block text-xs font-semibold text-ink">
                Name <span className="font-normal text-muted">(optional)</span>
                <input
                  autoFocus
                  autoComplete="name"
                  value={fullName}
                  onChange={event => setFullName(event.target.value)}
                  className={inputClass}
                />
              </label>
            )}
            {emailField(step === 'login' && !prefillEmail)}
            {step === 'login' ? (
              <div>
                <PasswordField
                  label="Password"
                  autoFocus={Boolean(prefillEmail)}
                  autoComplete="current-password"
                  value={password}
                  onChange={setPassword}
                />
                <button
                  type="button"
                  onClick={() => switchStep('forgot')}
                  className={`mt-2.5 text-xs ${linkClass}`}
                >
                  Forgot password?
                </button>
              </div>
            ) : (
              <PasswordField
                label="Password"
                hint={`at least ${MIN_PASSWORD_LENGTH} characters`}
                autoComplete="new-password"
                value={password}
                onChange={setPassword}
              />
            )}
            <Button
              type="submit"
              className="h-11 w-full !text-sm"
              disabled={busy}
            >
              {loading && <Loader2 size={16} className="animate-spin" />}
              {step === 'login' ? 'Sign in' : 'Create account'}
            </Button>
          </form>

          {step === 'signup' && (
            <p className="mt-4 text-center text-xs leading-5 text-muted">
              By creating an account you agree to the{' '}
              <a
                href="/terms"
                target="_blank"
                className={`${linkClass} underline`}
              >
                Terms
              </a>{' '}
              and the{' '}
              <a
                href="/privacy"
                target="_blank"
                className={`${linkClass} underline`}
              >
                Privacy Policy
              </a>
              .
            </p>
          )}
          <p className="mt-5 text-center text-xs text-muted">
            {step === 'login' ? 'New to OnTask?' : 'Already have an account?'}{' '}
            <button
              type="button"
              onClick={() => switchStep(step === 'login' ? 'signup' : 'login')}
              className={linkClass}
            >
              {step === 'login' ? 'Create an account' : 'Sign in'}
            </button>
          </p>
        </>
      )}
    </Modal>
  )
}
